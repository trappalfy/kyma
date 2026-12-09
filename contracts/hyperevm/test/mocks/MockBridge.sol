// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Vm} from "forge-std/Vm.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {AddressAliasHelper} from "kyma-shared/KymaShared.sol";
import {MockUSDC} from "./MockUSDC.sol";

/// @notice Arbitrum Inbox stand-in. Stores retryable tickets and delivers them to the L2 contract deployed in the
/// same test, with msg.sender = applyL1ToL2Alias(ticket creator) via vm.prank (as ArbOS does).
contract MockInbox {
    Vm internal constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));

    struct Ticket {
        address from;
        address to;
        uint256 value;
        uint256 maxSubmissionCost;
        address excessFeeRefund;
        address beneficiary;
        uint256 gasLimit;
        uint256 maxFeePerGas;
        bytes data;
        uint8 state; // 0 pending, 1 executed, 2 failed (redeemable)
    }

    Ticket[] internal _tickets;
    uint256 public cursor;

    event TicketCreated(uint256 indexed id, address indexed from, address indexed to, bytes data);

    function calculateRetryableSubmissionFee(uint256 dataLength, uint256 baseFee) public view returns (uint256) {
        return (1400 + 6 * dataLength) * (baseFee == 0 ? block.basefee : baseFee);
    }

    function createRetryableTicket(
        address to,
        uint256 l2CallValue,
        uint256 maxSubmissionCost,
        address excessFeeRefundAddress,
        address callValueRefundAddress,
        uint256 gasLimit,
        uint256 maxFeePerGas,
        bytes calldata data
    ) external payable returns (uint256 id) {
        require(msg.value >= maxSubmissionCost + l2CallValue + gasLimit * maxFeePerGas, "InsufficientValue");
        require(maxSubmissionCost >= calculateRetryableSubmissionFee(data.length, 0), "InsufficientSubmissionCost");
        // like nitro: contract refund addresses are aliased
        if (callValueRefundAddress.code.length > 0) {
            callValueRefundAddress = AddressAliasHelper.applyL1ToL2Alias(callValueRefundAddress);
        }
        id = _tickets.length;
        _tickets.push(
            Ticket(
                msg.sender,
                to,
                msg.value,
                maxSubmissionCost,
                excessFeeRefundAddress,
                callValueRefundAddress,
                gasLimit,
                maxFeePerGas,
                data,
                0
            )
        );
        emit TicketCreated(id, msg.sender, to, data);
    }

    function ticketCount() external view returns (uint256) {
        return _tickets.length;
    }

    function ticket(uint256 id) external view returns (Ticket memory) {
        return _tickets[id];
    }

    /// @notice Auto-redeem (or manual redeem of a failed ticket). Executes once.
    function deliver(uint256 id) public returns (bool ok) {
        Ticket storage t = _tickets[id];
        require(t.state != 1, "already executed");
        vm.prank(AddressAliasHelper.applyL1ToL2Alias(t.from));
        (ok,) = t.to.call(t.data);
        t.state = ok ? 1 : 2;
    }

    function deliverAll() external {
        for (; cursor < _tickets.length; cursor++) {
            if (_tickets[cursor].state == 0) deliver(cursor);
        }
    }

    /// @notice Execute an already executed ticket again (a duplicate message from the vault's alias).
    function replay(uint256 id) external returns (bool ok) {
        Ticket storage t = _tickets[id];
        vm.prank(AddressAliasHelper.applyL1ToL2Alias(t.from));
        (ok,) = t.to.call(t.data);
    }
}

/// @notice L1 GatewayRouter + standard ERC20 gateway stand-in (getGateway returns itself). Escrows the L1 token
/// pulled from the sender and, on delivery, mints the L2 token to the recipient (as the L2 gateway does).
contract MockGatewayRouter {
    MockInbox public immutable inbox;
    MockUSDC public immutable l2Token;

    struct Deposit {
        address token;
        address from;
        address to;
        uint256 amount;
        uint256 value;
        bool delivered;
    }

    Deposit[] internal _deposits;
    uint256 public cursor;

    event DepositInitiated(uint256 indexed id, address indexed from, address indexed to, uint256 amount);

    constructor(MockInbox inbox_, MockUSDC l2Token_) {
        inbox = inbox_;
        l2Token = l2Token_;
    }

    function getGateway(address) external view returns (address) {
        return address(this);
    }

    function getOutboundCalldata(address token, address from, address to, uint256 amount, bytes memory data)
        public
        pure
        returns (bytes memory)
    {
        bytes memory deployData = abi.encode(bytes("USD Coin"), bytes("USDC"), bytes(hex"06"));
        return abi.encodeWithSignature(
            "finalizeInboundTransfer(address,address,address,uint256,bytes)",
            token,
            from,
            to,
            amount,
            abi.encode(data, deployData)
        );
    }

    function outboundTransfer(
        address token,
        address to,
        uint256 amount,
        uint256 maxGas,
        uint256 gasPriceBid,
        bytes calldata data
    ) external payable returns (bytes memory) {
        (uint256 maxSubmissionCost, bytes memory extra) = abi.decode(data, (uint256, bytes));
        require(extra.length == 0, "EXTRA_DATA_DISABLED");
        require(msg.value >= maxSubmissionCost + maxGas * gasPriceBid, "InsufficientValue");
        uint256 needed =
            inbox.calculateRetryableSubmissionFee(getOutboundCalldata(token, msg.sender, to, amount, "").length, 0);
        require(maxSubmissionCost >= needed, "InsufficientSubmissionCost");
        require(IERC20(token).transferFrom(msg.sender, address(this), amount), "transferFrom");
        uint256 id = _deposits.length;
        _deposits.push(Deposit(token, msg.sender, to, amount, msg.value, false));
        emit DepositInitiated(id, msg.sender, to, amount);
        return abi.encode(id);
    }

    function depositCount() external view returns (uint256) {
        return _deposits.length;
    }

    function depositAt(uint256 id) external view returns (Deposit memory) {
        return _deposits[id];
    }

    function deliverDeposit(uint256 id) public {
        Deposit storage d = _deposits[id];
        require(!d.delivered, "delivered");
        d.delivered = true;
        l2Token.mint(d.to, d.amount);
    }

    function deliverAll() external {
        for (; cursor < _deposits.length; cursor++) {
            if (!_deposits[cursor].delivered) deliverDeposit(cursor);
        }
    }
}
