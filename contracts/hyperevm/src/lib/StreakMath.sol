// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {RESULT_HIT, RESULT_MISS, RESULT_PARTIAL} from "kyma-shared/KymaShared.sol";

/// @title StreakMath
/// @notice 1:1 mirror of packages/core/src/math.ts (brief §3). Integer only. Checked against
/// packages/core/vectors/*.json bit for bit (test/StreakMathVectors.t.sol).
///
/// Units: *6 = USDC 1e6, *8 = HyperCore 1e8 (px8, sz8/shares8, sf8), bps = 10_000.
/// Rounding: shares floor to lot, cost ceil to 1e-6, payout floor, open fee floor, bank floor.
library StreakMath {
    uint256 internal constant ONE8 = 1e8;
    uint256 internal constant BPS = 10_000;
    /// @dev sz8 * px8 / 1e8 is USDC in 1e8; another / 1e2 reaches 1e6.
    uint256 internal constant PX_SZ_TO_6 = 1e10;

    /// @dev Vector status codes (packages/core/scripts/gen-vectors.ts).
    uint8 internal constant RUN_LIVE = 0;
    uint8 internal constant RUN_WON = 1;
    uint8 internal constant RUN_BUSTED = 2;
    uint8 internal constant RUN_CLOSED = 3;

    error ZeroStep();
    error DivisionByZero();
    error PriceOutOfRange(uint256 px8);
    error NoLegs();
    error BadSlices();

    function floorTo(uint256 x, uint256 step) internal pure returns (uint256) {
        if (step == 0) revert ZeroStep();
        return (x / step) * step;
    }

    function ceilDiv(uint256 a, uint256 b) internal pure returns (uint256) {
        if (b == 0) revert DivisionByZero();
        return a == 0 ? 0 : (a - 1) / b + 1;
    }

    function openFee6(uint256 stake6, uint256 feeBps) internal pure returns (uint256) {
        return (stake6 * feeBps) / BPS;
    }

    /// @notice Buy shares with `capital6` at average price `px8`, floored to `lot8`.
    function buyLeg(uint256 capital6, uint256 px8, uint256 lot8)
        internal
        pure
        returns (uint256 shares8, uint256 cost6, uint256 rest6)
    {
        if (px8 == 0 || px8 >= ONE8) revert PriceOutOfRange(px8);
        uint256 raw8 = (capital6 * PX_SZ_TO_6) / px8;
        shares8 = floorTo(raw8, lot8);
        cost6 = ceilDiv(shares8 * px8, PX_SZ_TO_6);
        rest6 = capital6 - cost6;
    }

    /// @notice Value of `shares8` at settlement after the HyperCore fee.
    function legPayout(uint256 shares8, uint256 sf8, uint256 settleFeeBps)
        internal
        pure
        returns (uint256 payout6, uint256 fee6)
    {
        uint256 gross = (shares8 * sf8) / PX_SZ_TO_6;
        payout6 = (shares8 * sf8 * (BPS - settleFeeBps)) / (PX_SZ_TO_6 * BPS);
        fee6 = gross - payout6;
    }

    function resultOf(uint256 sf8) internal pure returns (uint8) {
        if (sf8 >= ONE8) return RESULT_HIT;
        if (sf8 == 0) return RESULT_MISS;
        return RESULT_PARTIAL;
    }

    /// @notice MAX_LEG_VALUE: capital above `maxLegValue6` moves to Bank before a leg is bought (0 = no cap).
    function capToBank(uint256 capital6, uint256 banked6, uint256 maxLegValue6)
        internal
        pure
        returns (uint256 newCapital6, uint256 newBanked6, uint256 capped6)
    {
        if (maxLegValue6 > 0 && capital6 > maxLegValue6) {
            capped6 = capital6 - maxLegValue6;
            return (maxLegValue6, banked6 + capped6, capped6);
        }
        return (capital6, banked6, 0);
    }

    /// @notice Bank split after a won leg: `bankAdd6 = floor(total6 * b)`, the rest rolls on.
    function bankSplit(uint256 total6, uint256 bankBps) internal pure returns (uint256 bankAdd6, uint256 next6) {
        bankAdd6 = (total6 * bankBps) / BPS;
        next6 = total6 - bankAdd6;
    }

    /// @notice Limit price for a slice: best ask × (1 + slip), capped at maxPx8, rounded down to 5 significant figures.
    function limitPx8(uint256 bestAsk8, uint256 slipBps, uint256 maxPx8) internal pure returns (uint256) {
        uint256 raw = (bestAsk8 * (BPS + slipBps)) / BPS;
        uint256 capped = raw > maxPx8 ? maxPx8 : raw;
        return roundSigFigsDown(capped, 5);
    }

    /// @notice HyperCore prices allow at most 5 significant figures.
    function roundSigFigsDown(uint256 px8, uint256 sig) internal pure returns (uint256) {
        if (px8 == 0) return 0;
        uint256 digits;
        for (uint256 v = px8; v > 0; v /= 10) {
            digits++;
        }
        if (digits <= sig) return px8;
        uint256 step = 10 ** (digits - sig);
        return (px8 / step) * step;
    }

    /// @notice Part `k` of `capital6` split into `slices` equal parts; the remainder goes to the last slice.
    function slicePart(uint256 capital6, uint256 slices, uint256 k) internal pure returns (uint256) {
        if (slices == 0 || k >= slices) revert BadSlices();
        uint256 part = capital6 / slices;
        return k == slices - 1 ? capital6 - part * (slices - 1) : part;
    }

    // ------------------------------------------------------------------ runStreak (vector parity)

    struct RunParams {
        uint256 stake6;
        uint256 openFeeBps;
        uint256 bankBps;
        uint256 settleFeeBps;
        uint256 lot8;
        uint256 maxLegValue6; // 0 = no cap
        uint256 minContinue6; // 0 = always continue after a fractional settlement
    }

    struct LegInput {
        uint256 px8;
        uint256 sf8;
        bool settled; // false = bought but not settled yet (TS: sf8 undefined)
        uint256 fillBps; // TS default 10_000 must be passed explicitly
    }

    struct Row {
        uint256 capital6;
        uint256 cappedToBank6;
        uint256 px8;
        uint256 shares8;
        uint256 cost6;
        uint256 rest6;
        bool settled;
        uint8 result;
        uint256 payout6;
        uint256 settleFee6;
        uint256 total6;
        uint256 bankAdd6;
        uint256 banked6;
        uint256 value6;
    }

    struct Run {
        uint256 fee6;
        Row[] rows;
        uint8 status;
        uint256 value6;
        uint256 bustedOn;
        uint256 closedOn;
    }

    /// @notice Same algorithm as `runStreak` in math.ts.
    function runStreak(RunParams memory p, LegInput[] memory legs) internal pure returns (Run memory r) {
        uint256 n = legs.length;
        if (n == 0) revert NoLegs();
        r.fee6 = openFee6(p.stake6, p.openFeeBps);
        uint256 capital6 = p.stake6 - r.fee6;
        uint256 banked6 = 0;
        Row[] memory rows = new Row[](n);

        for (uint256 i = 0; i < n; i++) {
            LegInput memory leg = legs[i];
            bool isLast = i == n - 1;
            Row memory row = rows[i];

            uint256 capped6;
            (capital6, banked6, capped6) = capToBank(capital6, banked6, p.maxLegValue6);

            uint256 spend6 = (capital6 * leg.fillBps) / BPS;
            (uint256 shares8, uint256 cost6,) = buyLeg(spend6, leg.px8, p.lot8);
            uint256 rest6 = capital6 - cost6;

            row.capital6 = capital6;
            row.cappedToBank6 = capped6;
            row.px8 = leg.px8;
            row.shares8 = shares8;
            row.cost6 = cost6;
            row.rest6 = rest6;
            row.banked6 = banked6;
            row.value6 = capital6 + banked6;

            if (!leg.settled) {
                r.rows = _trim(rows, i + 1);
                r.status = RUN_LIVE;
                r.value6 = capital6 + banked6;
                return r;
            }

            (uint256 payout6, uint256 sFee6) = legPayout(shares8, leg.sf8, p.settleFeeBps);
            uint256 total6 = payout6 + rest6;
            row.settled = true;
            row.result = resultOf(leg.sf8);
            row.payout6 = payout6;
            row.settleFee6 = sFee6;
            row.total6 = total6;

            if (row.result == RESULT_MISS) {
                row.value6 = banked6 + rest6;
                r.rows = _trim(rows, i + 1);
                r.status = RUN_BUSTED;
                r.value6 = banked6 + rest6;
                r.bustedOn = i + 1;
                return r;
            }

            if (isLast) {
                row.value6 = total6 + banked6;
                r.rows = rows;
                r.status = RUN_WON;
                r.value6 = total6 + banked6;
                return r;
            }

            if (row.result == RESULT_PARTIAL && p.minContinue6 > 0 && total6 < p.minContinue6) {
                row.value6 = total6 + banked6;
                r.rows = _trim(rows, i + 1);
                r.status = RUN_CLOSED;
                r.value6 = total6 + banked6;
                r.closedOn = i + 1;
                return r;
            }

            (uint256 bankAdd6, uint256 next6) = bankSplit(total6, p.bankBps);
            banked6 += bankAdd6;
            capital6 = next6;
            row.bankAdd6 = bankAdd6;
            row.banked6 = banked6;
            row.value6 = capital6 + banked6;
        }
        // unreachable: the loop always returns on the last leg
        revert NoLegs();
    }

    function _trim(Row[] memory rows, uint256 len) private pure returns (Row[] memory) {
        assembly {
            mstore(rows, len)
        }
        return rows;
    }
}
