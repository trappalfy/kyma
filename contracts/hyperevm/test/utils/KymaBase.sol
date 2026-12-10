// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {StreakStatus} from "kyma-shared/KymaShared.sol";
import {KymaVault} from "../../src/KymaVault.sol";
import {Leg, Params, LegState, Streak} from "../../src/KymaTypes.sol";
import {OutcomeRegistry} from "../../src/OutcomeRegistry.sol";
import {IInbox, IGatewayRouter} from "../../src/interfaces/IArbitrum.sol";
import {ICoreWriter, ICoreDepositWallet} from "../../src/interfaces/IHyperCore.sol";
import {CoreWriterLib} from "../../src/lib/CoreWriterLib.sol";

import {KymaStreaks} from "kyma-elysium/KymaStreaks.sol";
import {KymaArt} from "kyma-elysium/KymaArt.sol";
import {KymaMarket} from "kyma-elysium/KymaMarket.sol";

import {MockUSDC} from "../mocks/MockUSDC.sol";
import {
    MockHyperCore,
    MockSpotBalancePrecompile,
    MockBboPrecompile,
    MockCoreDepositWallet
} from "../mocks/MockHyperCore.sol";
import {MockInbox, MockGatewayRouter} from "../mocks/MockBridge.sol";

/// @notice Full Kyma stack for tests: HyperEVM contracts, HyperCore mocks at the real system addresses
/// (CoreWriter 0x3333…3333, spot balance 0x…0801, BBO 0x…080e), bridge mocks, and the Elysium contracts
/// (KymaStreaks, KymaArt, KymaMarket) deployed in the same EVM and reached through the vault's L2 alias.
abstract contract KymaBase is Test {
    address internal constant CORE_WRITER = 0x3333333333333333333333333333333333333333;
    address internal constant SPOT_PRECOMPILE = 0x0000000000000000000000000000000000000801;
    address internal constant BBO_PRECOMPILE = 0x000000000000000000000000000000000000080e;

    uint256 internal constant T0 = 1_796_860_800; // 2026-12-10 00:00 UTC
    uint64 internal constant DAY = 86_400;
    uint64 internal constant SIX = 21_600;

    // neutral underlying indices for unit tests (brief §0: no invented tickers)
    uint8 internal constant ASSET_A = 0;
    uint8 internal constant ASSET_B = 1;
    uint8 internal constant UP = 0;
    uint8 internal constant DOWN = 1;

    uint16 internal constant SETTLE_FEE_BPS = 14;

    MockUSDC internal usdc; // HyperEVM USDC
    MockUSDC internal l2usdc; // Elysium USDC
    MockHyperCore internal core;
    MockCoreDepositWallet internal cdw;
    MockInbox internal inbox;
    MockGatewayRouter internal router;

    OutcomeRegistry internal registry;
    KymaVault internal vault;
    KymaArt internal art;
    KymaStreaks internal streaks;
    KymaMarket internal market;

    address internal admin = makeAddr("admin");
    address internal treasury = makeAddr("treasury");
    address internal registrar = makeAddr("registrar");
    address internal alice = makeAddr("alice");
    address internal bob = makeAddr("bob");
    address internal carol = makeAddr("carol");
    address internal relay = makeAddr("relay");

    uint32 internal nextOutcome = 1000;

    function setUp() public virtual {
        vm.warp(T0 + SIX + 5 minutes); // 06:05 UTC on 2026-12-10, inside the registry window
        vm.roll(1_000);
        vm.fee(100_000_000); // HyperEVM base fee 0.1 gwei

        core = MockHyperCore(CORE_WRITER);
        vm.etch(CORE_WRITER, address(new MockHyperCore()).code);
        vm.etch(SPOT_PRECOMPILE, address(new MockSpotBalancePrecompile()).code);
        vm.etch(BBO_PRECOMPILE, address(new MockBboPrecompile()).code);

        usdc = new MockUSDC("USD Coin", "USDC");
        l2usdc = new MockUSDC("USD Coin (Elysium)", "USDC");
        cdw = new MockCoreDepositWallet(IERC20(address(usdc)), core);
        core.configure(address(usdc), address(cdw));
        usdc.mint(address(cdw), 10_000_000e6); // USDC of every other HyperCore user (winnings come from here)
        inbox = new MockInbox();
        router = new MockGatewayRouter(inbox, l2usdc);

        registry = new OutcomeRegistry(admin, registrar, 60 minutes);
        uint8[] memory unders = new uint8[](2);
        unders[0] = ASSET_A;
        unders[1] = ASSET_B;
        vault = new KymaVault(
            admin,
            IERC20(address(usdc)),
            ICoreDepositWallet(address(cdw)),
            ICoreWriter(CORE_WRITER),
            IInbox(address(inbox)),
            IGatewayRouter(address(router)),
            registry,
            treasury,
            defaultParams(),
            unders,
            1_000_000,
            300_000,
            0.1 gwei
        );

        art = new KymaArt();
        streaks = new KymaStreaks(address(vault), IERC20(address(l2usdc)), art, admin);
        market = new KymaMarket(streaks, IERC20(address(l2usdc)), treasury, 50, admin);

        vm.prank(admin);
        vault.initialize(address(streaks));
        vm.deal(address(vault), 100 ether); // gas tank (HYPE)

        usdc.mint(admin, 1_000e6);
        vm.startPrank(admin);
        usdc.approve(address(vault), type(uint256).max);
        vault.fundActivation(20e6);
        vm.stopPrank();

        address[4] memory users = [alice, bob, carol, relay];
        for (uint256 i = 0; i < users.length; i++) {
            usdc.mint(users[i], 10_000e6);
            vm.prank(users[i]);
            usdc.approve(address(vault), type(uint256).max);
        }
    }

    // ---------------------------------------------------------------- params

    function defaultParams() internal pure returns (Params memory p) {
        p.openFeeBps = 100;
        p.slipBps = 150;
        p.minFillBps = 5_000;
        p.rollSlices = 6;
        p.rollWindowSec = 60 minutes;
        p.minTimeToExpirySec = 30 minutes;
        p.confirmDelaySec = 5;
        p.maxActiveStreaks = 200;
        p.minLegPx8 = 10_000_000;
        p.maxLegPx8 = 85_000_000;
        p.lot8 = 100_000_000;
        p.minStake6 = 20e6;
        p.maxStake6 = 50e6;
        p.tvlCap6 = 1_000e6;
        p.maxLegValue6 = 25_000e6;
        p.minSliceValue6 = 12e6;
        p.gasTankMin = 2 ether;
    }

    function setParams(Params memory p) internal {
        vm.prank(admin);
        vault.setParams(p);
    }

    // ---------------------------------------------------------------- legs and markets

    function legs2(uint8 u0, uint8 s0, uint8 u1, uint8 s1) internal pure returns (Leg[] memory l) {
        l = new Leg[](2);
        l[0] = Leg(u0, s0);
        l[1] = Leg(u1, s1);
    }

    function legsN(uint256 n) internal pure returns (Leg[] memory l) {
        l = new Leg[](n);
        for (uint256 i = 0; i < n; i++) {
            l[i] = Leg(uint8(i % 2), uint8((i / 2) % 2));
        }
    }

    function asset(uint32 outcome, uint8 side) internal pure returns (uint32) {
        return CoreWriterLib.outcomeAsset(outcome, side);
    }

    /// @dev 06:00 UTC that starts the market expiring at `expiry`.
    function creation(uint64 expiry) internal pure returns (uint64) {
        return expiry - DAY;
    }

    /// @dev First 06:00 UTC strictly after `t` (StreakLogic.nextSettleTime).
    function nextRoll(uint256 t) internal pure returns (uint256) {
        return ((t - SIX) / DAY + 1) * DAY + SIX;
    }

    /// @dev Expiry of the daily market trading now.
    function currentExpiry() internal view returns (uint64) {
        return uint64(((block.timestamp - SIX) / DAY + 1) * DAY + SIX);
    }

    /// @dev Register a fresh market for `underlying` expiring at `expiry`; warps into the window if needed.
    function registerMarket(uint8 underlying, uint64 expiry) internal returns (uint32 outcome) {
        outcome = nextOutcome++;
        uint64 start = creation(expiry);
        if (block.timestamp < start) vm.warp(start + 1);
        require(block.timestamp < start + 60 minutes, "registry window passed");
        vm.prank(registrar);
        registry.register(uint32(expiry / DAY), underlying, outcome, expiry);
    }

    function setBook(uint32 outcome, uint8 side, uint64 ask8) internal {
        core.setBbo(asset(outcome, side), ask8 > 1_000_000 ? ask8 - 1_000_000 : 0, ask8);
    }

    // ---------------------------------------------------------------- flow helpers

    function nextBlock(uint256 dt) internal {
        vm.roll(block.number + 1);
        vm.warp(block.timestamp + dt);
        core.process();
    }

    function openAs(address user, Leg[] memory l, uint16 bankBps, uint256 stake6) internal returns (uint256 id) {
        vm.prank(user);
        id = vault.open(l, bankBps, stake6, user);
    }

    function streak(uint256 id) internal view returns (Streak memory) {
        return vault.getStreak(id);
    }

    function legState(uint256 id, uint8 leg) internal view returns (LegState memory) {
        return vault.getLegs(id)[leg];
    }

    /// @dev Send every slice of the current leg (spaced for legs 2+), then confirm in a later block.
    function enterAndConfirm(uint256 id) internal {
        enterAll(id);
        nextBlock(10);
        vault.confirmLeg(id);
    }

    function enterAll(uint256 id) internal {
        Streak memory s = streak(id);
        Params memory p = vault.params();
        vault.enterLeg(id, 0);
        s = streak(id);
        bool spaced = s.currentLeg > 0 || s.entryStart >= nextRoll(s.openTime);
        for (uint8 k = 1; k < s.legSlices; k++) {
            if (spaced) {
                uint256 notBefore = s.entryStart + (uint256(k) * p.rollWindowSec) / s.legSlices;
                if (block.timestamp < notBefore) {
                    vm.warp(notBefore);
                }
            }
            nextBlock(0);
            vault.enterLeg(id, k);
        }
    }

    /// @dev Warp to the leg's expiry, settle its outcome on the mock and book it on the vault.
    function settleCurrent(uint256 id, uint64 sfYes8) internal {
        Streak memory s = streak(id);
        LegState memory L = legState(id, s.currentLeg);
        if (block.timestamp < L.expiry) vm.warp(L.expiry);
        core.settleOutcome(L.outcome, sfYes8, SETTLE_FEE_BPS);
        nextBlock(1);
        vault.settleLeg(id);
    }

    function deliverAll() internal {
        router.deliverAll();
        inbox.deliverAll();
    }

    function payoutBoth(uint256 id) internal {
        uint256[] memory ids = new uint256[](1);
        ids[0] = id;
        vault.payout(ids);
        nextBlock(2);
        vault.payout(ids);
    }

    function pushOne(uint256 id) internal {
        uint256[] memory ids = new uint256[](1);
        ids[0] = id;
        vault.pushUpdates(ids);
    }

    function coreUsdc8(address account) internal view returns (uint64) {
        return core.balanceOf8(account, 0);
    }
}
