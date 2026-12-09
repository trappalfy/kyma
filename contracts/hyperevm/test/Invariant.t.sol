// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {console2} from "forge-std/console2.sol";
import {StreakStatus} from "kyma-shared/KymaShared.sol";
import {KymaVault} from "../src/KymaVault.sol";
import {Leg, Params, LegState, Streak} from "../src/KymaTypes.sol";
import {OutcomeRegistry} from "../src/OutcomeRegistry.sol";
import {StreakAccount} from "../src/StreakAccount.sol";
import {CoreWriterLib} from "../src/lib/CoreWriterLib.sol";
import {KymaStreaks} from "kyma-elysium/KymaStreaks.sol";
import {MockUSDC} from "./mocks/MockUSDC.sol";
import {MockHyperCore} from "./mocks/MockHyperCore.sol";
import {MockInbox, MockGatewayRouter} from "./mocks/MockBridge.sol";
import {KymaBase} from "./utils/KymaBase.sol";

/// @notice Drives users, the keeper, the admin and the bridge in random order.
contract KymaHandler is Test {
    uint64 internal constant DAY = 86_400;
    uint64 internal constant SIX = 21_600;

    KymaVault public vault;
    MockHyperCore public core;
    MockInbox public inbox;
    MockGatewayRouter public router;
    KymaStreaks public streaks;
    MockUSDC public usdc;
    MockUSDC public l2usdc;
    OutcomeRegistry public registry;
    address public admin;
    address public registrar;
    address public cdw;

    address[] public actors;
    address public relay;
    uint256[] public ids;

    // ghosts
    uint256 public ghostFunded6;
    uint256 public ghostDelivered6; // canonical deposits that reached KymaStreaks
    bool public nonHolderRedeemed;
    bool public replayChangedState;
    address[] public treasuries;
    mapping(address => bool) public isTreasury;
    mapping(address => bool) public paidHolder;
    mapping(uint256 => bool) public redeemedId;

    // coverage counters
    uint256 public nPaid;
    uint256 public nRedeemed;
    uint256 public nReplays;
    uint256 public nSettled;

    mapping(uint64 => mapping(uint8 => uint32)) public outcomeOf; // expiry => underlying => outcome
    uint64[] internal _expiries;
    mapping(uint64 => bool) internal _settledExpiry;
    uint32 internal _nextOutcome = 50_000;
    uint256 internal _entropy;

    constructor(
        KymaVault vault_,
        MockHyperCore core_,
        MockInbox inbox_,
        MockGatewayRouter router_,
        KymaStreaks streaks_,
        MockUSDC usdc_,
        MockUSDC l2usdc_,
        OutcomeRegistry registry_,
        address admin_,
        address registrar_,
        address treasury_,
        address cdw_,
        address[] memory actors_,
        address relay_
    ) {
        vault = vault_;
        core = core_;
        inbox = inbox_;
        router = router_;
        streaks = streaks_;
        usdc = usdc_;
        l2usdc = l2usdc_;
        registry = registry_;
        admin = admin_;
        registrar = registrar_;
        cdw = cdw_;
        actors = actors_;
        relay = relay_;
        treasuries.push(treasury_);
        isTreasury[treasury_] = true;
        _maintainMarkets();
    }

    // ---------------------------------------------------------------- views for invariants

    function idCount() external view returns (uint256) {
        return ids.length;
    }

    function treasuryCount() external view returns (uint256) {
        return treasuries.length;
    }

    // ---------------------------------------------------------------- user actions

    function open(uint256 actorSeed, uint256 nSeed, uint256 bankSeed, uint256 stakeSeed, bool viaRelay) external {
        if (ids.length >= 12) return;
        address owner = actors[actorSeed % actors.length];
        uint256 n = 2 + (nSeed % 4);
        Leg[] memory legs = new Leg[](n);
        for (uint256 i = 0; i < n; i++) {
            legs[i] = Leg(uint8((nSeed >> (i + 2)) % 2), uint8((nSeed >> (i + 8)) % 2));
        }
        uint16 bank = [uint16(0), 2_500, 5_000][bankSeed % 3];
        uint256 stake6 = bound(stakeSeed, 20e6, 50e6);
        if (viaRelay) {
            vm.prank(relay);
            try vault.openFor(owner, legs, bank, stake6) returns (uint256 id) {
                ids.push(id);
            } catch {}
        } else {
            vm.prank(owner);
            try vault.open(legs, bank, stake6, owner) returns (uint256 id) {
                ids.push(id);
            } catch {}
        }
    }

    function redeem(uint256 idSeed, uint256 actorSeed) external {
        if (ids.length == 0) return;
        uint256 id = ids[idSeed % ids.length];
        address who = actors[actorSeed % actors.length];
        address holder;
        try streaks.ownerOf(id) returns (address o) {
            holder = o;
        } catch {}
        vm.prank(who);
        try streaks.redeem(id) {
            nRedeemed++;
            if (who != holder) nonHolderRedeemed = true;
            paidHolder[who] = true;
            redeemedId[id] = true;
        } catch {}
    }

    function transferToken(uint256 idSeed, uint256 toSeed) external {
        if (ids.length == 0) return;
        uint256 id = ids[idSeed % ids.length];
        try streaks.ownerOf(id) returns (address o) {
            address to = actors[toSeed % actors.length];
            vm.prank(o);
            streaks.transferFrom(o, to, id);
        } catch {}
    }

    // ---------------------------------------------------------------- keeper actions (permissionless)

    function enter(uint256 idSeed, uint256 sliceSeed) external {
        if (ids.length == 0) return;
        uint256 id = ids[idSeed % ids.length];
        try vault.enterLeg(id, uint8(sliceSeed % 6)) {} catch {}
    }

    function confirm(uint256 idSeed) external {
        if (ids.length == 0) return;
        try vault.confirmLeg(ids[idSeed % ids.length]) {} catch {}
    }

    function settle(uint256 idSeed) external {
        if (ids.length == 0) return;
        try vault.settleLeg(ids[idSeed % ids.length]) {} catch {}
    }

    function close(uint256 idSeed) external {
        if (ids.length == 0) return;
        try vault.markOutOfBounds(ids[idSeed % ids.length]) {} catch {}
    }

    function payout(uint256 idSeed) external {
        if (ids.length == 0) return;
        uint256[] memory batch = new uint256[](2);
        batch[0] = ids[idSeed % ids.length];
        batch[1] = ids[(idSeed >> 8) % ids.length];
        try vault.payout(batch) {} catch {}
    }

    /// @notice A full keeper pass over every streak (what apps/keeper does), then deliver all messages.
    function keeperRound(uint256 seed) external {
        for (uint256 i = 0; i < ids.length; i++) {
            uint256 id = ids[i];
            for (uint8 k = 0; k < 6; k++) {
                try vault.enterLeg(id, k) {} catch {}
            }
            try vault.confirmLeg(id) {} catch {}
            try vault.settleLeg(id) {
                nSettled++;
            } catch {}
            try vault.markOutOfBounds(id) {} catch {}
            uint256[] memory one = new uint256[](1);
            one[0] = id;
            StreakStatus before = vault.getStreak(id).status;
            try vault.payout(one) {} catch {}
            if (before != StreakStatus.Paid && vault.getStreak(id).status == StreakStatus.Paid) nPaid++;
        }
        if (ids.length > 0) {
            uint256[] memory all = new uint256[](ids.length);
            for (uint256 i = 0; i < ids.length; i++) {
                all[i] = ids[i];
            }
            try vault.pushUpdates(all) {} catch {}
        }
        if (seed % 2 == 0) {
            for (uint256 d = 0; d < router.depositCount(); d++) {
                MockGatewayRouter.Deposit memory dep = router.depositAt(d);
                if (dep.delivered) continue;
                router.deliverDeposit(d);
                if (dep.to == address(streaks)) ghostDelivered6 += dep.amount;
            }
            inbox.deliverAll();
        }
    }

    function push(uint256 idSeed) external {
        if (ids.length == 0) return;
        uint256[] memory batch = new uint256[](3);
        for (uint256 i = 0; i < 3; i++) {
            batch[i] = ids[(idSeed >> (8 * i)) % ids.length];
        }
        try vault.pushUpdates(batch) {} catch {}
    }

    // ---------------------------------------------------------------- bridge (any order)

    function deliverTicket(uint256 seed) external {
        uint256 n = inbox.ticketCount();
        if (n == 0) return;
        uint256 t = seed % n;
        if (inbox.ticket(t).state == 1) return;
        inbox.deliver(t);
    }

    function deliverDeposit(uint256 seed) external {
        uint256 n = router.depositCount();
        if (n == 0) return;
        uint256 d = seed % n;
        MockGatewayRouter.Deposit memory dep = router.depositAt(d);
        if (dep.delivered) return;
        router.deliverDeposit(d);
        if (dep.to == address(streaks)) ghostDelivered6 += dep.amount;
    }

    /// @notice Re-execute an already executed ticket (duplicate message): accounting must not change.
    function replay(uint256 seed) external {
        uint256 n = inbox.ticketCount();
        if (n == 0) return;
        uint256 t = seed % n;
        if (inbox.ticket(t).state != 1) return;
        bytes32 before = _l2Snapshot();
        nReplays++;
        inbox.replay(t);
        if (_l2Snapshot() != before) replayChangedState = true;
    }

    function _l2Snapshot() internal view returns (bytes32 h) {
        h = keccak256(abi.encode(streaks.totalRedeemed6(), streaks.totalSettled6(), l2usdc.balanceOf(address(streaks))));
        for (uint256 i = 0; i < ids.length; i++) {
            uint256 id = ids[i];
            h = keccak256(
                abi.encode(
                    h,
                    streaks.updateNonce(id),
                    uint8(streaks.statusOf(id)),
                    streaks.payoutOf(id),
                    streaks.mirrorOf(id).value6,
                    streaks.infoOf(id).minted
                )
            );
        }
    }

    // ---------------------------------------------------------------- admin chaos

    function adminChaos(uint256 op, uint256 amountSeed) external {
        uint256 k = op % 9;
        vm.startPrank(admin);
        if (k == 0) {
            uint256 fees = vault.feesAccrued6();
            try vault.withdrawFees(vault.treasury(), bound(amountSeed, 0, fees)) {} catch {}
        } else if (k == 1) {
            try vault.withdrawFees(vault.treasury(), vault.feesAccrued6() + 1 + (amountSeed % 1e9)) {} catch {}
        } else if (k == 2) {
            try vault.withdrawFees(admin, amountSeed % 1e6) {} catch {}
        } else if (k == 3) {
            address t = address(uint160(uint256(keccak256(abi.encode("treasury", amountSeed % 4)))));
            vault.setTreasury(t);
            if (!isTreasury[t]) {
                isTreasury[t] = true;
                treasuries.push(t);
            }
        } else if (k == 4) {
            vault.pauseAll(amountSeed % 2 == 0);
        } else if (k == 5) {
            vault.pauseOpens(amountSeed % 2 == 0);
        } else if (k == 6) {
            Params memory p = vault.params();
            p.slipBps = uint16(amountSeed % 501);
            p.minFillBps = uint16((amountSeed >> 16) % 10_001);
            p.rollSlices = uint8(1 + ((amountSeed >> 32) % 24));
            try vault.setParams(p) {} catch {}
        } else if (k == 7) {
            // try to pull money out of a streak account directly: must fail
            if (ids.length > 0) {
                address account = vault.getStreak(ids[amountSeed % ids.length]).account;
                try StreakAccount(account).sweepToVault() {} catch {}
                try StreakAccount(account).withdrawToEvm(100) {} catch {}
            }
        } else {
            try vault.setRetryableGas(uint64(1 + amountSeed % 30_000_000), 0, uint128(1 + amountSeed % 1 gwei)) {}
                catch {}
        }
        vm.stopPrank();
    }

    function fund(uint256 amountSeed) external {
        uint256 a = bound(amountSeed, 0, 5e6);
        usdc.mint(address(this), a);
        usdc.approve(address(vault), a);
        vault.fundActivation(a);
        ghostFunded6 += a;
    }

    // ---------------------------------------------------------------- time and markets

    function advance(uint256 dtSeed) external {
        uint256 nowTs = block.timestamp;
        uint256 target = nowTs + bound(dtSeed, 30, 8 hours);
        uint256 nextSix = ((nowTs - SIX) / DAY + 1) * DAY + SIX;
        if (target >= nextSix) target = nextSix + (dtSeed % 50 minutes);
        vm.warp(target);
        vm.roll(block.number + 1 + (dtSeed % 3));
        core.process();
        _maintainMarkets();
    }

    function _maintainMarkets() internal {
        uint64 t = uint64(block.timestamp);
        // settle every expired market once
        for (uint256 i = 0; i < _expiries.length; i++) {
            uint64 e = _expiries[i];
            if (e > t || _settledExpiry[e]) continue;
            _settledExpiry[e] = true;
            for (uint8 u = 0; u < 2; u++) {
                uint256 r = _rand() % 10;
                uint64 sf = r < 6 ? 1e8 : r < 9 ? 0 : 50_000_000;
                core.settleOutcome(outcomeOf[e][u], sf, 14);
            }
        }
        core.process();
        // register today's markets inside the window
        uint64 expiry = uint64(((t - SIX) / DAY + 1) * DAY + SIX);
        if (t >= expiry - DAY && t < expiry - DAY + 60 minutes && outcomeOf[expiry][0] == 0) {
            _expiries.push(expiry);
            for (uint8 u = 0; u < 2; u++) {
                uint32 o = _nextOutcome++;
                outcomeOf[expiry][u] = o;
                vm.prank(registrar);
                registry.register(uint32(expiry / DAY), u, o, expiry);
                for (uint8 side = 0; side < 2; side++) {
                    uint32 a = CoreWriterLib.outcomeAsset(o, side);
                    uint64 ask = uint64(20_000_000 + (_rand() % 70_000_000)); // sometimes above MAX_LEG_PRICE
                    core.setBbo(a, ask - 1_000_000, ask);
                    uint16 fillBps = _rand() % 4 == 0 ? 3_000 : 10_000;
                    core.setFill(a, ask, fillBps, false);
                }
            }
        }
    }

    function _rand() internal returns (uint256) {
        _entropy = uint256(keccak256(abi.encode(_entropy, block.timestamp, block.number)));
        return _entropy;
    }
}

