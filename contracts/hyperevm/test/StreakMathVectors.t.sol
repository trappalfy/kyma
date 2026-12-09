// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {StreakMath} from "../src/lib/StreakMath.sol";

/// @notice Parity with packages/core (TS): reads the shared vectors and checks every field bit for bit.
contract StreakMathVectorsTest is Test {
    string internal constant EXAMPLE = "../../packages/core/vectors/example-3-7.json";
    string internal constant RANDOM = "../../packages/core/vectors/random.json";

    function test_vectors_example_3_7() public view {
        uint256 n = _runFile(EXAMPLE);
        assertEq(n, 4, "example-3-7 cases");
    }

    function test_vectors_random() public view {
        uint256 n = _runFile(RANDOM);
        assertEq(n, 64, "random cases");
    }

    function _runFile(string memory path) internal view returns (uint256 count) {
        string memory json = vm.readFile(path);
        for (uint256 i = 0;; i++) {
            string memory base = string.concat(".cases[", vm.toString(i), "]");
            if (!vm.keyExistsJson(json, base)) break;
            _runCase(json, base);
            count++;
        }
    }

    function _key(string memory base, string memory k) internal pure returns (string memory) {
        return string.concat(base, ".", k);
    }

    function _runCase(string memory json, string memory base) internal view {
        string memory name = vm.parseJsonString(json, _key(base, "name"));
        StreakMath.RunParams memory p;
        p.stake6 = vm.parseJsonUint(json, _key(base, "stake6"));
        p.openFeeBps = vm.parseJsonUint(json, _key(base, "openFeeBps"));
        p.bankBps = vm.parseJsonUint(json, _key(base, "bankBps"));
        p.settleFeeBps = vm.parseJsonUint(json, _key(base, "settleFeeBps"));
        p.lot8 = vm.parseJsonUint(json, _key(base, "lot8"));
        if (vm.keyExistsJson(json, _key(base, "maxLegValue6"))) {
            p.maxLegValue6 = vm.parseJsonUint(json, _key(base, "maxLegValue6"));
        }

        uint256[] memory px8 = vm.parseJsonUintArray(json, _key(base, "px8"));
        uint256[] memory sf8 = vm.parseJsonUintArray(json, _key(base, "sf8"));
        uint256[] memory fillBps;
        bool hasFill = vm.keyExistsJson(json, _key(base, "fillBps"));
        if (hasFill) fillBps = vm.parseJsonUintArray(json, _key(base, "fillBps"));

        StreakMath.LegInput[] memory legs = new StreakMath.LegInput[](px8.length);
        for (uint256 j = 0; j < px8.length; j++) {
            legs[j] = StreakMath.LegInput({
                px8: px8[j],
                sf8: sf8[j],
                settled: true,
                fillBps: hasFill ? fillBps[j] : StreakMath.BPS
            });
        }

        StreakMath.Run memory r = StreakMath.runStreak(p, legs);

        uint256[] memory shares = vm.parseJsonUintArray(json, _key(base, "expectShares8"));
        uint256[] memory rest = vm.parseJsonUintArray(json, _key(base, "expectRest6"));
        uint256[] memory pay = vm.parseJsonUintArray(json, _key(base, "expectPayout6"));
        uint256[] memory value = vm.parseJsonUintArray(json, _key(base, "expectValue6"));
        assertEq(r.rows.length, shares.length, string.concat(name, ": rows"));
        for (uint256 j = 0; j < shares.length; j++) {
            string memory tag = string.concat(name, " leg ", vm.toString(j + 1));
            assertEq(r.rows[j].shares8, shares[j], string.concat(tag, " shares8"));
            assertEq(r.rows[j].rest6, rest[j], string.concat(tag, " rest6"));
            assertEq(r.rows[j].payout6, pay[j], string.concat(tag, " payout6"));
            assertEq(r.rows[j].value6, value[j], string.concat(tag, " value6"));
        }
        assertEq(r.value6, vm.parseJsonUint(json, _key(base, "expectFinal6")), string.concat(name, ": final"));
        assertEq(r.status, vm.parseJsonUint(json, _key(base, "expectStatus")), string.concat(name, ": status"));
    }

    // ---------------------------------------------------------------- unit checks of the helpers

    function test_example_3_7_literal() public pure {
        // brief §3.7, b = 0, leg 1: p 0.52, q 190.38, r 0.002400, W 190.113468
        (uint256 q8, uint256 cost6, uint256 r6) = StreakMath.buyLeg(99_000_000, 52_000_000, 1_000_000);
        assertEq(q8, 19_038_000_000);
        assertEq(cost6, 98_997_600);
        assertEq(r6, 2_400);
        (uint256 w6,) = StreakMath.legPayout(q8, 1e8, 14);
        assertEq(w6, 190_113_468);
    }

    function test_roundSigFigsDown() public pure {
        assertEq(StreakMath.roundSigFigsDown(52_000_000, 5), 52_000_000);
        assertEq(StreakMath.roundSigFigsDown(52_789_123, 5), 52_789_000);
        assertEq(StreakMath.roundSigFigsDown(12_345, 5), 12_345);
        assertEq(StreakMath.roundSigFigsDown(123_456, 5), 123_450);
        assertEq(StreakMath.roundSigFigsDown(0, 5), 0);
    }

    function test_limitPx8() public pure {
        // ask 0.52 * 1.015 = 0.5278 -> 5 sig figs 0.52780000
        assertEq(StreakMath.limitPx8(52_000_000, 150, 85_000_000), 52_780_000);
        // capped at max 0.85
        assertEq(StreakMath.limitPx8(84_000_000, 500, 85_000_000), 85_000_000);
        // 0.123456 * 1.0 -> 0.12345
        assertEq(StreakMath.limitPx8(12_345_678, 0, 85_000_000), 12_345_000);
    }

    function test_slicePart() public pure {
        assertEq(StreakMath.slicePart(100, 6, 0), 16);
        assertEq(StreakMath.slicePart(100, 6, 5), 20);
        uint256 sum;
        for (uint256 k = 0; k < 7; k++) {
            sum += StreakMath.slicePart(1_000_003, 7, k);
        }
        assertEq(sum, 1_000_003);
    }

    function testFuzz_buyNeverOverspends(uint64 capital6, uint32 pxSeed, bool wholeShares) public pure {
        uint256 px8 = 1 + (uint256(pxSeed) % (1e8 - 1));
        uint256 lot8 = wholeShares ? 1e8 : 1e6;
        (uint256 q8, uint256 cost6, uint256 rest6) = StreakMath.buyLeg(capital6, px8, lot8);
        assertLe(cost6, capital6);
        assertEq(cost6 + rest6, capital6);
        assertEq(q8 % lot8, 0);
        // one more lot would not be affordable
        assertGt((q8 + lot8) * px8, uint256(capital6) * 1e10);
    }

    function testFuzz_payoutBelowGross(uint64 shares8, uint32 sfSeed, uint16 feeSeed) public pure {
        uint256 sf8 = uint256(sfSeed) % (1e8 + 1);
        uint256 fee = uint256(feeSeed) % 10_001;
        (uint256 p6, uint256 f6) = StreakMath.legPayout(shares8, sf8, fee);
        assertEq(p6 + f6, (uint256(shares8) * sf8) / 1e10);
    }

    function testFuzz_bankSplitConserves(uint128 total6, uint8 opt) public pure {
        uint256 b = [uint256(0), 2_500, 5_000][opt % 3];
        (uint256 add6, uint256 next6) = StreakMath.bankSplit(total6, b);
        assertEq(add6 + next6, total6);
        assertLe(add6, total6 / 2);
    }
}
