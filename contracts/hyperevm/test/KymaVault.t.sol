// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {StreakStatus, RESULT_HIT, RESULT_MISS, RESULT_PARTIAL} from "kyma-shared/KymaShared.sol";
import {KymaVault} from "../src/KymaVault.sol";
import {Leg, Params, LegState, Streak, IKymaVault} from "../src/KymaTypes.sol";
import {OutcomeRegistry} from "../src/OutcomeRegistry.sol";
import {StreakAccount} from "../src/StreakAccount.sol";
import {StreakMath} from "../src/lib/StreakMath.sol";
import {HyperCoreRead} from "../src/lib/HyperCoreRead.sol";
import {IInbox, IGatewayRouter} from "../src/interfaces/IArbitrum.sol";
import {ICoreWriter, ICoreDepositWallet} from "../src/interfaces/IHyperCore.sol";
import {KymaBase} from "./utils/KymaBase.sol";

contract KymaVaultTest is KymaBase {
    uint64 internal E1;
    uint32 internal a1;
    uint32 internal b1;

    function setUp() public override {
        super.setUp();
        E1 = currentExpiry();
        a1 = registerMarket(ASSET_A, E1);
        b1 = registerMarket(ASSET_B, E1);
        setBook(a1, UP, 50_000_000);
        setBook(b1, UP, 50_000_000);
        setBook(b1, DOWN, 50_000_000);
        core.setFill(asset(a1, UP), 50_000_000, 10_000, false);
        core.setFill(asset(b1, UP), 50_000_000, 10_000, false);
        core.setFill(asset(b1, DOWN), 50_000_000, 10_000, false);
    }

    function _openDefault() internal returns (uint256 id) {
        id = openAs(alice, legs2(ASSET_A, UP, ASSET_B, UP), 0, 20e6);
        nextBlock(2);
    }

    /// 100 USDC: capital 99 = 8 x 12 USDC, so the leg uses all 6 slices (16.5 USDC each).
    function _openSliced() internal returns (uint256 id) {
        Params memory p = defaultParams();
        p.maxStake6 = 100e6;
        setParams(p);
        id = openAs(alice, legs2(ASSET_A, UP, ASSET_B, UP), 0, 100e6);
        nextBlock(2);
    }


    // ================================================================ open checks

    function test_open_legCount() public {
        vm.startPrank(alice);
        vm.expectRevert(abi.encodeWithSelector(IKymaVault.BadLegCount.selector, 1));
        vault.open(legsN(1), 0, 20e6, alice);
        vm.expectRevert(abi.encodeWithSelector(IKymaVault.BadLegCount.selector, 6));
        vault.open(legsN(6), 0, 20e6, alice);
        vault.open(legsN(5), 0, 20e6, alice);
        vm.stopPrank();
    }

    function test_open_underlyingAndSide() public {
        vm.startPrank(alice);
        vm.expectRevert(abi.encodeWithSelector(IKymaVault.UnderlyingNotAllowed.selector, uint8(7)));
        vault.open(legs2(7, UP, ASSET_A, UP), 0, 20e6, alice);
        vm.expectRevert(abi.encodeWithSelector(IKymaVault.BadSide.selector, uint8(2)));
        vault.open(legs2(ASSET_A, 2, ASSET_A, UP), 0, 20e6, alice);
        vm.stopPrank();
        vm.prank(admin);
        vault.setUnderlying(ASSET_B, false);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(IKymaVault.UnderlyingNotAllowed.selector, ASSET_B));
        vault.open(legs2(ASSET_A, UP, ASSET_B, UP), 0, 20e6, alice);
    }

    function test_open_bankOptions() public {
        openAs(alice, legsN(2), 0, 20e6);
        openAs(alice, legsN(2), 2_500, 20e6);
        openAs(alice, legsN(2), 5_000, 20e6);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(IKymaVault.BadBank.selector, uint16(1_000)));
        vault.open(legsN(2), 1_000, 20e6, alice);
    }

    function test_open_stakeBounds() public {
        vm.startPrank(alice);
        vm.expectRevert(abi.encodeWithSelector(IKymaVault.StakeOutOfBounds.selector, 20e6 - 1));
        vault.open(legsN(2), 0, 20e6 - 1, alice);
        vm.expectRevert(abi.encodeWithSelector(IKymaVault.StakeOutOfBounds.selector, 50e6 + 1));
        vault.open(legsN(2), 0, 50e6 + 1, alice);
        vm.stopPrank();
    }

    function test_open_tvlCap() public {
        Params memory p = defaultParams();
        p.tvlCap6 = 100e6;
        setParams(p);
        openAs(alice, legsN(2), 0, 50e6);
        openAs(bob, legsN(2), 0, 50e6);
        vm.prank(carol);
        vm.expectRevert(IKymaVault.TvlCapReached.selector);
        vault.open(legsN(2), 0, 20e6, carol);
    }

    function test_open_maxActive() public {
        Params memory p = defaultParams();
        p.maxActiveStreaks = 1;
        setParams(p);
        openAs(alice, legsN(2), 0, 20e6);
        vm.prank(bob);
        vm.expectRevert(IKymaVault.TooManyActive.selector);
        vault.open(legsN(2), 0, 20e6, bob);
    }

    function test_open_pauses() public {
        vm.prank(admin);
        vault.pauseOpens(true);
        vm.prank(alice);
        vm.expectRevert(IKymaVault.OpensArePaused.selector);
        vault.open(legsN(2), 0, 20e6, alice);
        vm.startPrank(admin);
        vault.pauseOpens(false);
        vault.pauseAll(true);
        vm.stopPrank();
        vm.prank(relay);
        vm.expectRevert(IKymaVault.OpensArePaused.selector);
        vault.openFor(alice, legsN(2), 0, 20e6);
    }

    function test_open_gasTankMin() public {
        vm.deal(address(vault), 1 ether);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(IKymaVault.GasTankLow.selector, 1 ether, 2 ether));
        vault.open(legsN(2), 0, 20e6, alice);
        (bool ok,) = address(vault).call{value: 1 ether}("");
        assertTrue(ok);
        openAs(alice, legsN(2), 0, 20e6);
    }

    function test_open_activationBudgetOrStreakPays() public {
        uint256 fees = vault.feesAccrued6();
        vm.prank(admin);
        vault.withdrawFees(treasury, fees);
        // budget below 1 USDC: the streak pays its own activation, opens never stop
        uint256 id = openAs(alice, legsN(2), 0, 20e6);
        assertEq(vault.feesAccrued6(), 0.2e6, "only the open fee accrues");
        assertEq(streak(id).fee6, 1.2e6, "open fee + activation");
        assertEq(streak(id).capital6 + streak(id).banked6, 18.8e6);
        nextBlock(1);
        assertEq(coreUsdc8(streak(id).account), 18.8e6 * 100);
        assertEq(usdc.balanceOf(address(vault)), vault.feesAccrued6());
        // budget refilled: the protocol pays again (this open's fee counts towards it)
        vm.prank(bob);
        vault.fundActivation(1e6);
        uint256 id2 = openAs(alice, legsN(2), 0, 20e6);
        assertEq(vault.feesAccrued6(), 0.4e6);
        assertEq(streak(id2).fee6, 0.2e6);
        // the account got stake - fee + 1 USDC; HyperCore keeps the activation
        nextBlock(1);
        assertEq(coreUsdc8(streak(id2).account), 19.8e6 * 100);
        // a stake too small to cover its own activation and one order cannot even be configured
        Params memory p = defaultParams();
        p.minStake6 = 1e6;
        vm.prank(admin);
        vm.expectRevert(abi.encodeWithSelector(IKymaVault.BadParams.selector, uint8(11)));
        vault.setParams(p);
    }

    function test_open_zeroOwnerAndNotInitialized() public {
        vm.prank(alice);
        vm.expectRevert(IKymaVault.ZeroAddress.selector);
        vault.open(legsN(2), 0, 20e6, address(0));

        KymaVault fresh = new KymaVault(
            admin,
            IERC20(address(usdc)),
            ICoreDepositWallet(address(cdw)),
            ICoreWriter(CORE_WRITER),
            IInbox(address(inbox)),
            IGatewayRouter(address(router)),
            registry,
            treasury,
            defaultParams(),
            new uint8[](0),
            1_000_000,
            300_000,
            0.1 gwei
        );
        vm.expectRevert(IKymaVault.NotInitialized.selector);
        fresh.open(legsN(2), 0, 20e6, alice);
    }

    function test_openFor_pullsFromRelay() public {
        uint256 aliceBefore = usdc.balanceOf(alice);
        uint256 relayBefore = usdc.balanceOf(relay);
        vm.prank(relay);
        uint256 id = vault.openFor(alice, legsN(3), 2_500, 30e6);
        assertEq(usdc.balanceOf(alice), aliceBefore);
        assertEq(relayBefore - usdc.balanceOf(relay), 30e6);
        assertEq(streak(id).owner, alice);
        inbox.deliverAll();
        assertEq(streaks.ownerOf(id), alice);
    }

    // ================================================================ entering legs

    function test_enter_priceOutOfBounds() public {
        uint256 id = _openDefault();
        setBook(a1, UP, 90_000_000);
        vm.expectRevert(abi.encodeWithSelector(IKymaVault.PriceOutOfBounds.selector, uint64(90_000_000)));
        vault.enterLeg(id, 0);
        setBook(a1, UP, 5_000_000);
        vm.expectRevert(abi.encodeWithSelector(IKymaVault.PriceOutOfBounds.selector, uint64(5_000_000)));
        vault.enterLeg(id, 0);
        core.setBbo(asset(a1, UP), 0, 0);
        vm.expectRevert(abi.encodeWithSelector(IKymaVault.PriceOutOfBounds.selector, uint64(0)));
        vault.enterLeg(id, 0);
    }

    function test_enter_precompileFailureIsCaught() public {
        uint256 id = _openDefault();
        core.clearBbo(asset(a1, UP)); // mock precompile now burns all gas given, like invalid input
        vm.expectRevert(abi.encodeWithSelector(HyperCoreRead.PrecompileFailed.selector, address(0x080e)));
        vault.enterLeg(id, 0);
    }

    function test_enter_limitPriceAndSizeOnChain() public {
        uint256 id = _openDefault();
        vault.enterLeg(id, 0);
        // capital 19.8 < 2 x 12 USDC: one order; limit = 0.50 * 1.015 = 0.5075; floor(19.8 / 0.5075) = 39 shares,
        // worth 19.79 USDC at the limit, above HyperCore's 10 USDC minimum order
        (, bytes memory data,) = core.actionAt(core.actionCount() - 1);
        bytes memory fields = new bytes(data.length - 4);
        for (uint256 i = 0; i < fields.length; i++) {
            fields[i] = data[i + 4];
        }
        (uint32 a, bool isBuy, uint64 px, uint64 sz, bool ro, uint8 tif, uint128 cloid) =
            abi.decode(fields, (uint32, bool, uint64, uint64, bool, uint8, uint128));
        assertEq(a, asset(a1, UP));
        assertTrue(isBuy);
        assertEq(px, 50_750_000);
        assertEq(sz, 39e8);
        assertEq(streak(id).legSlices, 1);
        assertFalse(ro);
        assertEq(tif, 3);
        assertEq(cloid, uint128(uint256(keccak256(abi.encode(id, uint8(0), uint8(0))))));
        assertEq(uint8(streak(id).status), uint8(StreakStatus.Rolling));
    }

    function test_enter_sliceRules() public {
        uint256 id = _openSliced();
        vault.enterLeg(id, 0);
        vm.expectRevert(abi.encodeWithSelector(IKymaVault.SliceAlreadySent.selector, uint8(0)));
        vault.enterLeg(id, 0);
        vm.expectRevert(abi.encodeWithSelector(IKymaVault.BadSlice.selector, uint8(6), uint8(6)));
        vault.enterLeg(id, 6);
    }

    function test_enter_everySliceClearsTheMinimumOrder() public {
        Params memory p = defaultParams();
        p.maxStake6 = 1_000e6;
        p.tvlCap6 = 10_000e6;
        setParams(p);
        uint256[4] memory stakes = [uint256(20e6), 50e6, 73e6, 1_000e6];
        uint8[4] memory want = [1, 4, 6, 6];
        for (uint256 i = 0; i < stakes.length; i++) {
            uint256 id = openAs(alice, legs2(ASSET_A, UP, ASSET_B, UP), 0, stakes[i]);
            nextBlock(2);
            enterAll(id);
            assertEq(streak(id).legSlices, want[i], "slices by size");
            for (uint8 k = 0; k < want[i]; k++) {
                (,, uint64 sz) = _lastOrderOf(want[i] - k);
                // size x limit px (8 + 8 decimals) >= 10 USDC
                assertGe(uint256(sz) * 50_750_000 / 1e8, 10e8, "order value >= 10 USDC");
            }
        }
    }

    /// The `back`-th most recent CoreWriter order (1 = last).
    function _lastOrderOf(uint256 back) internal view returns (uint32 a, uint64 px, uint64 sz) {
        (, bytes memory data,) = core.actionAt(core.actionCount() - back);
        bytes memory fields = new bytes(data.length - 4);
        for (uint256 i = 0; i < fields.length; i++) {
            fields[i] = data[i + 4];
        }
        (a,, px, sz,,,) = abi.decode(fields, (uint32, bool, uint64, uint64, bool, uint8, uint128));
    }

    function test_params_sliceFloorAndMinStake() public {
        Params memory p = defaultParams();
        p.minSliceValue6 = 10e6;
        vm.prank(admin);
        vm.expectRevert(abi.encodeWithSelector(IKymaVault.BadParams.selector, uint8(10)));
        vault.setParams(p);
        // the smallest stake must buy leg 1 after a 2% fee and a 1 USDC activation: 13.27 USDC with 12 USDC slices
        p = defaultParams();
        p.minStake6 = 13e6;
        vm.prank(admin);
        vm.expectRevert(abi.encodeWithSelector(IKymaVault.BadParams.selector, uint8(11)));
        vault.setParams(p);
        p.minStake6 = 13.3e6;
        setParams(p);
    }

    function test_enter_coreBalanceNotReady() public {
        uint256 id = openAs(alice, legsN(2), 0, 20e6); // deposit not yet processed by HyperCore
        vm.expectRevert(abi.encodeWithSelector(IKymaVault.CoreBalanceNotReady.selector, 0, 19.8e6 * 100));
        vault.enterLeg(id, 0);
    }

    function test_enter_minTimeToExpiryAndRegistry() public {
        vm.warp(E1 - 20 minutes);
        uint256 id = _openDefault();
        vm.expectRevert(abi.encodeWithSelector(IKymaVault.TooCloseToExpiry.selector, E1));
        vault.enterLeg(id, 0);
        // after 06:00 the next day's market is needed
        vm.warp(E1 + 1);
        vm.expectRevert(abi.encodeWithSelector(IKymaVault.MarketNotRegistered.selector, uint32((E1 + DAY) / DAY), ASSET_A));
        vault.enterLeg(id, 0);
        uint32 a2 = registerMarket(ASSET_A, E1 + DAY);
        setBook(a2, UP, 50_000_000);
        vault.enterLeg(id, 0);
        assertEq(legState(id, 0).outcome, a2);
    }

    function test_enter_leg1WaitsForTheRollInTheEvening() public {
        // 20:00 UTC: today's market is nearly decided
        vm.warp(E1 - 10 hours);
        setBook(a1, UP, 97_000_000);
        uint256 id = _openSliced();
        uint64 opened = streak(id).openTime;
        vm.expectRevert(abi.encodeWithSelector(IKymaVault.PriceOutOfBounds.selector, uint64(97_000_000)));
        vault.enterLeg(id, 0);
        (uint32 o0, uint64 x0,) = vault.currentMarket(id);
        assertEq(o0, a1, "first window: today's market");
        assertEq(x0, E1);

        // a swing back into bounds later the same evening cannot pull it into today's market
        vm.warp(opened + 60 minutes);
        setBook(a1, UP, 80_000_000);
        vm.expectRevert(abi.encodeWithSelector(IKymaVault.OutsideRollWindow.selector, opened, opened + 60 minutes));
        vault.enterLeg(id, 0);
        (, uint64 x1,) = vault.currentMarket(id);
        assertEq(x1, 0, "waiting: tomorrow's market is not registered yet");
        vm.expectRevert(abi.encodeWithSelector(IKymaVault.TooEarly.selector, uint256(E1) + 60 minutes));
        vault.markOutOfBounds(id);
        assertEq(uint8(streak(id).status), uint8(StreakStatus.Pending));

        // next roll window: tomorrow's market, slices spaced like every other leg
        uint32 a2 = registerMarket(ASSET_A, E1 + DAY);
        setBook(a2, UP, 50_000_000);
        core.setFill(asset(a2, UP), 50_000_000, 10_000, false);
        (uint32 o2, uint64 x2,) = vault.currentMarket(id);
        assertEq(o2, a2);
        assertEq(x2, E1 + DAY);
        vm.expectRevert(abi.encodeWithSelector(IKymaVault.SliceTooEarly.selector, E1 + 30 minutes));
        vault.enterLeg(id, 3);
        vault.enterLeg(id, 0);
        assertEq(legState(id, 0).outcome, a2);
        assertEq(streak(id).entryStart, E1);
        assertEq(streak(id).entryEnd, E1 + 60 minutes);
        vm.warp(E1 + 30 minutes);
        vault.enterLeg(id, 3);
        vm.warp(E1 + 60 minutes);
        vm.expectRevert(abi.encodeWithSelector(IKymaVault.EntryWindowOver.selector, E1 + 60 minutes));
        vault.enterLeg(id, 5);
    }

    function test_enter_leg1RollWindowCloses() public {
        vm.warp(E1 - 10 hours);
        setBook(a1, UP, 97_000_000);
        uint256 id = _openDefault();
        uint32 a2 = registerMarket(ASSET_A, E1 + DAY);
        setBook(a2, UP, 95_000_000); // tomorrow's market out of bounds through the whole roll window too
        vm.expectRevert(abi.encodeWithSelector(IKymaVault.PriceOutOfBounds.selector, uint64(95_000_000)));
        vault.enterLeg(id, 0);
        vm.warp(E1 + 60 minutes);
        vm.expectRevert(abi.encodeWithSelector(IKymaVault.OutsideRollWindow.selector, E1, E1 + 60 minutes));
        vault.enterLeg(id, 0);
        vault.markOutOfBounds(id);
        assertEq(uint8(streak(id).status), uint8(StreakStatus.Closed));
        assertEq(streak(id).value6, 19.8e6);
    }

    function test_enter_leg1RightAfterOpenFullCapital() public {
        // midday open: all slices go right away into today's market and the whole capital rides
        vm.warp(E1 - 14 hours);
        uint256 id = _openSliced();
        enterAndConfirm(id);
        assertEq(streak(id).legSlices, 6);
        assertEq(streak(id).slicesSent, 0x3f);
        assertEq(uint8(streak(id).status), uint8(StreakStatus.Live));
        assertEq(legState(id, 0).outcome, a1);
    }

    function test_enter_registryFrozenAndPauseAll() public {
        uint256 id = _openDefault();
        vm.prank(admin);
        registry.freeze(true);
        vm.expectRevert(IKymaVault.RegistryIsFrozen.selector);
        vault.enterLeg(id, 0);
        vm.startPrank(admin);
        registry.freeze(false);
        vault.pauseAll(true);
        vm.stopPrank();
        vm.expectRevert(IKymaVault.AllArePaused.selector);
        vault.enterLeg(id, 0);
    }

    function test_enter_leg2WindowAndSpacing() public {
        uint256 id = _openSliced();
        enterAndConfirm(id);
        vm.warp(E1);
        core.settleOutcome(a1, 1e8, SETTLE_FEE_BPS);
        nextBlock(1);
        vault.settleLeg(id);
        uint32 b2 = registerMarket(ASSET_B, E1 + DAY);
        setBook(b2, UP, 50_000_000);
        // slice 3 of 6 not before window start + 30 min
        vm.expectRevert(abi.encodeWithSelector(IKymaVault.SliceTooEarly.selector, E1 + 30 minutes));
        vault.enterLeg(id, 3);
        vault.enterLeg(id, 0);
        vm.warp(E1 + 30 minutes);
        vault.enterLeg(id, 3);
        vm.warp(E1 + 60 minutes);
        vm.expectRevert(abi.encodeWithSelector(IKymaVault.EntryWindowOver.selector, E1 + 60 minutes));
        vault.enterLeg(id, 5);
    }

    function test_enter_leg2OutsideWindowThenClose() public {
        uint256 id = _openDefault();
        enterAndConfirm(id);
        vm.warp(E1);
        core.settleOutcome(a1, 1e8, SETTLE_FEE_BPS);
        nextBlock(1);
        vault.settleLeg(id);
        uint32 b2 = registerMarket(ASSET_B, E1 + DAY);
        setBook(b2, UP, 95_000_000); // out of bounds through the whole window
        vm.expectRevert(abi.encodeWithSelector(IKymaVault.PriceOutOfBounds.selector, uint64(95_000_000)));
        vault.enterLeg(id, 0);
        vm.expectRevert(abi.encodeWithSelector(IKymaVault.TooEarly.selector, uint256(E1) + 60 minutes));
        vault.markOutOfBounds(id);
        vm.warp(E1 + 60 minutes);
        vm.expectRevert(abi.encodeWithSelector(IKymaVault.OutsideRollWindow.selector, E1, E1 + 60 minutes));
        vault.enterLeg(id, 0);
        uint256 value6 = streak(id).capital6 + streak(id).banked6;
        vault.markOutOfBounds(id);
        assertEq(uint8(streak(id).status), uint8(StreakStatus.Closed));
        assertEq(streak(id).value6, value6);
        payoutBoth(id);
        assertEq(uint8(streak(id).status), uint8(StreakStatus.Paid));
        assertEq(streak(id).payout6, value6);
    }

    function test_pendingNeverEnteredIsClosable() public {
        uint256 id = _openDefault();
        // first roll window after open: tomorrow 06:00-07:00
        vm.warp(E1 + 30 minutes);
        vm.expectRevert(abi.encodeWithSelector(IKymaVault.TooEarly.selector, uint256(E1) + 60 minutes));
        vault.markOutOfBounds(id);
        vm.warp(E1 + 60 minutes);
        vault.markOutOfBounds(id);
        assertEq(uint8(streak(id).status), uint8(StreakStatus.Closed));
        assertEq(streak(id).value6, 19.8e6);
        vm.expectRevert(abi.encodeWithSelector(IKymaVault.BadStatus.selector, StreakStatus.Closed));
        vault.markOutOfBounds(id);
    }

    // ================================================================ confirm

    function test_confirm_sameBlockInterimFinal() public {
        uint256 id = _openSliced();
        vault.enterLeg(id, 0);
        vm.expectRevert(IKymaVault.SameBlock.selector);
        vault.confirmLeg(id);
        nextBlock(10);
        vault.confirmLeg(id); // interim: 1 of 6 slices
        assertEq(uint8(streak(id).status), uint8(StreakStatus.Rolling));
        // 99 / 6 = 16.5 USDC per slice at a 0.5075 limit: 32 whole shares
        assertEq(legState(id, 0).shares8, 32e8);
        for (uint8 k = 1; k < 6; k++) {
            vault.enterLeg(id, k);
        }
        nextBlock(1);
        vault.confirmLeg(id); // all slices but within confirm delay: still interim
        assertEq(uint8(streak(id).status), uint8(StreakStatus.Rolling));
        nextBlock(10);
        vault.confirmLeg(id);
        assertEq(uint8(streak(id).status), uint8(StreakStatus.Live));
        LegState memory L = legState(id, 0);
        assertEq(L.shares8, 192e8);
        assertEq(L.cost8, 96e8);
        assertEq(streak(id).rest6, 99e6 - 96e6);
    }

    function test_confirm_partialFillGoesClosing() public {
        uint256 id = _openDefault();
        core.setFill(asset(a1, UP), 50_000_000, 3_000, false); // 30% fills < MIN_FILL 50%
        enterAndConfirm(id);
        assertEq(uint8(streak(id).status), uint8(StreakStatus.Closing));
        Streak memory s = streak(id);
        LegState memory L = legState(id, 0);
        assertGt(L.shares8, 0);
        // the bought shares play out, then everything pays (even on a hit)
        vm.warp(E1);
        core.settleOutcome(a1, 1e8, SETTLE_FEE_BPS);
        nextBlock(1);
        vault.settleLeg(id);
        L = legState(id, 0);
        assertEq(L.result, RESULT_HIT);
        assertEq(uint8(streak(id).status), uint8(StreakStatus.Closed));
        assertEq(streak(id).value6, L.payout8 / 100 + s.rest6 + s.banked6);
        payoutBoth(id);
        assertEq(uint8(streak(id).status), uint8(StreakStatus.Paid));
    }

    function test_confirm_noFillCloses() public {
        uint256 id = _openDefault();
        core.setFill(asset(a1, UP), 0, 10_000, true);
        enterAndConfirm(id);
        assertEq(uint8(streak(id).status), uint8(StreakStatus.Closed));
        assertEq(streak(id).value6, 19.8e6);
    }

    // ================================================================ settle

    function test_settle_guards() public {
        uint256 id = _openDefault();
        vm.expectRevert(IKymaVault.NothingToSettle.selector);
        vault.settleLeg(id);
        enterAndConfirm(id);
        vm.expectRevert(abi.encodeWithSelector(IKymaVault.NotExpired.selector, E1));
        vault.settleLeg(id);
        vm.warp(E1);
        vm.expectRevert(abi.encodeWithSelector(IKymaVault.NotSettledYet.selector, uint64(39e8)));
        vault.settleLeg(id);
        core.settleOutcome(a1, 1e8, SETTLE_FEE_BPS);
        vault.settleLeg(id);
        assertEq(legState(id, 0).result, RESULT_HIT);
    }

    function _runBank(uint16 bankBps) internal {
        uint256 id = openAs(alice, legs2(ASSET_A, UP, ASSET_B, UP), bankBps, 40e6);
        nextBlock(2);
        enterAndConfirm(id);
        Streak memory s = streak(id);
        vm.warp(E1);
        core.settleOutcome(a1, 1e8, SETTLE_FEE_BPS);
        nextBlock(1);
        vault.settleLeg(id);
        LegState memory L = legState(id, 0);
        uint256 total6 = L.payout8 / 100 + s.rest6;
        (uint256 bankAdd6, uint256 next6) = StreakMath.bankSplit(total6, bankBps);
        Streak memory t = streak(id);
        assertEq(t.banked6, bankAdd6, "B_1 = b * T_1");
        assertEq(t.capital6, next6, "C_2 = T_1 - b * T_1");
        assertEq(t.value6, total6);
        assertEq(uint8(t.status), uint8(StreakStatus.Rolling));
        assertEq(t.currentLeg, 1);

        // leg 2 misses: the bank is what is left (plus the rest)
        uint32 b2 = registerMarket(ASSET_B, E1 + DAY);
        setBook(b2, UP, 50_000_000);
        enterAll(id);
        nextBlock(10);
        vault.confirmLeg(id);
        vm.warp(E1 + DAY);
        core.settleOutcome(b2, 0, SETTLE_FEE_BPS);
        nextBlock(1);
        vault.settleLeg(id);
        assertEq(uint8(streak(id).status), uint8(StreakStatus.Busted));
        assertEq(streak(id).value6, bankAdd6 + streak(id).rest6);
    }

    function test_bank_0() public {
        _runBank(0);
    }

    function test_bank_25() public {
        _runBank(2_500);
    }

    function test_bank_50() public {
        _runBank(5_000);
    }

    function test_maxLegValueGoesToBank() public {
        Params memory p = defaultParams();
        p.maxStake6 = 100e6;
        p.maxLegValue6 = 30e6;
        setParams(p);
        uint256 id = openAs(alice, legs2(ASSET_A, UP, ASSET_B, UP), 0, 100e6);
        assertEq(streak(id).capital6, 30e6, "capped at open");
        assertEq(streak(id).banked6, 69e6, "excess banked");
        nextBlock(2);
        enterAndConfirm(id);
        uint256 rest6 = streak(id).rest6;
        vm.warp(E1);
        core.settleOutcome(a1, 1e8, SETTLE_FEE_BPS);
        nextBlock(1);
        vault.settleLeg(id);
        // T_1 ~ 57 > 30: the excess goes to bank again before leg 2
        uint256 total6 = legState(id, 0).payout8 / 100 + rest6;
        Streak memory s = streak(id);
        assertGt(total6, 30e6);
        assertEq(s.capital6, 30e6);
        assertEq(s.banked6, 69e6 + (total6 - 30e6));
        assertEq(s.value6, s.capital6 + s.banked6);
    }

    function test_fractionalBelowMinStakeCloses() public {
        uint256 id = openAs(alice, legs2(ASSET_A, UP, ASSET_B, UP), 0, 20e6);
        nextBlock(2);
        enterAndConfirm(id);
        vm.warp(E1);
        core.settleOutcome(a1, 50_000_000, SETTLE_FEE_BPS); // value ~ half of 19.8 < min stake 20
        nextBlock(1);
        vault.settleLeg(id);
        assertEq(legState(id, 0).result, RESULT_PARTIAL);
        assertEq(uint8(streak(id).status), uint8(StreakStatus.Closed));
    }

    function test_unconfirmedLegSettlesToClosed() public {
        uint256 id = _openDefault();
        enterAll(id);
        nextBlock(10);
        vm.warp(E1);
        core.settleOutcome(a1, 1e8, SETTLE_FEE_BPS);
        nextBlock(1);
        vm.expectRevert(abi.encodeWithSelector(IKymaVault.LegExpired.selector, E1));
        vault.confirmLeg(id);
        vault.settleLeg(id);
        assertEq(uint8(streak(id).status), uint8(StreakStatus.Closed));
        assertEq(streak(id).value6, coreUsdc8(streak(id).account) / 100);
    }

    function test_pauseAllStillSettlesAndPays() public {
        uint256 id = _openDefault();
        enterAndConfirm(id);
        vm.prank(admin);
        vault.pauseAll(true);
        vm.warp(E1);
        core.settleOutcome(a1, 0, SETTLE_FEE_BPS);
        nextBlock(1);
        vault.settleLeg(id);
        assertEq(uint8(streak(id).status), uint8(StreakStatus.Busted));
        payoutBoth(id);
        assertEq(uint8(streak(id).status), uint8(StreakStatus.Paid));
        pushOneExpectNothing(id);
    }

    function pushOneExpectNothing(uint256 id) internal {
        uint256[] memory ids = new uint256[](1);
        ids[0] = id;
        vm.expectRevert(IKymaVault.NothingToPush.selector);
        vault.pushUpdates(ids);
    }

    // ================================================================ payout and updates

    function test_payout_skipsUnfinishedAndRetriesFailedSend() public {
        uint256 id = _openDefault();
        uint256[] memory ids = new uint256[](1);
        ids[0] = id;
        vault.payout(ids); // Pending: skipped
        assertEq(uint8(streak(id).status), uint8(StreakStatus.Pending));

        enterAndConfirm(id);
        vm.warp(E1);
        core.settleOutcome(a1, 1e8, SETTLE_FEE_BPS);
        nextBlock(1);
        // two-leg streak: leg 1 hit rolls; force a finish by missing the roll window
        vault.settleLeg(id);
        vm.warp(E1 + 60 minutes);
        vault.markOutOfBounds(id);
        address account = streak(id).account;
        uint64 bal8 = coreUsdc8(account);

        vault.payout(ids); // step A
        uint64 req8 = streak(id).withdrawRequested8;
        assertEq(req8, bal8 - (bal8 % 100));
        // HyperCore rejects the spot send (balance moved away before processing), then the balance comes back
        core.setBalance(account, 0, 0);
        nextBlock(2);
        core.setBalance(account, 0, bal8);
        vault.payout(ids); // not arrived, too early to retry
        assertEq(uint8(streak(id).status), uint8(StreakStatus.Closed));
        vm.warp(block.timestamp + 1 hours);
        vault.payout(ids); // retry
        nextBlock(2);
        vault.payout(ids);
        assertEq(uint8(streak(id).status), uint8(StreakStatus.Paid));
        assertEq(streak(id).payout6, req8 / 100);
    }

    function test_pushUpdates_onlyChangedAndBounded() public {
        uint256 id = _openDefault();
        pushOneExpectNothing(id); // the mint carries the opening state
        uint256[] memory many = new uint256[](33);
        vm.expectRevert(abi.encodeWithSelector(IKymaVault.TooMany.selector, 33));
        vault.pushUpdates(many);
        vault.enterLeg(id, 0);
        pushOne(id);
        inbox.deliverAll();
        assertEq(uint8(streaks.statusOf(id)), uint8(StreakStatus.Rolling));
        assertEq(streaks.mirrorOf(id).outcomes[0], a1);
    }

    function test_retryablesPayFeesFromGasTank() public {
        uint256 tankBefore = address(vault).balance;
        uint256 id = _openDefault();
        uint256 t = inbox.ticketCount() - 1;
        uint256 cost = tankBefore - address(vault).balance;
        assertEq(inbox.ticket(t).value, cost);
        assertEq(inbox.ticket(t).gasLimit, 1_000_000);
        assertEq(inbox.ticket(t).maxFeePerGas, 0.1 gwei);
        // nobody can cancel Kyma tickets: the beneficiary is the vault's own alias
        assertEq(inbox.ticket(t).beneficiary, address(uint160(address(vault)) + uint160(0x1111000000000000000000000000000000001111)));
        assertGt(inbox.ticket(t).maxSubmissionCost, 0);
        assertEq(inbox.ticket(t).to, address(streaks));
        assertEq(streak(id).owner, alice);
    }

    // ================================================================ admin

    function test_admin_onlyOwner() public {
        vm.startPrank(alice);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, alice));
        vault.pauseOpens(true);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, alice));
        vault.pauseAll(true);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, alice));
        vault.setUnderlying(5, true);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, alice));
        vault.setParams(defaultParams());
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, alice));
        vault.setRetryableGas(1, 1, 1);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, alice));
        vault.withdrawFees(treasury, 1);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, alice));
        vault.setTreasury(alice);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, alice));
        vault.initialize(alice);
        vm.stopPrank();
    }

    function test_admin_paramBounds() public {
        Params memory p;
        uint8[11] memory fields = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 3];
        for (uint256 i = 0; i < fields.length; i++) {
            p = defaultParams();
            uint8 f = fields[i];
            if (i == 0) p.openFeeBps = 201;
            if (i == 1) p.slipBps = 501;
            if (i == 2) p.minFillBps = 10_001;
            if (i == 3) p.rollSlices = 25;
            if (i == 4) p.rollWindowSec = 181 minutes;
            if (i == 5) p.minTimeToExpirySec = 13 hours;
            if (i == 6) p.confirmDelaySec = 11 minutes;
            if (i == 7) p.maxLegPx8 = 96_000_000;
            if (i == 8) p.lot8 = 0;
            if (i == 9) p.minStake6 = 0;
            if (i == 10) p.rollSlices = 0;
            vm.prank(admin);
            vm.expectRevert(abi.encodeWithSelector(IKymaVault.BadParams.selector, f));
            vault.setParams(p);
        }
        p = defaultParams();
        p.minLegPx8 = 900_000;
        vm.prank(admin);
        vm.expectRevert(abi.encodeWithSelector(IKymaVault.BadParams.selector, uint8(7)));
        vault.setParams(p);
        // the edges are accepted
        p = defaultParams();
        p.openFeeBps = 200;
        p.slipBps = 500;
        p.maxLegPx8 = 95_000_000;
        p.minLegPx8 = 1_000_000;
        p.rollWindowSec = 180 minutes;
        p.rollSlices = 24;
        setParams(p);
        vm.startPrank(admin);
        vm.expectRevert(abi.encodeWithSelector(IKymaVault.BadParams.selector, uint8(22)));
        vault.setRetryableGas(1_000_000, 0, 1_001 gwei);
        vault.setRetryableGas(2_000_000, 100_000, 1 gwei);
        vm.stopPrank();
    }

    function test_admin_feesOnlyToTreasuryAndBounded() public {
        openAs(alice, legsN(2), 0, 50e6);
        uint256 fees = vault.feesAccrued6();
        vm.startPrank(admin);
        vm.expectRevert(abi.encodeWithSelector(IKymaVault.NotTreasury.selector, admin));
        vault.withdrawFees(admin, 1);
        vm.expectRevert(abi.encodeWithSelector(IKymaVault.FeesExceeded.selector, fees + 1, fees));
        vault.withdrawFees(treasury, fees + 1);
        vault.withdrawFees(treasury, fees);
        vm.expectRevert(IKymaVault.RenounceDisabled.selector);
        vault.renounceOwnership();
        vm.expectRevert(IKymaVault.AlreadyInitialized.selector);
        vault.initialize(address(1));
        vm.stopPrank();
        assertEq(usdc.balanceOf(treasury), fees);
        assertEq(usdc.balanceOf(address(vault)), 0);
    }

    function test_admin_cannotCallAccounts() public {
        uint256 id = _openDefault();
        StreakAccount account = StreakAccount(streak(id).account);
        vm.startPrank(admin);
        vm.expectRevert(StreakAccount.OnlyVault.selector);
        account.withdrawToEvm(100);
        vm.expectRevert(StreakAccount.OnlyVault.selector);
        account.sweepToVault();
        vm.expectRevert(StreakAccount.OnlyVault.selector);
        account.buy(asset(a1, UP), 1e8, 1e8, 1);
        vm.stopPrank();
    }

    function test_admin_twoStepTransfer() public {
        vm.prank(admin);
        vault.transferOwnership(bob);
        assertEq(vault.owner(), admin);
        vm.prank(bob);
        vault.acceptOwnership();
        assertEq(vault.owner(), bob);
    }

    // ================================================================ registry

    function test_registry_rules() public {
        uint64 e2 = E1 + DAY;
        vm.prank(alice);
        vm.expectRevert(OutcomeRegistry.NotRegistrar.selector);
        registry.register(uint32(e2 / DAY), ASSET_A, 77, e2);

        vm.startPrank(registrar);
        // outside the window of the creation day (now is day 1 window, e2 is created tomorrow)
        vm.expectRevert();
        registry.register(uint32(e2 / DAY), ASSET_A, 77, e2);
        vm.warp(E1 + 1);
        vm.expectRevert(abi.encodeWithSelector(OutcomeRegistry.BadExpiry.selector, e2 + 1));
        registry.register(uint32(e2 / DAY), ASSET_A, 77, e2 + 1);
        vm.expectRevert(abi.encodeWithSelector(OutcomeRegistry.DayMismatch.selector, uint32(e2 / DAY) + 1, e2));
        registry.register(uint32(e2 / DAY) + 1, ASSET_A, 77, e2);
        vm.expectRevert(abi.encodeWithSelector(OutcomeRegistry.OutcomeAlreadyUsed.selector, a1));
        registry.register(uint32(e2 / DAY), ASSET_A, a1, e2);
        registry.register(uint32(e2 / DAY), ASSET_A, 77, e2);
        vm.expectRevert(abi.encodeWithSelector(OutcomeRegistry.ExpiryNotIncreasing.selector, e2, e2));
        registry.register(uint32(e2 / DAY), ASSET_A, 78, e2);
        vm.stopPrank();

        (uint32 o, uint64 e) = registry.marketOf(uint32(e2 / DAY), ASSET_A);
        assertEq(o, 77);
        assertEq(e, e2);

        vm.prank(admin);
        registry.freeze(true);
        vm.prank(registrar);
        vm.expectRevert(OutcomeRegistry.RegistryFrozen.selector);
        registry.register(uint32(e2 / DAY), ASSET_B, 79, e2);

        vm.warp(E1 + 61 minutes);
        vm.prank(admin);
        registry.freeze(false);
        vm.prank(registrar);
        vm.expectRevert();
        registry.register(uint32(e2 / DAY), ASSET_B, 79, e2);
    }
}