/// forge-config: default.invariant.depth = 150
/// forge-config: default.invariant.runs = 40
contract KymaInvariantTest is KymaBase {
    KymaHandler internal handler;

    function setUp() public override {
        super.setUp();
        address[] memory actors = new address[](3);
        (actors[0], actors[1], actors[2]) = (alice, bob, carol);
        handler = new KymaHandler(
            vault, core, inbox, router, streaks, usdc, l2usdc, registry, admin, registrar, treasury, address(cdw), actors, relay
        );
        targetContract(address(handler));
    }

    function afterInvariant() external view {
        console2.log("streaks", handler.idCount(), "legs settled", handler.nSettled());
        console2.log("paid", handler.nPaid(), "redeemed", handler.nRedeemed());
        console2.log("replays", handler.nReplays(), "bridged6", vault.cumBridged6());
    }

    function _isAccount(address a) internal view returns (bool) {
        uint256 n = handler.idCount();
        for (uint256 i = 0; i < n; i++) {
            if (vault.getStreak(handler.ids(i)).account == a) return true;
        }
        return false;
    }

    /// USDC leaves the vault only to streak accounts, the canonical gateway or a treasury; it leaves a streak
    /// account only to HyperCore (CoreDepositWallet) or back to the vault. On Elysium it leaves KymaStreaks only
    /// to holders who redeemed.
    function invariant_usdcOnlyAllowedRoutes() public view {
        uint256 n = usdc.pairCount();
        for (uint256 i = 0; i < n; i++) {
            (address from, address to, uint256 amount) = usdc.pairAt(i);
            if (amount == 0) continue;
            if (from == address(vault)) {
                assertTrue(_isAccount(to) || to == address(router) || handler.isTreasury(to), "vault route");
            } else if (_isAccount(from)) {
                assertTrue(to == address(cdw) || to == address(vault), "account route");
            }
        }
        uint256 m = l2usdc.pairCount();
        for (uint256 i = 0; i < m; i++) {
            (address from, address to, uint256 amount) = l2usdc.pairAt(i);
            if (from == address(streaks) && amount > 0) assertTrue(handler.paidHolder(to), "L2 payout route");
        }
    }

    /// The admin can only ever take accrued open fees (plus voluntary activation top-ups, minus activations).
    function invariant_adminCannotMoveStreakMoney() public view {
        uint256 fees6;
        uint256 n = handler.idCount();
        for (uint256 i = 0; i < n; i++) {
            fees6 += vault.getStreak(handler.ids(i)).fee6;
        }
        uint256 created = _createdAccounts();
        uint256 budget6 = fees6 + 20e6 + handler.ghostFunded6() - created * vault.ACTIVATION_FEE6();
        uint256 toTreasury6;
        for (uint256 i = 0; i < handler.treasuryCount(); i++) {
            toTreasury6 += usdc.flow(address(vault), handler.treasuries(i));
        }
        assertEq(vault.feesAccrued6() + toTreasury6, budget6, "fee ledger");
        assertEq(usdc.balanceOf(address(vault)), vault.feesAccrued6(), "vault holds only fees between txs");
    }

    function _createdAccounts() internal view returns (uint256 c) {
        // every distinct account used by a streak was created once
        uint256 n = handler.idCount();
        for (uint256 i = 0; i < n; i++) {
            address a = vault.getStreak(handler.ids(i)).account;
            bool seen;
            for (uint256 j = 0; j < i; j++) {
                if (vault.getStreak(handler.ids(j)).account == a) seen = true;
            }
            if (!seen) c++;
        }
    }

    /// Only the token holder can redeem, and every redeemed payout went to a holder.
    function invariant_onlyHoldersRedeem() public view {
        assertFalse(handler.nonHolderRedeemed(), "non-holder redeemed");
    }

    /// Replayed retryables never change Elysium accounting; USDC on KymaStreaks matches deposits and redemptions.
    function invariant_replayHarmlessAndL2Accounting() public view {
        assertFalse(handler.replayChangedState(), "replay changed state");
        assertEq(
            l2usdc.balanceOf(address(streaks)) + streaks.totalRedeemed6(), handler.ghostDelivered6(), "L2 USDC ledger"
        );
        assertLe(streaks.totalSettled6(), vault.cumBridged6(), "settled <= bridged");
    }

    /// TVL and active counters track streaks that are not Paid yet.
    function invariant_tvlCounters() public view {
        uint256 tvl;
        uint256 active;
        uint256 n = handler.idCount();
        for (uint256 i = 0; i < n; i++) {
            Streak memory s = vault.getStreak(handler.ids(i));
            if (s.status != StreakStatus.Paid) {
                tvl += s.stake6;
                active++;
            }
        }
        assertEq(vault.tvl6(), tvl);
        assertEq(vault.activeStreaks(), active);
    }
}

