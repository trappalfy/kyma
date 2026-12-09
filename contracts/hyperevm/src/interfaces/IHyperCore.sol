// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// HyperCore system contracts on HyperEVM (chain 999).

interface ICoreWriter {
    function sendRawAction(bytes calldata data) external;
}

/// @notice Circle CoreDepositWallet (spotMeta USDC.evmContract). Pulls `token()` from msg.sender and credits
/// the sender's HyperCore account on `destinationDex` (type(uint32).max = spot) [VERIFY against Circle docs].
interface ICoreDepositWallet {
    function deposit(uint256 amount, uint32 destinationDex) external;

    function token() external view returns (address);
}
