// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {StreakStatus, StreakUpdate, AddressAliasHelper} from "kyma-shared/KymaShared.sol";
import {KymaArt} from "../../src/KymaArt.sol";
import {KymaStreaks} from "../../src/KymaStreaks.sol";
import {KymaMarket} from "../../src/KymaMarket.sol";
import {MockUSDC} from "../mocks/MockUSDC.sol";

/// @notice Elysium-side fixture. KymaVault lives on HyperEVM; here only its address matters, and messages are
/// delivered the way ArbOS delivers retryables: msg.sender = applyL1ToL2Alias(kymaVault).
abstract contract ElysiumBase is Test {
    address internal constant VAULT = 0x00000000000000000000000000000000000ba017;
    address internal constant ACCOUNT = 0x000000000000000000000000000000000000Acc1;

    address internal vaultAlias;
    MockUSDC internal usdc;
    KymaArt internal art;
    KymaStreaks internal streaks;
    KymaMarket internal market;

    address internal admin = makeAddr("admin");
    address internal treasury = makeAddr("treasury");
    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");
    address internal carol = makeAddr("carol");

    uint256 internal delivered6; // USDC "bridged in" so far
    uint256 internal cum6; // vault-side cumBridged6

    function setUp() public virtual {
        vm.warp(1_796_860_800 + 6 hours + 5 minutes); // 2026-12-10 06:05 UTC
        vaultAlias = AddressAliasHelper.applyL1ToL2Alias(VAULT);
        usdc = new MockUSDC();
        art = new KymaArt();
        streaks = new KymaStreaks(VAULT, IERC20(address(usdc)), art, admin);
        market = new KymaMarket(streaks, IERC20(address(usdc)), treasury, 50, admin);
        address[3] memory users = [alice, bob, carol];
        for (uint256 i = 0; i < users.length; i++) {
            usdc.mint(users[i], 10_000e6);
            vm.prank(users[i]);
            usdc.approve(address(market), type(uint256).max);
        }
    }

    /// @dev legs: (underlying << 8 | side) at bits [16i, 16i+16)
    function _packed2() internal pure returns (uint256) {
        return (uint256(0) << 8 | 0) | ((uint256(1) << 8 | 1) << 16);
    }

    function _mint(address owner, uint256 id) internal {
        _mintN(owner, id, 2, 20e6);
    }

    function _mintN(address owner, uint256 id, uint8 nLegs, uint256 stake6) internal {
        vm.prank(vaultAlias);
        streaks.mint(owner, id, _packed2(), nLegs, stake6, 2_500, ACCOUNT, (stake6 * 99) / 100);
    }

    function _upd(uint256 id, uint64 nonce, StreakStatus status, uint8 currentLeg, uint256 value6)
        internal
        pure
        returns (StreakUpdate memory u)
    {
        u.streakId = id;
        u.nonce = nonce;
        u.status = status;
        u.currentLeg = currentLeg;
        u.value6 = value6;
    }

    function _update(StreakUpdate memory u) internal {
        StreakUpdate[] memory us = new StreakUpdate[](1);
        us[0] = u;
        vm.prank(vaultAlias);
        streaks.update(us);
    }

    /// @dev Vault-side payout: cumBridged6 grows in bridging order; the settle carries it.
    function _settle(uint256 id, uint256 amount6, uint64 nonce) internal returns (uint256 cumAfter6) {
        cum6 += amount6;
        cumAfter6 = cum6;
        vm.prank(vaultAlias);
        streaks.settle(id, amount6, cumAfter6, nonce);
    }

    /// @dev Canonical gateway deposit finalised on Elysium.
    function _arrive(uint256 amount6) internal {
        delivered6 += amount6;
        usdc.mint(address(streaks), amount6);
    }
}