contract KymaHandlerSmokeTest is KymaBase {
    function test_handlerReachesPaidAndRedeemed() public {
        address[] memory actors = new address[](3);
        (actors[0], actors[1], actors[2]) = (alice, bob, carol);
        KymaHandler h = new KymaHandler(
            vault, core, inbox, router, streaks, usdc, l2usdc, registry, admin, registrar, treasury, address(cdw), actors, relay
        );
        h.open(0, 0, 0, 20e6, false);
        h.open(1, 5, 1, 30e6, true);
        assertEq(h.idCount(), 2, "opens");
        for (uint256 i = 0; i < 40; i++) {
            h.advance(uint256(keccak256(abi.encode(i))));
            h.keeperRound(i * 2);
        }
        emit log_named_uint("settled", h.nSettled());
        emit log_named_uint("paid", h.nPaid());
        for (uint256 i = 0; i < 2; i++) {
            h.redeem(i, 0);
            h.redeem(i, 1);
            h.redeem(i, 2);
        }
        h.replay(0);
        h.replay(1);
        emit log_named_uint("redeemed", h.nRedeemed());
        assertGt(h.nPaid(), 0, "paid");
        assertGt(h.nRedeemed(), 0, "redeemed");
        assertFalse(h.nonHolderRedeemed());
        assertFalse(h.replayChangedState());
    }
}
