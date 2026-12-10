// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {SafeCast} from "@openzeppelin/contracts/utils/math/SafeCast.sol";
import {StreakStatus, RESULT_HIT, RESULT_MISS, RESULT_PARTIAL} from "kyma-shared/KymaShared.sol";
import {Streak, LegState, Params, LegPacking, IKymaVault} from "../KymaTypes.sol";
import {CoreWriterLib} from "./CoreWriterLib.sol";
import {HyperCoreRead} from "./HyperCoreRead.sol";
import {StreakMath} from "./StreakMath.sol";
import {StreakAccount} from "../StreakAccount.sol";
import {OutcomeRegistry} from "../OutcomeRegistry.sol";

/// @title StreakLogic
/// @notice Leg state machine of KymaVault (enter, confirm, settle, close). External library: runs by
/// DELEGATECALL in the vault's context (its storage, its address towards the StreakAccount clones), linked at
/// deploy time and immutable afterwards. Split out of KymaVault only to stay under the 24 KB code size limit.
library StreakLogic {
    using SafeCast for uint256;

    uint256 internal constant BPS = 10_000;
    uint64 internal constant DAY = 86_400;
    uint64 internal constant SETTLE_OFFSET = 21_600; // 06:00 UTC
    uint256 internal constant CORE_TO_EVM = 100; // 1e8 -> 1e6
    uint256 internal constant HIT_THRESHOLD_BPS = 9_000; // payout >= 0.9 * shares => hit

    // ---------------------------------------------------------------- enter

    function enterLeg(
        Streak storage s,
        LegState[5] storage legs,
        Params storage p,
        OutcomeRegistry registry,
        uint256 streakId,
        uint8 slice
    ) external {
        if (s.status != StreakStatus.Pending && s.status != StreakStatus.Rolling) revert IKymaVault.BadStatus(s.status);
        uint8 leg = s.currentLeg;
        LegState storage L = legs[leg];
        (uint8 underlying, uint8 side) = LegPacking.legOf(s.legsPacked, leg);

        if (s.slicesSent == 0) {
            _startLeg(s, legs, p, registry, streakId, leg, underlying, side);
        } else if (block.timestamp >= s.entryEnd) {
            revert IKymaVault.EntryWindowOver(s.entryEnd);
        }

        uint8 nSlices = s.legSlices;
        if (slice >= nSlices) revert IKymaVault.BadSlice(slice, nSlices);
        if (s.slicesSent & (uint32(1) << slice) != 0) revert IKymaVault.SliceAlreadySent(slice);
        // slices are spaced over a roll window: every leg after the first, and leg 1 when it waited for the roll
        if (leg > 0 || s.entryStart >= nextSettleTime(s.openTime)) {
            uint64 notBefore = s.entryStart + uint64((uint256(slice) * p.rollWindowSec) / nSlices);
            if (block.timestamp < notBefore) revert IKymaVault.SliceTooEarly(notBefore);
        }

        uint32 asset = CoreWriterLib.outcomeAsset(L.outcome, side);
        (, uint64 ask8) = HyperCoreRead.bbo(asset);
        if (ask8 == 0 || ask8 < p.minLegPx8 || ask8 > p.maxLegPx8) revert IKymaVault.PriceOutOfBounds(ask8);
        uint64 limitPx8 = StreakMath.limitPx8(ask8, p.slipBps, p.maxLegPx8).toUint64();
        uint256 part6 = StreakMath.slicePart(s.capital6, nSlices, slice);
        uint64 sz8 = StreakMath.floorTo((part6 * StreakMath.PX_SZ_TO_6) / limitPx8, p.lot8).toUint64();
        uint128 cloid = uint128(uint256(keccak256(abi.encode(streakId, leg, slice))));

        s.slicesSent |= uint32(1) << slice;
        s.lastSliceTime = uint64(block.timestamp);
        s.lastSliceBlock = uint64(block.number);
        if (sz8 > 0) StreakAccount(s.account).buy(asset, limitPx8, sz8, cloid);
        emit IKymaVault.SliceEntered(streakId, leg, slice, asset, ask8, limitPx8, sz8, cloid);
    }

    function _startLeg(
        Streak storage s,
        LegState[5] storage legs,
        Params storage p,
        OutcomeRegistry registry,
        uint256 streakId,
        uint8 leg,
        uint8 underlying,
        uint8 side
    ) private {
        uint64 nowTs = uint64(block.timestamp);
        uint32 window = p.rollWindowSec;
        uint64 windowStart;
        if (leg == 0) {
            uint64 roll = uint64(nextSettleTime(s.openTime));
            if (nowTs >= roll) {
                // Leg 1 could not start right after open (evening: price out of bounds or too close to expiry):
                // it waits for the next roll window and takes that day's market, like every other leg.
                windowStart = roll;
                if (nowTs >= roll + window) revert IKymaVault.OutsideRollWindow(roll, roll + window);
            } else {
                // Right after open: only within one window from the open, so a later price swing cannot pull a
                // streak that was waiting for the roll back into today's nearly decided market.
                uint64 openEnd = s.openTime + window;
                if (nowTs >= openEnd) revert IKymaVault.OutsideRollWindow(s.openTime, openEnd);
                windowStart = nowTs;
            }
        } else {
            windowStart = legs[leg - 1].expiry;
            uint64 windowEnd = windowStart + window;
            if (nowTs < windowStart || nowTs >= windowEnd) revert IKymaVault.OutsideRollWindow(windowStart, windowEnd);
        }
        uint32 day = targetDay(nowTs);
        (uint32 outcome, uint64 expiry) = registry.marketOf(day, underlying);
        if (expiry == 0) revert IKymaVault.MarketNotRegistered(day, underlying);
        uint32 minTte = p.minTimeToExpirySec;
        if (expiry < nowTs + minTte) revert IKymaVault.TooCloseToExpiry(expiry);

        uint256 need8 = (uint256(s.capital6) + s.banked6) * CORE_TO_EVM;
        uint64 core8 = HyperCoreRead.spotAvailable(s.account, CoreWriterLib.USDC_CORE_TOKEN);
        if (core8 < need8) revert IKymaVault.CoreBalanceNotReady(core8, need8);

        uint64 entryEnd = windowStart + window;
        if (expiry - minTte < entryEnd) entryEnd = expiry - minTte;

        uint256 nSlices = p.rollSlices;
        uint256 minSlice6 = p.minSliceValue6;
        if (minSlice6 > 0) {
            uint256 bySize = s.capital6 / minSlice6;
            if (bySize < nSlices) nSlices = bySize == 0 ? 1 : bySize;
        }

        LegState storage L = legs[leg];
        L.outcome = outcome;
        L.expiry = expiry;
        s.entryStart = windowStart;
        s.entryEnd = entryEnd;
        s.legSlices = uint8(nSlices);
        s.coreUsdcAtLegStart8 = core8;
        emit IKymaVault.LegStarted(
            streakId,
            leg,
            outcome,
            expiry,
            CoreWriterLib.outcomeAsset(outcome, side),
            core8,
            s.capital6,
            uint8(nSlices),
            entryEnd
        );
        _setStatus(s, streakId, StreakStatus.Rolling);
    }

    // ---------------------------------------------------------------- confirm

    function confirmLeg(Streak storage s, LegState[5] storage legs, Params storage p, uint256 streakId) external {
        if (s.status != StreakStatus.Rolling || s.slicesSent == 0) revert IKymaVault.NothingToConfirm();
        if (block.number <= s.lastSliceBlock) revert IKymaVault.SameBlock();
        uint8 leg = s.currentLeg;
        LegState storage L = legs[leg];
        if (block.timestamp >= L.expiry) revert IKymaVault.LegExpired(L.expiry);

        uint32 asset = CoreWriterLib.outcomeAsset(L.outcome, LegPacking.sideOf(s.legsPacked, leg));
        uint64 shares8 = HyperCoreRead.spotBalance(s.account, asset).total;
        uint64 usdcNow8 = HyperCoreRead.spotBalance(s.account, CoreWriterLib.USDC_CORE_TOKEN).total;
        uint64 start8 = s.coreUsdcAtLegStart8;
        uint64 cost8 = start8 > usdcNow8 ? start8 - usdcNow8 : 0;
        uint64 px8 = shares8 > 0 ? uint64((uint256(cost8) * StreakMath.ONE8) / shares8) : 0;
        L.shares8 = shares8;
        L.cost8 = cost8;
        L.px8 = px8;

        bool allSent = s.slicesSent == (uint32(1) << s.legSlices) - 1;
        bool finalized = (allSent || block.timestamp >= s.entryEnd)
            && block.timestamp >= uint256(s.lastSliceTime) + p.confirmDelaySec;

        if (!finalized) {
            s.updateNonce += 1;
            emit IKymaVault.LegConfirmed(streakId, leg, shares8, cost8, px8, 0, false);
            return;
        }

        uint256 cost6 = StreakMath.ceilDiv(cost8, CORE_TO_EVM);
        uint256 capital6 = s.capital6;
        uint256 rest6 = capital6 > cost6 ? capital6 - cost6 : 0;
        s.rest6 = uint128(rest6);
        s.usdcAfterEntry8 = usdcNow8;
        emit IKymaVault.LegConfirmed(streakId, leg, shares8, cost8, px8, rest6, true);

        if (shares8 == 0) {
            _finish(s, streakId, StreakStatus.Closed, capital6 + s.banked6);
        } else if (uint256(cost8) * BPS < uint256(p.minFillBps) * capital6 * CORE_TO_EVM) {
            _setStatus(s, streakId, StreakStatus.Closing);
        } else {
            _setStatus(s, streakId, StreakStatus.Live);
        }
    }

    // ---------------------------------------------------------------- settle

    function settleLeg(Streak storage s, LegState[5] storage legs, Params storage p, uint256 streakId) external {
        StreakStatus st = s.status;
        bool unconfirmed = st == StreakStatus.Rolling && s.slicesSent != 0;
        if (st != StreakStatus.Live && st != StreakStatus.Closing && !unconfirmed) revert IKymaVault.NothingToSettle();
        uint8 leg = s.currentLeg;
        LegState storage L = legs[leg];
        if (block.timestamp < L.expiry) revert IKymaVault.NotExpired(L.expiry);

        uint32 asset = CoreWriterLib.outcomeAsset(L.outcome, LegPacking.sideOf(s.legsPacked, leg));
        uint64 tokenLeft8 = HyperCoreRead.spotBalance(s.account, asset).total;
        if (tokenLeft8 != 0) revert IKymaVault.NotSettledYet(tokenLeft8);
        uint64 usdcNow8 = HyperCoreRead.spotBalance(s.account, CoreWriterLib.USDC_CORE_TOKEN).total;

        if (unconfirmed) {
            // The fill was never confirmed before expiry, so the split of the account balance is unknown:
            // the streak closes with everything on its account.
            _finish(s, streakId, StreakStatus.Closed, usdcNow8 / CORE_TO_EVM);
            return;
        }

        uint64 payout8 = usdcNow8 > s.usdcAfterEntry8 ? usdcNow8 - s.usdcAfterEntry8 : 0;
        uint8 result;
        if (payout8 == 0) result = RESULT_MISS;
        else if (uint256(payout8) * BPS >= uint256(L.shares8) * HIT_THRESHOLD_BPS) result = RESULT_HIT;
        else result = RESULT_PARTIAL;
        L.payout8 = payout8;
        L.result = result;

        uint256 rest6 = s.rest6;
        uint256 total6 = payout8 / CORE_TO_EVM + rest6;
        uint256 banked6 = s.banked6;
        if (result == RESULT_MISS) {
            emit IKymaVault.LegSettled(streakId, leg, result, payout8, total6, 0);
            _finish(s, streakId, StreakStatus.Busted, banked6 + rest6);
            return;
        }
        if (st == StreakStatus.Closing || (result == RESULT_PARTIAL && leg + 1 < s.nLegs && total6 < p.minStake6)) {
            emit IKymaVault.LegSettled(streakId, leg, result, payout8, total6, 0);
            _finish(s, streakId, StreakStatus.Closed, total6 + banked6);
            return;
        }
        if (leg + 1 == s.nLegs) {
            emit IKymaVault.LegSettled(streakId, leg, result, payout8, total6, 0);
            _finish(s, streakId, StreakStatus.Won, total6 + banked6);
            return;
        }

        (uint256 bankAdd6, uint256 capital6) = StreakMath.bankSplit(total6, s.bankBps);
        (capital6, banked6,) = StreakMath.capToBank(capital6, banked6 + bankAdd6, p.maxLegValue6);
        emit IKymaVault.LegSettled(streakId, leg, result, payout8, total6, bankAdd6);

        s.currentLeg = leg + 1;
        s.capital6 = uint128(capital6);
        s.banked6 = uint128(banked6);
        s.rest6 = 0;
        s.value6 = uint128(capital6 + banked6);
        s.slicesSent = 0;
        s.legSlices = 0;
        s.entryStart = 0;
        s.entryEnd = 0;
        _setStatus(s, streakId, StreakStatus.Rolling);
    }

    // ---------------------------------------------------------------- close without entry

    function markOutOfBounds(Streak storage s, LegState[5] storage legs, Params storage p, uint256 streakId)
        external
    {
        uint256 deadline;
        if (s.status == StreakStatus.Pending) {
            deadline = nextSettleTime(s.openTime) + p.rollWindowSec;
        } else if (s.status == StreakStatus.Rolling && s.slicesSent == 0 && s.currentLeg > 0) {
            deadline = uint256(legs[s.currentLeg - 1].expiry) + p.rollWindowSec;
        } else {
            revert IKymaVault.BadStatus(s.status);
        }
        if (block.timestamp < deadline) revert IKymaVault.TooEarly(deadline);
        _finish(s, streakId, StreakStatus.Closed, uint256(s.capital6) + s.banked6);
    }

    // ---------------------------------------------------------------- helpers

    /// @notice Day key of the daily market trading at `t`: it expires at the first 06:00 UTC strictly after `t`.
    function targetDay(uint64 t) internal pure returns (uint32) {
        return uint32(nextSettleTime(t) / DAY);
    }

    /// @notice Leg 1 of a streak opened at `openTime` is bought right after the open (today's market), or, if that is
    /// not possible (price out of bounds, too close to expiry), in the roll window starting at `nextSettleTime`.
    function nextSettleTime(uint64 t) internal pure returns (uint256) {
        if (t < SETTLE_OFFSET) return SETTLE_OFFSET;
        return (uint256(t - SETTLE_OFFSET) / DAY + 1) * DAY + SETTLE_OFFSET;
    }

    function _setStatus(Streak storage s, uint256 streakId, StreakStatus status) private {
        s.status = status;
        uint64 nonce = s.updateNonce + 1;
        s.updateNonce = nonce;
        emit IKymaVault.StatusChanged(streakId, status, nonce, s.capital6, s.banked6, s.value6);
    }

    function _finish(Streak storage s, uint256 streakId, StreakStatus status, uint256 value6) private {
        s.value6 = uint128(value6);
        _setStatus(s, streakId, status);
    }
}
