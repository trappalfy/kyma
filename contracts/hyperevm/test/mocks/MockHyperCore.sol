// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

/// @notice Programmable HyperCore stand-in, etched at the CoreWriter address 0x3333…3333.
/// - `sendRawAction` records raw action bytes (byte-exact checks) and queues them.
/// - `process()` plays the role of HyperCore after an EVM block: credits queued deposits, then executes queued
///   actions (IOC buys of outcome assets, USDC spot sends to the system address).
/// - Holds spot balances (1e8), programmable BBO per asset, fill behaviour per asset and outcome settlement.
/// The precompile mocks at 0x…0801 / 0x…080e read from here.
contract MockHyperCore {
    address public constant USDC_SYSTEM_ADDRESS = 0x2000000000000000000000000000000000000000;
    uint64 public constant ACTIVATION8 = 100_000_000; // 1 USDC
    uint32 public constant OUTCOME_OFFSET = 100_000_000;

    struct Action {
        address sender;
        bytes data;
        bool senderExisted;
        bool processed;
        bool executed;
    }

    struct Deposit {
        address user;
        uint64 amount8;
    }

    struct Fill {
        bool set;
        bool noFill;
        uint64 px8; // 0 = fill at the order's limit price
        uint16 fillBps; // share of the order size that fills
    }

    struct Bbo {
        bool set;
        uint64 bid8;
        uint64 ask8;
    }

    Action[] internal _actions;
    Deposit[] internal _deposits;
    uint256 public actionCursor;
    uint256 public depositCursor;

    mapping(address => mapping(uint64 => uint64)) public balanceOf8;
    mapping(address => bool) public exists;
    mapping(uint64 => address[]) internal _holders;
    mapping(uint64 => mapping(address => bool)) internal _isHolder;
    mapping(uint32 => Bbo) internal _bbo;
    mapping(uint32 => Fill) internal _fill;

    address public usdcEvm;
    address public depositWallet;
    uint256 public activationFees8;

    event RawAction(address indexed sender, bytes data);
    event OrderFilled(address indexed user, uint32 asset, uint64 qty8, uint64 px8, uint64 cost8, uint128 cloid);
    event OrderRejected(address indexed user, uint32 asset, uint8 reason);
    event SpotSent(address indexed user, uint64 amount8);

    function configure(address usdcEvm_, address depositWallet_) external {
        usdcEvm = usdcEvm_;
        depositWallet = depositWallet_;
    }

    // ---------------------------------------------------------------- CoreWriter

    function sendRawAction(bytes calldata data) external {
        _actions.push(Action(msg.sender, data, exists[msg.sender], false, false));
        emit RawAction(msg.sender, data);
    }

    function actionCount() external view returns (uint256) {
        return _actions.length;
    }

    function actionAt(uint256 i) external view returns (address sender, bytes memory data, bool executed) {
        Action storage a = _actions[i];
        return (a.sender, a.data, a.executed);
    }

    // ---------------------------------------------------------------- deposits (from MockCoreDepositWallet)

    function queueDeposit(address user, uint64 amount8) external {
        require(msg.sender == depositWallet, "only deposit wallet");
        _deposits.push(Deposit(user, amount8));
    }

    // ---------------------------------------------------------------- test controls

    function setBbo(uint32 asset, uint64 bid8, uint64 ask8) external {
        _bbo[asset] = Bbo(true, bid8, ask8);
    }

    function clearBbo(uint32 asset) external {
        delete _bbo[asset];
    }

    function setFill(uint32 asset, uint64 px8, uint16 fillBps, bool noFill) external {
        _fill[asset] = Fill(true, noFill, px8, fillBps);
    }

    function setBalance(address user, uint64 token, uint64 amount8) external {
        _credit(user, token, 0);
        balanceOf8[user][token] = amount8;
    }

    /// @notice Mark a user as existing on HyperCore (e.g. when its credit is played directly on a fork).
    function setExists(address user) external {
        exists[user] = true;
    }

    function bbo(uint32 asset) external view returns (bool set, uint64 bid8, uint64 ask8) {
        Bbo memory b = _bbo[asset];
        return (b.set, b.bid8, b.ask8);
    }

    /// @notice Execute everything queued since the last call (models "visible in a later EVM block").
    function process() external {
        for (; depositCursor < _deposits.length; depositCursor++) {
            Deposit memory d = _deposits[depositCursor];
            uint64 amount8 = d.amount8;
            if (!exists[d.user]) {
                exists[d.user] = true;
                if (amount8 >= ACTIVATION8) {
                    amount8 -= ACTIVATION8;
                    activationFees8 += ACTIVATION8;
                }
            }
            _credit(d.user, 0, amount8);
        }
        for (; actionCursor < _actions.length; actionCursor++) {
            Action storage a = _actions[actionCursor];
            a.processed = true;
            if (!a.senderExisted) continue; // account did not exist when the EVM block was built
            a.executed = _execute(a.sender, a.data);
        }
    }

    /// @notice Settle an outcome: side 0 (Yes) pays sf8, side 1 (No) pays 1 - sf8, minus `feeBps`.
    function settleOutcome(uint32 outcome, uint64 sf8, uint16 feeBps) external {
        for (uint8 side = 0; side < 2; side++) {
            uint64 token = uint64(OUTCOME_OFFSET + outcome * 10 + side);
            uint256 sf = side == 0 ? sf8 : 1e8 - sf8;
            address[] storage hs = _holders[token];
            for (uint256 i = 0; i < hs.length; i++) {
                address h = hs[i];
                uint256 bal = balanceOf8[h][token];
                if (bal == 0) continue;
                uint256 payout8 = (bal * sf * (10_000 - feeBps)) / (1e8 * 10_000);
                balanceOf8[h][token] = 0;
                balanceOf8[h][0] += uint64(payout8);
            }
        }
    }

    // ---------------------------------------------------------------- internals

    function _credit(address user, uint64 token, uint64 amount8) internal {
        if (!_isHolder[token][user]) {
            _isHolder[token][user] = true;
            _holders[token].push(user);
        }
        balanceOf8[user][token] += amount8;
    }

    function _execute(address sender, bytes memory data) internal returns (bool) {
        if (data.length < 4 || uint8(data[0]) != 1) return false;
        uint24 id = (uint24(uint8(data[1])) << 16) | (uint24(uint8(data[2])) << 8) | uint24(uint8(data[3]));
        bytes memory fields = new bytes(data.length - 4);
        for (uint256 i = 0; i < fields.length; i++) {
            fields[i] = data[i + 4];
        }
        if (id == 1) return _limitOrder(sender, fields);
        if (id == 6) return _spotSend(sender, fields);
        return false;
    }

    function _limitOrder(address sender, bytes memory fields) internal returns (bool) {
        (uint32 asset, bool isBuy, uint64 limitPx8, uint64 sz8,, uint8 tif, uint128 cloid) =
            abi.decode(fields, (uint32, bool, uint64, uint64, bool, uint8, uint128));
        if (!isBuy || tif != 3 || asset < OUTCOME_OFFSET) {
            emit OrderRejected(sender, asset, 1);
            return false;
        }
        Fill memory f = _fill[asset];
        if (!f.set) f = Fill(true, false, 0, 10_000);
        uint64 px8 = f.px8 == 0 ? limitPx8 : f.px8;
        if (f.noFill || px8 > limitPx8) {
            emit OrderRejected(sender, asset, 2);
            return false;
        }
        uint64 qty8 = uint64((uint256(sz8) * f.fillBps) / 10_000);
        uint64 cost8 = uint64((uint256(qty8) * px8) / 1e8);
        if (qty8 == 0 || balanceOf8[sender][0] < cost8) {
            emit OrderRejected(sender, asset, 3);
            return false;
        }
        balanceOf8[sender][0] -= cost8;
        _credit(sender, uint64(asset), qty8);
        emit OrderFilled(sender, asset, qty8, px8, cost8, cloid);
        return true;
    }

    function _spotSend(address sender, bytes memory fields) internal returns (bool) {
        (address dest, uint64 token, uint64 amount8) = abi.decode(fields, (address, uint64, uint64));
        if (dest != USDC_SYSTEM_ADDRESS || token != 0 || amount8 % 100 != 0) return false;
        if (balanceOf8[sender][0] < amount8) return false;
        balanceOf8[sender][0] -= amount8;
        IPayOut(depositWallet).payOut(sender, amount8 / 100);
        emit SpotSent(sender, amount8);
        return true;
    }
}

