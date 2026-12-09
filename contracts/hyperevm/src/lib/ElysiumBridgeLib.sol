// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {IInbox, IGatewayRouter, ITokenGateway} from "../interfaces/IArbitrum.sol";
import {AddressAliasHelper} from "kyma-shared/KymaShared.sol";

/// @title ElysiumBridgeLib
/// @notice HyperEVM (parent) -> Elysium (child) messaging: retryable tickets through the Inbox and canonical
/// ERC-20 deposits through the GatewayRouter. All fees are paid in native HYPE from the caller's balance.
library ElysiumBridgeLib {
    using SafeERC20 for IERC20;

    error GasTankEmpty(uint256 needed, uint256 available);

    function applyL1ToL2Alias(address l1Address) internal pure returns (address) {
        return AddressAliasHelper.applyL1ToL2Alias(l1Address);
    }

    /// @notice Total HYPE a retryable with `dataLength` bytes of calldata costs at the current base fee.
    function retryableCost(IInbox inbox, uint256 dataLength, uint256 gasLimit, uint256 maxFeePerGas)
        internal
        view
        returns (uint256 submissionCost, uint256 total)
    {
        submissionCost = inbox.calculateRetryableSubmissionFee(dataLength, 0);
        total = submissionCost + gasLimit * maxFeePerGas;
    }

    /// @notice Send `data` to `to` on Elysium. `beneficiary` can cancel the ticket on L2: pass a contract the
    /// Inbox will alias and that never sends other L2 messages (the vault itself) so nobody can cancel.
    function sendRetryable(
        IInbox inbox,
        address to,
        bytes memory data,
        uint256 gasLimit,
        uint256 maxFeePerGas,
        address excessFeeRefund,
        address beneficiary
    ) internal returns (uint256 ticketId, uint256 cost) {
        uint256 submissionCost;
        (submissionCost, cost) = retryableCost(inbox, data.length, gasLimit, maxFeePerGas);
        if (address(this).balance < cost) revert GasTankEmpty(cost, address(this).balance);
        ticketId = inbox.createRetryableTicket{value: cost}(
            to, 0, submissionCost, excessFeeRefund, beneficiary, gasLimit, maxFeePerGas, data
        );
    }

    /// @notice Canonical deposit of `amount` of `token` to `to` on Elysium. The standard gateway rejects extra
    /// data (no call hook), so the receiver relies on balance accounting.
    function bridgeToken(
        IGatewayRouter router,
        IInbox inbox,
        IERC20 token,
        address to,
        uint256 amount,
        uint256 gasLimit,
        uint256 maxFeePerGas
    ) internal returns (uint256 cost) {
        address gateway = router.getGateway(address(token));
        bytes memory outbound =
            ITokenGateway(gateway).getOutboundCalldata(address(token), address(this), to, amount, "");
        uint256 submissionCost;
        (submissionCost, cost) = retryableCost(inbox, outbound.length, gasLimit, maxFeePerGas);
        if (address(this).balance < cost) revert GasTankEmpty(cost, address(this).balance);
        token.forceApprove(gateway, amount);
        router.outboundTransfer{value: cost}(
            address(token), to, amount, gasLimit, maxFeePerGas, abi.encode(submissionCost, bytes(""))
        );
    }
}