/// @notice The vault itself reproduces brief §3.7 on chain (1 slice, no slip, 0.01-share lots, phi = 0.14%),
/// field by field against packages/core/vectors/example-3-7.json.
contract VaultExampleVectorsTest is KymaBase {
    string internal constant EXAMPLE = "../../packages/core/vectors/example-3-7.json";

    function setUp() public override {
        super.setUp();
        Params memory p = defaultParams();
        p.maxStake6 = 100e6;
        p.lot8 = 1_000_000;
        p.slipBps = 0;
        p.rollSlices = 1;
        setParams(p);
    }

    function test_vault_reproduces_example_3_7() public {
        string memory json = vm.readFile(EXAMPLE);
        for (uint256 c = 0; c < 4; c++) {
            uint256 snap = vm.snapshotState();
            _runCase(json, string.concat(".cases[", vm.toString(c), "]"));
            vm.revertToState(snap);
        }
    }

    function _runCase(string memory json, string memory base) internal {
        uint256 bank = vm.parseJsonUint(json, string.concat(base, ".bankBps"));
        uint256[] memory px8 = vm.parseJsonUintArray(json, string.concat(base, ".px8"));
        uint256[] memory sf8 = vm.parseJsonUintArray(json, string.concat(base, ".sf8"));
        uint256[] memory shares = vm.parseJsonUintArray(json, string.concat(base, ".expectShares8"));
        uint256[] memory rest = vm.parseJsonUintArray(json, string.concat(base, ".expectRest6"));
        uint256[] memory pay = vm.parseJsonUintArray(json, string.concat(base, ".expectPayout6"));
        uint256[] memory value = vm.parseJsonUintArray(json, string.concat(base, ".expectValue6"));
        uint256 final6 = vm.parseJsonUint(json, string.concat(base, ".expectFinal6"));

        Leg[] memory l = new Leg[](3);
        l[0] = Leg(ASSET_A, UP);
        l[1] = Leg(ASSET_B, DOWN);
        l[2] = Leg(ASSET_A, UP);
        uint64 expiry = currentExpiry();
        uint256 id = openAs(alice, l, uint16(bank), 100e6);
        nextBlock(2);
        for (uint8 i = 0; i < 3; i++) {
            uint8 under = l[i].underlying;
            uint32 o = registerMarket(under, expiry);
            setBook(o, l[i].side, uint64(px8[i]));
            vault.enterLeg(id, 0);
            nextBlock(10);
            vault.confirmLeg(id);
            assertEq(legState(id, i).shares8, shares[i], "shares8");
            assertEq(streak(id).rest6, rest[i], "rest6");
            vm.warp(expiry);
            // Up wins iff sf8 = 1; for the Down leg the Yes side settles at 1 - sf8
            uint64 sfYes = l[i].side == UP ? uint64(sf8[i]) : uint64(1e8 - sf8[i]);
            core.settleOutcome(o, sfYes, SETTLE_FEE_BPS);
            nextBlock(1);
            vault.settleLeg(id);
            assertEq(legState(id, i).payout8 / 100, pay[i], "payout6");
            assertEq(streak(id).value6, value[i], "value6");
            expiry += DAY;
            if (streak(id).status != StreakStatus.Rolling) break;
        }
        payoutBoth(id);
        assertEq(streak(id).payout6, final6, "bridged payout = expectFinal6");
    }
}