interface IPayOut {
    function payOut(address to, uint256 amount6) external;
}

/// @notice Etched at 0x…0801: `(address user, uint64 token) -> (uint64 total, uint64 hold, uint64 entryNtl)`.
contract MockSpotBalancePrecompile {
    address internal constant CORE = 0x3333333333333333333333333333333333333333;

    fallback(bytes calldata input) external returns (bytes memory) {
        (address user, uint64 token) = abi.decode(input, (address, uint64));
        return abi.encode(MockHyperCore(CORE).balanceOf8(user, token), uint64(0), uint64(0));
    }
}

/// @notice Etched at 0x…080e: `(uint32 asset) -> (uint64 bid, uint64 ask)`. Unknown asset: like the real
/// precompile on invalid input, fails and burns all gas given to the frame.
contract MockBboPrecompile {
    address internal constant CORE = 0x3333333333333333333333333333333333333333;

    fallback(bytes calldata input) external returns (bytes memory) {
        uint32 asset = abi.decode(input, (uint32));
        (bool set, uint64 bid8, uint64 ask8) = MockHyperCore(CORE).bbo(asset);
        if (!set) {
            assembly {
                invalid()
            }
        }
        return abi.encode(bid8, ask8);
    }
}

/// @notice Circle CoreDepositWallet stand-in: escrows EVM USDC and credits HyperCore spot (queued).
contract MockCoreDepositWallet {
    IERC20 public immutable token;
    MockHyperCore public immutable core;
    uint32 public lastDex;

    constructor(IERC20 token_, MockHyperCore core_) {
        token = token_;
        core = core_;
    }

    function deposit(uint256 amount, uint32 destinationDex) external {
        require(destinationDex == type(uint32).max, "spot only");
        lastDex = destinationDex;
        require(token.transferFrom(msg.sender, address(this), amount), "transferFrom");
        core.queueDeposit(msg.sender, uint64(amount * 100));
    }

    /// @notice HyperCore -> EVM credit after a spot send to the system address.
    function payOut(address to, uint256 amount6) external {
        require(msg.sender == address(core), "only core");
        require(token.transfer(to, amount6), "transfer");
    }
}
