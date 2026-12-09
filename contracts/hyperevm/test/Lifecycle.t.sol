// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {StreakStatus, RESULT_HIT, RESULT_MISS, RESULT_PARTIAL} from "kyma-shared/KymaShared.sol";
import {Leg, Params, LegState, Streak} from "../src/KymaTypes.sol";
import {KymaStreaks} from "kyma-elysium/KymaStreaks.sol";
import {KymaMarket} from "kyma-elysium/KymaMarket.sol";
import {KymaBase} from "./utils/KymaBase.sol";

/// @notice End-to-end: open (open + openFor) -> enterLeg slices -> confirmLeg -> settleLeg (hit, miss,
/// fractional) -> roll to the next day via OutcomeRegistry -> payout (both steps) -> mint / update / settle
/// delivered to KymaStreaks through the vault's L2 alias -> redeem by the holder, with KymaMarket list / buy /
/// cancel and update-nonce invalidation on the way.
contract LifecycleTest is KymaBase {
    uint64 internal E1; // expiry of day-1 markets
    uint64 internal E2;
    uint64 internal E3;

    function test_fullLifecycle() public {
        E1 = currentExpiry();
        E2 = E1 + DAY;
        E3 = E2 + DAY;

        // ---- day 1 markets (registered inside today's 06:00 window)
        uint32 a1 = registerMarket(ASSET_A, E1);
        uint32 b1 = registerMarket(ASSET_B, E1);
        setBook(a1, UP, 50_000_000);
        core.setFill(asset(a1, UP), 50_000_000, 10_000, false);
        setBook(b1, DOWN, 40_000_000);
        core.setFill(asset(b1, DOWN), 40_000_000, 10_000, false);

        // ---- open: direct (alice), Relay openFor (bob, bank 50%), direct (carol)
        uint256 id1 = openAs(alice, legs2(ASSET_A, UP, ASSET_B, DOWN), 0, 50e6);
        Leg[] memory l2 = new Leg[](3);
        l2[0] = Leg(ASSET_A, UP);
        l2[1] = Leg(ASSET_A, DOWN);
        l2[2] = Leg(ASSET_B, UP);
        uint256 relayBefore = usdc.balanceOf(relay);
        vm.prank(relay);
        uint256 id2 = vault.openFor(bob, l2, 5_000, 40e6);
        assertEq(relayBefore - usdc.balanceOf(relay), 40e6, "openFor pulls from msg.sender");
        uint256 id3 = openAs(carol, legs2(ASSET_B, DOWN, ASSET_A, UP), 2_500, 20e6);

        assertEq(streak(id2).owner, bob);
        assertEq(uint8(streak(id1).status), uint8(StreakStatus.Pending));
        assertEq(streak(id1).fee6, 0.5e6);
        assertEq(streak(id1).capital6, 49.5e6);
        assertEq(vault.tvl6(), 110e6);
        assertEq(vault.activeStreaks(), 3);

        // mint tickets reach Elysium through the alias
        deliverAll();
        assertEq(streaks.ownerOf(id1), alice);
        assertEq(streaks.ownerOf(id2), bob);
        assertEq(streaks.ownerOf(id3), carol);
        assertEq(streaks.infoOf(id2).account, streak(id2).account);
        assertEq(streaks.mirrorOf(id1).value6, 49.5e6);

        // deposits land on HyperCore in a later block (new accounts pay 1 USDC activation from the fee budget)
        nextBlock(2);
        assertEq(coreUsdc8(streak(id1).account), 49.5e6 * 100);

        // ---- leg 1: slices, confirm
        enterAndConfirm(id1);
        enterAndConfirm(id2);
        enterAndConfirm(id3);
        assertEq(uint8(streak(id1).status), uint8(StreakStatus.Live));
        LegState memory L = legState(id1, 0);
        assertEq(L.outcome, a1);
        assertEq(L.expiry, E1);
        assertEq(L.px8, 50_000_000, "avg fill price");
        assertGt(L.shares8, 0);
        assertEq(L.shares8 % 1e8, 0, "whole shares");

        // mirror the Live state on Elysium
        uint256[] memory ids = new uint256[](3);
        (ids[0], ids[1], ids[2]) = (id1, id2, id3);
        vault.pushUpdates(ids);
        deliverAll();
        assertEq(uint8(streaks.statusOf(id1)), uint8(StreakStatus.Live));
        assertEq(streaks.mirrorOf(id1).shares8s[0], L.shares8);

        // ---- market: alice lists id1 while Live
        vm.startPrank(alice);
        streaks.approve(address(market), id1);
        uint64 nonceLive = streaks.updateNonce(id1);
        uint256 listing1 = market.list(id1, 60e6, uint64(block.timestamp + 3 days));
        vm.stopPrank();
        assertTrue(market.isValid(listing1));

        // ---- day 1 settlement: A Up wins (id1, id2 hit), B Down loses (id3 miss)
        vm.warp(E1);
        core.settleOutcome(a1, 1e8, SETTLE_FEE_BPS);
        core.settleOutcome(b1, 1e8, SETTLE_FEE_BPS);
        nextBlock(1);
        vault.settleLeg(id1);
        vault.settleLeg(id2);
        vault.settleLeg(id3);
        assertEq(legState(id1, 0).result, RESULT_HIT);
        assertEq(legState(id3, 0).result, RESULT_MISS);
        assertEq(uint8(streak(id1).status), uint8(StreakStatus.Rolling));
        assertEq(uint8(streak(id3).status), uint8(StreakStatus.Busted));
        assertEq(streak(id3).value6, streak(id3).rest6, "busted on leg 1 keeps only the rest");

        // bank 50%: half of T_1 is banked for id2
        Streak memory s2 = streak(id2);
        assertEq(s2.banked6, (s2.capital6 + s2.banked6) / 2);
        assertEq(s2.currentLeg, 1);

        // the Rolling update invalidates alice's listing (buyer protection)
        vault.pushUpdates(ids);
        deliverAll();
        assertFalse(market.isValid(listing1));
        l2usdc.mint(bob, 1_000e6);
        vm.prank(bob);
        l2usdc.approve(address(market), type(uint256).max);
        vm.prank(bob);
        vm.expectRevert();
        market.buy(listing1, nonceLive);
        vm.prank(alice);
        market.cancel(listing1);

        // ---- day 2: roll via the registry inside the 06:00 window
        uint32 a2 = registerMarket(ASSET_A, E2);
        uint32 b2 = registerMarket(ASSET_B, E2);
        setBook(b2, DOWN, 45_000_000);
        core.setFill(asset(b2, DOWN), 45_000_000, 10_000, false);
        setBook(a2, DOWN, 48_000_000);
        core.setFill(asset(a2, DOWN), 48_000_000, 10_000, false);

        enterAll(id1);
        enterAll(id2);
        // slices of legs 2+ are spread over the window
        assertGe(streak(id1).lastSliceTime, uint256(E1) + 50 minutes);
        nextBlock(10);
        vault.confirmLeg(id1);
        vault.confirmLeg(id2);
        assertEq(uint8(streak(id1).status), uint8(StreakStatus.Live));
        assertEq(legState(id1, 1).outcome, b2);

        // re-list id1 at the current nonce; bob buys it
        vault.pushUpdates(ids);
        deliverAll();
        uint64 nonceNow = streaks.updateNonce(id1);
        vm.startPrank(alice);
        uint256 listing2 = market.list(id1, 60e6, uint64(block.timestamp + 1 days));
        vm.stopPrank();
        uint256 aliceL2Before = l2usdc.balanceOf(alice);
        vm.prank(bob);
        market.buy(listing2, nonceNow);
        assertEq(streaks.ownerOf(id1), bob);
        assertEq(l2usdc.balanceOf(treasury), 0.3e6, "0.5% market fee");
        assertEq(l2usdc.balanceOf(alice) - aliceL2Before, 59.7e6);

        // ---- day 2 settlement: B Down wins (id1 hit, last leg -> Won), A settles fractionally 0.5 (id2 partial)
        vm.warp(E2);
        core.settleOutcome(b2, 0, SETTLE_FEE_BPS);
        core.settleOutcome(a2, 50_000_000, SETTLE_FEE_BPS);
        nextBlock(1);
        vault.settleLeg(id1);
        vault.settleLeg(id2);
        assertEq(uint8(streak(id1).status), uint8(StreakStatus.Won));
        assertEq(legState(id2, 1).result, RESULT_PARTIAL);
        assertEq(uint8(streak(id2).status), uint8(StreakStatus.Rolling), "fractional value >= min stake keeps rolling");

        // ---- day 3 for id2: B Up loses -> Busted, pays the bank
        uint32 b3 = registerMarket(ASSET_B, E3);
        setBook(b3, UP, 60_000_000);
        core.setFill(asset(b3, UP), 60_000_000, 10_000, false);
        enterAll(id2);
        nextBlock(10);
        vault.confirmLeg(id2);
        uint256 banked2 = streak(id2).banked6;
        vm.warp(E3);
        core.settleOutcome(b3, 0, SETTLE_FEE_BPS);
        nextBlock(1);
        vault.settleLeg(id2);
        assertEq(uint8(streak(id2).status), uint8(StreakStatus.Busted));
        assertEq(streak(id2).value6, banked2 + streak(id2).rest6);

        // ---- payout, step A then step B in a later block
        uint256 expected1 = coreUsdc8(streak(id1).account) / 100;
        uint256 expected2 = coreUsdc8(streak(id2).account) / 100;
        uint256 expected3 = coreUsdc8(streak(id3).account) / 100;
        assertGe(expected1, streak(id1).value6, "account holds at least the booked value");
        vault.payout(ids);
        assertEq(uint8(streak(id1).status), uint8(StreakStatus.Won), "step A keeps status");
        vault.payout(ids); // same block: nothing
        nextBlock(2);
        vault.payout(ids);
        assertEq(uint8(streak(id1).status), uint8(StreakStatus.Paid));
        assertEq(streak(id1).payout6, expected1);
        assertEq(streak(id2).payout6, expected2);
        assertEq(streak(id3).payout6, expected3);
        assertEq(vault.cumBridged6(), expected1 + expected2 + expected3);
        assertEq(vault.tvl6(), 0);
        assertEq(vault.activeStreaks(), 0);
        assertEq(vault.freeAccounts().length, 3, "accounts recycled");

        // settle message first, USDC later: "Payout on its way"
        uint256 settleTickets = inbox.ticketCount();
        for (uint256 t = inbox.cursor(); t < settleTickets; t++) {
            inbox.deliver(t);
        }
        assertEq(uint8(streaks.statusOf(id1)), uint8(StreakStatus.Paid));
        vm.prank(bob);
        vm.expectRevert();
        streaks.redeem(id1);

        router.deliverAll();
        // only the holder redeems
        vm.prank(alice);
        vm.expectRevert(KymaStreaks.NotHolder.selector);
        streaks.redeem(id1);
        uint256 bobBefore = l2usdc.balanceOf(bob);
        vm.prank(bob);
        streaks.redeem(id1);
        assertEq(l2usdc.balanceOf(bob) - bobBefore, expected1);
        vm.prank(bob);
        streaks.redeem(id2);
        vm.prank(carol);
        streaks.redeem(id3);
        assertEq(l2usdc.balanceOf(address(streaks)), 0);
        assertEq(streaks.totalRedeemed6(), expected1 + expected2 + expected3);
        assertEq(uint8(streaks.statusOf(id1)), uint8(StreakStatus.Redeemed));
        vm.expectRevert();
        streaks.ownerOf(id1);

        // replaying every ticket changes nothing
        uint256 redeemed = streaks.totalRedeemed6();
        for (uint256 t = 0; t < inbox.ticketCount(); t++) {
            inbox.replay(t);
        }
        assertEq(streaks.totalRedeemed6(), redeemed);
        assertEq(uint8(streaks.statusOf(id1)), uint8(StreakStatus.Redeemed));

        // ---- a new streak reuses a recycled account: no activation fee
        uint256 feesBefore = vault.feesAccrued6();
        uint256 id4 = openAs(alice, legs2(ASSET_A, UP, ASSET_B, UP), 0, 20e6);
        assertEq(vault.feesAccrued6(), feesBefore + 0.2e6);
        assertEq(vault.freeAccounts().length, 2);
        assertEq(streak(id4).account, streak(id3).account, "last recycled account is reused first");

        // USDC never sat on the vault beyond fees
        assertEq(usdc.balanceOf(address(vault)), vault.feesAccrued6());
    }
}
