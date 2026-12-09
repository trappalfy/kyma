// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// Minimal local interfaces for the Arbitrum Orbit bridge of Elysium, parent side (HyperEVM).
/// Signatures follow nitro-contracts / token-bridge-contracts; verified by eth_call on mainnet (phase 0).

interface IInbox {
    function createRetryableTicket(
        address to,
        uint256 l2CallValue,
        uint256 maxSubmissionCost,
        address excessFeeRefundAddress,
        address callValueRefundAddress,
        uint256 gasLimit,
        uint256 maxFeePerGas,
        bytes calldata data
    ) external payable returns (uint256);

    /// @dev (1400 + 6 * dataLength) * (baseFee == 0 ? block.basefee : baseFee)
    function calculateRetryableSubmissionFee(uint256 dataLength, uint256 baseFee) external view returns (uint256);
}

interface IGatewayRouter {
    function outboundTransfer(
        address token,
        address to,
        uint256 amount,
        uint256 maxGas,
        uint256 gasPriceBid,
        bytes calldata data
    ) external payable returns (bytes memory);

    function getGateway(address token) external view returns (address);
}

interface ITokenGateway {
    function getOutboundCalldata(address token, address from, address to, uint256 amount, bytes calldata data)
        external
        view
        returns (bytes memory);
}
