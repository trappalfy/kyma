// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IERC721Errors} from "@openzeppelin/contracts/interfaces/draft-IERC6093.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {StreakStatus, StreakUpdate, AddressAliasHelper} from "kyma-shared/KymaShared.sol";
import {KymaArt} from "../src/KymaArt.sol";
import {KymaStreaks} from "../src/KymaStreaks.sol";
import {ElysiumBase} from "./utils/ElysiumBase.sol";

contract KymaStreaksTest is ElysiumBase {
    event MessageIgnored(uint256 indexed tokenId, uint8 reason);
    event StreakSettled(uint256 indexed tokenId, uint256 payout6, uint256 cumBridged6, uint64 nonce);
    event StreakRedeemed(uint256 indexed tokenId, address indexed holder, uint256 payout6);

    // ---------------------------------------------------------------- sender checks

    function test_aliasIsTheOnlySender() public view {
        assertEq(streaks.kymaVault(), VAULT);
        assertEq(streaks.vaultAlias(), address(uint160(VAULT) + uint160(0x1111000000000000000000000000000000001111)));
        assertEq(AddressAliasHelper.undoL1ToL2Alias(streaks.vaultAlias()), VAULT);
        assertEq(address(streaks.usdc()), address(usdc));
        assertEq(streaks.name(), "Kyma Streak");
        assertEq(streaks.symbol(), "KYMA-S");
    }

    function test_messagesRejectEveryoneButTheAlias() public {
        address[4] memory callers = [VAULT, admin, alice, address(this)];
        StreakUpdate[] memory us = new StreakUpdate[](1);
        us[0] = _upd(1, 1, StreakStatus.Live, 0, 1);
        for (uint256 i = 0; i < callers.length; i++) {
            vm.startPrank(callers[i]);
            vm.expectRevert(KymaStreaks.NotVault.selector);
            streaks.mint(alice, 1, 0, 2, 20e6, 0, ACCOUNT, 19.8e6);
            vm.expectRevert(KymaStreaks.NotVault.selector);
            streaks.update(us);
            vm.expectRevert(KymaStreaks.NotVault.selector);
            streaks.settle(1, 1e6, 1e6, 1);
            vm.stopPrank();
        }
    }

    // ---------------------------------------------------------------- mint

    function test_mintStoresInfoAndValue() public {
        _mint(alice, 1);
        assertEq(streaks.ownerOf(1), alice);
        KymaStreaks.Info memory info = streaks.infoOf(1);
        assertTrue(info.minted);
        assertEq(info.account, ACCOUNT);
        assertEq(info.nLegs, 2);
        assertEq(info.bankBps, 2_500);
        assertEq(info.stake6, 20e6);
        assertEq(uint256(info.legsPacked), _packed2());
        assertEq(streaks.mirrorOf(1).value6, 19.8e6);
        assertEq(uint8(streaks.statusOf(1)), uint8(StreakStatus.Pending));
        assertEq(streaks.updateNonce(1), 0);
        (uint8 u0, uint8 s0) = streaks.legOf(1, 0);
        (uint8 u1, uint8 s1) = streaks.legOf(1, 1);
        assertEq(u0, 0);
        assertEq(s0, 0);
        assertEq(u1, 1);
        assertEq(s1, 1);
    }

    function test_mintTwiceIsIgnored() public {
        _mint(alice, 1);
        vm.expectEmit(true, false, false, true, address(streaks));
        emit MessageIgnored(1, 1);
        vm.prank(vaultAlias);
        streaks.mint(bob, 1, 7, 5, 50e6, 5_000, address(0xBEEF), 1);
        assertEq(streaks.ownerOf(1), alice);
        assertEq(streaks.infoOf(1).stake6, 20e6);
        assertEq(streaks.infoOf(1).nLegs, 2);
        assertEq(streaks.balanceOf(bob), 0);
    }

    function test_updateBeforeMintKeepsNewerValue() public {
        _update(_upd(1, 3, StreakStatus.Live, 0, 25e6));
        _mint(alice, 1); // the mint ticket was delivered late (manual redeem of a failed ticket)
        assertEq(streaks.ownerOf(1), alice);
        assertEq(streaks.mirrorOf(1).value6, 25e6);
        assertEq(streaks.updateNonce(1), 3);
        assertEq(uint8(streaks.statusOf(1)), uint8(StreakStatus.Live));
    }

    // ---------------------------------------------------------------- update

    function test_updateAppliesOnlyNewerNonces() public {
        _mint(alice, 1);
        StreakUpdate memory u = _upd(1, 2, StreakStatus.Live, 0, 21e6);
        u.results[0] = 0;
        u.px8s[0] = 50_000_000;
        u.shares8s[0] = 39e8;
        u.outcomes[0] = 4242;
        u.expiries[0] = 1_796_968_800;
        u.banked6 = 1e6;
        _update(u);
        KymaStreaks.Mirror memory m = streaks.mirrorOf(1);
        assertEq(m.nonce, 2);
        assertEq(uint8(m.status), uint8(StreakStatus.Live));
        assertEq(m.px8s[0], 50_000_000);
        assertEq(m.shares8s[0], 39e8);
        assertEq(m.outcomes[0], 4242);
        assertEq(m.expiries[0], 1_796_968_800);
        assertEq(m.value6, 21e6);
        assertEq(m.banked6, 1e6);

        // older and equal nonces are ignored (out-of-order or replayed tickets)
        vm.expectEmit(true, false, false, true, address(streaks));
        emit MessageIgnored(1, 2);
        _update(_upd(1, 1, StreakStatus.Busted, 0, 0));
        _update(_upd(1, 2, StreakStatus.Busted, 0, 0));
        assertEq(uint8(streaks.statusOf(1)), uint8(StreakStatus.Live));
        assertEq(streaks.mirrorOf(1).value6, 21e6);

        StreakUpdate memory u3 = _upd(1, 5, StreakStatus.Rolling, 1, 40e6);
        u3.results[0] = 1;
        _update(u3);
        m = streaks.mirrorOf(1);
        assertEq(m.nonce, 5);
        assertEq(m.currentLeg, 1);
        assertEq(m.results[0], 1);
        assertEq(m.value6, 40e6);
    }

    function test_updateBatchMixesAppliedAndIgnored() public {
        _mint(alice, 1);
        _mint(bob, 2);
        _update(_upd(2, 4, StreakStatus.Live, 0, 1));
        StreakUpdate[] memory us = new StreakUpdate[](2);
        us[0] = _upd(1, 1, StreakStatus.Live, 0, 22e6);
        us[1] = _upd(2, 3, StreakStatus.Busted, 0, 0); // stale
        vm.prank(vaultAlias);
        streaks.update(us);
        assertEq(streaks.updateNonce(1), 1);
        assertEq(streaks.updateNonce(2), 4);
        assertEq(uint8(streaks.statusOf(2)), uint8(StreakStatus.Live));
    }

    // ---------------------------------------------------------------- settle

    function test_settleOnceThenUpdatesAndSettlesAreIgnored() public {
        _mint(alice, 1);
        _update(_upd(1, 4, StreakStatus.Won, 1, 30e6));
        vm.expectEmit(true, false, false, true, address(streaks));
        emit StreakSettled(1, 30e6, 30e6, 6);
        _settle(1, 30e6, 6);
        KymaStreaks.Payout memory p = streaks.payoutOf(1);
        assertTrue(p.settled);
        assertFalse(p.redeemed);
        assertEq(p.payout6, 30e6);
        assertEq(p.cumBridged6, 30e6);
        assertEq(uint8(streaks.statusOf(1)), uint8(StreakStatus.Paid));
        assertEq(streaks.updateNonce(1), 6);
        assertEq(streaks.totalSettled6(), 30e6);

        _update(_upd(1, 9, StreakStatus.Live, 0, 1)); // late update after settle
        assertEq(uint8(streaks.statusOf(1)), uint8(StreakStatus.Paid));
        assertEq(streaks.updateNonce(1), 6);

        vm.expectEmit(true, false, false, true, address(streaks));
        emit MessageIgnored(1, 3);
        vm.prank(vaultAlias);
        streaks.settle(1, 99e6, 99e6, 10);
        assertEq(streaks.payoutOf(1).payout6, 30e6);
        assertEq(streaks.totalSettled6(), 30e6);
    }

    function test_settleBumpsNonceEvenIfStale() public {
        _mint(alice, 1);
        _update(_upd(1, 7, StreakStatus.Busted, 0, 5e6));
        _settle(1, 5e6, 3); // settle nonce older than the mirror: still a new version for market listings
        assertEq(streaks.updateNonce(1), 8);
    }

    function test_settleBeforeMintThenMintThenRedeem() public {
        _settle(1, 12e6, 2);
        _arrive(12e6);
        vm.prank(alice);
        vm.expectRevert(KymaStreaks.NotHolder.selector);
        streaks.redeem(1);
        _mint(alice, 1);
        assertEq(uint8(streaks.statusOf(1)), uint8(StreakStatus.Paid));
        assertEq(streaks.mirrorOf(1).value6, 0); // value from mint not applied after settle
        vm.prank(alice);
        streaks.redeem(1);
        assertEq(usdc.balanceOf(alice), 10_000e6 + 12e6);
    }

    // ---------------------------------------------------------------- redeem

    function test_redeemHolderOnlyAndBurns() public {
        _mint(alice, 1);
        _settle(1, 30e6, 3);
        _arrive(30e6);
        assertTrue(streaks.redeemable(1));

        vm.prank(bob);
        vm.expectRevert(KymaStreaks.NotHolder.selector);
        streaks.redeem(1);

        vm.prank(alice);
        streaks.transferFrom(alice, bob, 1);
        vm.prank(alice);
        vm.expectRevert(KymaStreaks.NotHolder.selector);
        streaks.redeem(1);

        vm.expectEmit(true, true, false, true, address(streaks));
        emit StreakRedeemed(1, bob, 30e6);
        vm.prank(bob);
        streaks.redeem(1);
        assertEq(usdc.balanceOf(bob), 10_000e6 + 30e6);
        assertEq(usdc.balanceOf(address(streaks)), 0);
        assertEq(streaks.totalRedeemed6(), 30e6);
        assertTrue(streaks.payoutOf(1).redeemed);
        assertEq(uint8(streaks.statusOf(1)), uint8(StreakStatus.Redeemed));
        vm.expectRevert(abi.encodeWithSelector(IERC721Errors.ERC721NonexistentToken.selector, 1));
        streaks.ownerOf(1);
        assertFalse(streaks.redeemable(1));

        vm.prank(bob);
        vm.expectRevert(KymaStreaks.NotHolder.selector);
        streaks.redeem(1);
    }

    function test_redeemBeforeSettleReverts() public {
        _mint(alice, 1);
        _arrive(30e6); // stray funds do not make an unsettled streak redeemable
        vm.prank(alice);
        vm.expectRevert(KymaStreaks.NotPaid.selector);
        streaks.redeem(1);
    }

    function test_payoutOnItsWay() public {
        _mint(alice, 1);
        _settle(1, 30e6, 3);
        assertFalse(streaks.redeemable(1));
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(KymaStreaks.PayoutOnItsWay.selector, 0, 30e6));
        streaks.redeem(1);
        _arrive(29e6);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(KymaStreaks.PayoutOnItsWay.selector, 29e6, 30e6));
        streaks.redeem(1);
        _arrive(1e6);
        vm.prank(alice);
        streaks.redeem(1);
        assertEq(usdc.balanceOf(alice), 10_000e6 + 30e6);
    }

    /// @notice Deposits finalise out of order: the cumulative check keeps every redeem solvent.
    function test_outOfOrderDeposits() public {
        _mint(alice, 1);
        _mint(bob, 2);
        _mint(carol, 3);
        _settle(1, 10e6, 3); // cum 10
        _settle(2, 20e6, 3); // cum 30
        _settle(3, 5e6, 3); // cum 35

        _arrive(20e6); // #2's deposit lands first
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(KymaStreaks.PayoutOnItsWay.selector, 20e6, 30e6));
        streaks.redeem(2);
        vm.prank(alice);
        streaks.redeem(1); // cum 10 <= 20 received
        assertEq(usdc.balanceOf(address(streaks)), 10e6);

        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(KymaStreaks.PayoutOnItsWay.selector, 20e6, 30e6));
        streaks.redeem(2);

        _arrive(5e6); // #3's deposit
        vm.prank(carol);
        vm.expectRevert(abi.encodeWithSelector(KymaStreaks.PayoutOnItsWay.selector, 25e6, 35e6));
        streaks.redeem(3);

        _arrive(10e6); // #1's deposit, last
        vm.prank(bob);
        streaks.redeem(2);
        vm.prank(carol);
        streaks.redeem(3);
        assertEq(usdc.balanceOf(address(streaks)), 0);
        assertEq(streaks.totalRedeemed6(), 35e6);
        assertEq(streaks.totalSettled6(), 35e6);
    }

    function test_redeemZeroPayoutBurnsWithoutTransfer() public {
        _mint(alice, 1);
        _update(_upd(1, 3, StreakStatus.Busted, 0, 0));
        _settle(1, 0, 4);
        vm.prank(alice);
        streaks.redeem(1);
        assertEq(streaks.balanceOf(alice), 0);
        assertEq(usdc.balanceOf(alice), 10_000e6);
    }

    // ---------------------------------------------------------------- views and admin

    function test_tokenURIRequiresToken() public {
        vm.expectRevert(abi.encodeWithSelector(IERC721Errors.ERC721NonexistentToken.selector, 9));
        streaks.tokenURI(9);
        _mint(alice, 1);
        assertGt(bytes(streaks.tokenURI(1)).length, 1000);
        assertEq(streaks.artInput(1).nowTs, block.timestamp);
        assertEq(streaks.artInput(1).stake6, 20e6);
    }

    function test_adminCanOnlySwapArt() public {
        KymaArt art2 = new KymaArt();
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, alice));
        streaks.setArt(art2);
        vm.prank(admin);
        vm.expectRevert(KymaStreaks.ZeroAddress.selector);
        streaks.setArt(KymaArt(address(0)));
        vm.prank(admin);
        streaks.setArt(art2);
        assertEq(address(streaks.art()), address(art2));
        vm.prank(admin);
        vm.expectRevert(KymaStreaks.RenounceDisabled.selector);
        streaks.renounceOwnership();
        // the admin is not a message sender
        vm.prank(admin);
        vm.expectRevert(KymaStreaks.NotVault.selector);
        streaks.settle(1, 1, 1, 1);
    }

    function test_twoStepOwnership() public {
        vm.prank(admin);
        streaks.transferOwnership(bob);
        assertEq(streaks.owner(), admin);
        vm.prank(bob);
        streaks.acceptOwnership();
        assertEq(streaks.owner(), bob);
    }

    function test_constructorRejectsZero() public {
        vm.expectRevert(KymaStreaks.ZeroAddress.selector);
        new KymaStreaks(address(0), IERC20(address(usdc)), art, admin);
        vm.expectRevert(KymaStreaks.ZeroAddress.selector);
        new KymaStreaks(VAULT, IERC20(address(0)), art, admin);
        vm.expectRevert(KymaStreaks.ZeroAddress.selector);
        new KymaStreaks(VAULT, IERC20(address(usdc)), KymaArt(address(0)), admin);
    }

    /// @notice Any delivery order of deposits keeps the cumulative check sound.
    function testFuzz_depositOrderNeverOverpays(uint256 seed) public {
        uint256 n = 4;
        uint256[] memory amounts = new uint256[](n);
        for (uint256 i = 0; i < n; i++) {
            amounts[i] = (uint256(keccak256(abi.encode(seed, i))) % 50e6) + 1;
            _mint(alice, i + 1);
            _settle(i + 1, amounts[i], 1);
        }
        bool[] memory arrived = new bool[](n);
        bool[] memory redeemed = new bool[](n);
        for (uint256 step = 0; step < n; step++) {
            uint256 k = uint256(keccak256(abi.encode(seed, "d", step))) % n;
            while (arrived[k]) k = (k + 1) % n;
            arrived[k] = true;
            _arrive(amounts[k]);
            for (uint256 j = 0; j < n; j++) {
                if (redeemed[j]) continue;
                uint256 bal = usdc.balanceOf(address(streaks));
                vm.prank(alice);
                try streaks.redeem(j + 1) {
                    redeemed[j] = true;
                    assertLe(amounts[j], bal);
                } catch {}
            }
        }
        for (uint256 j = 0; j < n; j++) {
            assertTrue(redeemed[j], "everything redeemable once all deposits landed");
        }
        assertEq(usdc.balanceOf(address(streaks)), 0);
    }
}
