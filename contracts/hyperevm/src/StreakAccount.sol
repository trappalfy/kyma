// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ICoreWriter, ICoreDepositWallet} from "./interfaces/IHyperCore.sol";
import {CoreWriterLib} from "./lib/CoreWriterLib.sol";

/// @title StreakAccount
/// @notice One HyperCore account per streak (EIP-1167 clone, no private key). Only KymaVault can call it.
/// Hard-wired actions: deposit USDC to HyperCore spot, IOC buy of an outcome asset (action 1), spot send of
/// USDC to the HyperEVM system address (action 6), sweep of EVM USDC back to the vault. Nothing else.
/// @dev `vault` and the system addresses are immutables of the implementation; clones delegatecall into it and
/// read the same immutables, so a clone needs no initializer and cannot be initialized by anyone else.
contract StreakAccount {
    using SafeERC20 for IERC20;

    /// @dev Circle CoreDepositWallet destination dex for HyperCore spot [VERIFY against Circle docs].
    uint32 public constant SPOT_DEX = type(uint32).max;

    address public immutable vault;
    IERC20 public immutable usdc;
    ICoreDepositWallet public immutable coreDepositWallet;
    ICoreWriter public immutable coreWriter;

    error OnlyVault();
    error NotOutcomeAsset(uint32 asset);

    modifier onlyVault() {
        if (msg.sender != vault) revert OnlyVault();
        _;
    }

    constructor(address vault_, IERC20 usdc_, ICoreDepositWallet coreDepositWallet_, ICoreWriter coreWriter_) {
        vault = vault_;
        usdc = usdc_;
        coreDepositWallet = coreDepositWallet_;
        coreWriter = coreWriter_;
    }

    /// @notice EVM USDC (6 decimals) on this account -> HyperCore spot of this account.
    function depositToCore(uint256 amount6) external onlyVault {
        usdc.forceApprove(address(coreDepositWallet), amount6);
        coreDepositWallet.deposit(amount6, SPOT_DEX);
    }

    /// @notice IOC limit buy of an outcome side. v1 never sells and never trades non-outcome assets.
    function buy(uint32 asset, uint64 limitPx8, uint64 sz8, uint128 cloid) external onlyVault {
        if (asset < CoreWriterLib.OUTCOME_ASSET_OFFSET) revert NotOutcomeAsset(asset);
        coreWriter.sendRawAction(
            CoreWriterLib.limitOrder(asset, true, limitPx8, sz8, false, CoreWriterLib.TIF_IOC, cloid)
        );
    }

    /// @notice HyperCore spot USDC (1e8) -> this account's EVM address (credited as 6-decimal USDC later).
    function withdrawToEvm(uint64 amount8) external onlyVault {
        coreWriter.sendRawAction(
            CoreWriterLib.spotSend(CoreWriterLib.USDC_SYSTEM_ADDRESS, CoreWriterLib.USDC_CORE_TOKEN, amount8)
        );
    }

    /// @notice All EVM USDC on this account -> the vault (only destination).
    function sweepToVault() external onlyVault returns (uint256 amount6) {
        amount6 = usdc.balanceOf(address(this));
        if (amount6 > 0) usdc.safeTransfer(vault, amount6);
    }
}
