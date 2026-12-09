// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";

import {StreakStatus} from "kyma-shared/KymaShared.sol";
import {KymaArt, ArtInput} from "../src/KymaArt.sol";
import {Base64Decode} from "./utils/Base64Decode.sol";

contract KymaArtTest is Test {
    KymaArt internal art;

    string internal constant BRAND = "../../packages/ui/src/brand/kyma-mark-parts-chain.svg";
    uint256 internal constant DAY = 86_400;
    uint64 internal constant EXPIRY = 1_796_968_800; // 2026-12-11 06:00 UTC

    function setUp() public {
        art = new KymaArt();
    }

    // ---------------------------------------------------------------- helpers

    function _input(uint8 nLegs, StreakStatus status, uint8 currentLeg) internal pure returns (ArtInput memory a) {
        a.tokenId = 7;
        a.nLegs = nLegs;
        a.status = status;
        a.currentLeg = currentLeg;
        a.stake6 = 20e6;
        a.value6 = 30e6;
        a.bankBps = 2_500;
        a.nowTs = EXPIRY - DAY / 2;
    }

    function _has(string memory s, string memory sub) internal pure returns (bool) {
        return vm.indexOf(s, sub) != type(uint256).max;
    }

    function _count(string memory s, string memory sub) internal pure returns (uint256 n) {
        bytes memory b = bytes(s);
        bytes memory p = bytes(sub);
        if (p.length == 0 || b.length < p.length) return 0;
        for (uint256 i = 0; i + p.length <= b.length; i++) {
            bool eq = true;
            for (uint256 j = 0; j < p.length; j++) {
                if (b[i + j] != p[j]) {
                    eq = false;
                    break;
                }
            }
            if (eq) n++;
        }
    }

    /// @dev The text between `marker` and the next double quote.
    function _after(string memory s, string memory marker) internal pure returns (string memory) {
        uint256 at = vm.indexOf(s, marker);
        require(at != type(uint256).max, "marker not found");
        bytes memory b = bytes(s);
        uint256 start = at + bytes(marker).length;
        uint256 end = start;
        while (b[end] != '"') end++;
        bytes memory out = new bytes(end - start);
        for (uint256 i = 0; i < out.length; i++) {
            out[i] = b[start + i];
        }
        return string(out);
    }

    function _legPath(uint256 i) internal view returns (string memory) {
        string memory brand = vm.readFile(BRAND);
        return _after(brand, string.concat('id="leg-', vm.toString(i + 1), '" d="'));
    }

    // ---------------------------------------------------------------- tests

    function test_codeSizeUnderLimit() public view {
        assertLt(address(art).code.length, 24_576);
    }

    /// @notice The five shapes are the brand file's simplified leg paths, byte for byte.
    function test_pathsMatchBrandFile() public view {
        ArtInput memory a = _input(5, StreakStatus.Live, 0);
        string memory s = art.svg(a);
        for (uint256 i = 0; i < 5; i++) {
            string memory d = _legPath(i);
            assertGt(bytes(d).length, 50);
            assertTrue(_has(s, string.concat('d="', d, '"')), "leg path missing");
        }
    }

    function test_tokenURIIsBase64JsonWithSvgImage() public view {
        ArtInput memory a = _input(3, StreakStatus.Live, 1);
        a.results[0] = 1;
        a.expiries[0] = EXPIRY - uint64(DAY);
        a.expiries[1] = EXPIRY;
        string memory uri = art.tokenURI(a);
        string memory json = Base64Decode.decodeAfter(uri, "data:application/json;base64,");
        assertEq(vm.parseJsonString(json, ".name"), "Kyma Streak #7");
        assertEq(vm.parseJsonString(json, ".attributes[0].trait_type"), "Status");
        assertEq(vm.parseJsonString(json, ".attributes[0].value"), "Live");
        assertEq(vm.parseJsonUint(json, ".attributes[1].value"), 3);
        assertEq(vm.parseJsonString(json, ".attributes[2].value"), "25%");
        assertEq(vm.parseJsonString(json, ".attributes[3].value"), "1.50");
        assertTrue(_has(vm.parseJsonString(json, ".description"), "Hyperliquid"));
        string memory image = vm.parseJsonString(json, ".image");
        string memory svg = Base64Decode.decodeAfter(image, "data:image/svg+xml;base64,");
        assertEq(svg, art.svg(a));
        assertTrue(_has(svg, 'viewBox="0 0 1200 1400"'));
        assertTrue(_has(svg, '<rect width="1200" height="1400" fill="#06EEF0"/>'));
        assertTrue(_has(svg, unicode">KYMA · STREAK #7 · 1.50×</text>"));
        assertTrue(_has(svg, 'font-family="ui-monospace,Menlo,monospace"'));
    }

    function test_unusedLegsAt15Percent() public view {
        for (uint8 n = 2; n <= 5; n++) {
            string memory s = art.svg(_input(n, StreakStatus.Pending, 0));
            assertEq(_count(s, 'fill-opacity=".15"'), 5 - n);
        }
        // the unused ones are the bottom legs
        string memory s2 = art.svg(_input(2, StreakStatus.Pending, 0));
        assertTrue(_has(s2, string.concat('d="', _legPath(4), '" fill="#0A0A0B" fill-opacity=".15"')));
        assertTrue(_has(s2, string.concat('d="', _legPath(2), '" fill="#0A0A0B" fill-opacity=".15"')));
        assertFalse(_has(s2, string.concat('d="', _legPath(1), '" fill="#0A0A0B" fill-opacity=".15"')));
    }

    function test_hitFilledPartialFilledMissRedOutline() public view {
        ArtInput memory a = _input(4, StreakStatus.Busted, 2);
        a.results[0] = 1; // hit
        a.results[1] = 3; // partial
        a.results[2] = 2; // miss
        string memory s = art.svg(a);
        assertTrue(_has(s, string.concat('d="', _legPath(0), '" fill="#0A0A0B"/>')));
        assertTrue(_has(s, string.concat('d="', _legPath(1), '" fill="#0A0A0B"/>')));
        assertTrue(_has(s, string.concat('d="', _legPath(2), '" fill="none" stroke="#FF4D2E" stroke-width="8"')));
        assertTrue(_has(s, string.concat('d="', _legPath(3), '" fill="none" stroke="#0A0A0B" stroke-width="8"')));
        assertEq(_count(s, "#FF4D2E"), 1);
        assertEq(_count(s, "clipPath"), 0);
    }

    function test_currentLegWaterLevel() public view {
        ArtInput memory a = _input(3, StreakStatus.Live, 1);
        a.results[0] = 1;
        a.expiries[1] = EXPIRY;
        // leg 2 shape spans y 71..433 (362): half a day -> 181 filled from the bottom
        a.nowTs = EXPIRY - DAY / 2;
        string memory s = art.svg(a);
        assertTrue(_has(s, '<clipPath id="w1"><rect x="0" y="252" width="1000" height="181"/></clipPath>'));
        assertTrue(_has(s, string.concat('d="', _legPath(1), '" fill="#0A0A0B" clip-path="url(#w1)"/>')));
        assertTrue(_has(s, string.concat('d="', _legPath(1), '" fill="none" stroke="#0A0A0B" stroke-width="8"')));
        // future leg 3 is an outline
        assertTrue(_has(s, string.concat('d="', _legPath(2), '" fill="none" stroke="#0A0A0B" stroke-width="8"')));

        a.nowTs = EXPIRY - DAY; // day just started
        assertTrue(_has(art.svg(a), '<rect x="0" y="433" width="1000" height="0"/>'));
        a.nowTs = EXPIRY - DAY + DAY / 4;
        assertTrue(_has(art.svg(a), '<rect x="0" y="343" width="1000" height="90"/>'));
        a.nowTs = EXPIRY + 600; // past expiry, waiting for settlement
        assertTrue(_has(art.svg(a), '<rect x="0" y="71" width="1000" height="362"/>'));
    }

    function test_waterOnlyWhileInPlay() public view {
        StreakStatus[4] memory notInPlay =
            [StreakStatus.Pending, StreakStatus.Won, StreakStatus.Closed, StreakStatus.Paid];
        for (uint256 i = 0; i < notInPlay.length; i++) {
            ArtInput memory a = _input(2, notInPlay[i], 0);
            a.expiries[0] = EXPIRY;
            assertEq(_count(art.svg(a), "clipPath"), 0);
        }
        StreakStatus[3] memory inPlay = [StreakStatus.Live, StreakStatus.Rolling, StreakStatus.Closing];
        for (uint256 i = 0; i < inPlay.length; i++) {
            ArtInput memory a = _input(2, inPlay[i], 0);
            a.expiries[0] = EXPIRY;
            assertEq(_count(art.svg(a), "<clipPath"), 1);
            a.expiries[0] = 0; // leg not started yet: plain outline
            assertEq(_count(art.svg(a), "clipPath"), 0);
        }
    }

    function test_multiplier() public view {
        ArtInput memory a = _input(2, StreakStatus.Live, 0);
        assertEq(art.multiplier(a), "1.50");
        a.value6 = 20.5e6; // 1.025 floored
        assertEq(art.multiplier(a), "1.02");
        a.value6 = 1e6;
        assertEq(art.multiplier(a), "0.05");
        a.value6 = 0;
        assertEq(art.multiplier(a), "0.00");
        a.value6 = 640e6;
        assertEq(art.multiplier(a), "32.00");
        a.status = StreakStatus.Paid; // paid streaks show the bridged payout
        a.payout6 = 61.234e6;
        assertEq(art.multiplier(a), "3.06");
        a.status = StreakStatus.Redeemed;
        assertEq(art.multiplier(a), "3.06");
        a.stake6 = 0;
        assertEq(art.multiplier(a), "0.00");
    }

    function test_statusNames() public view {
        string[9] memory names = ["Pending", "Live", "Rolling", "Won", "Busted", "Closing", "Closed", "Paid", "Redeemed"];
        for (uint256 i = 0; i < names.length; i++) {
            ArtInput memory a = _input(2, StreakStatus(i), 0);
            string memory json = Base64Decode.decodeAfter(art.tokenURI(a), "data:application/json;base64,");
            assertEq(vm.parseJsonString(json, ".attributes[0].value"), names[i]);
        }
    }

    function testFuzz_svgAlwaysWellFormed(uint8 nLegs, uint8 status, uint8 cur, uint64 nowOffset, uint256 value6)
        public
        view
    {
        ArtInput memory a = _input(uint8(bound(nLegs, 2, 5)), StreakStatus(bound(status, 0, 8)), 0);
        a.currentLeg = uint8(bound(cur, 0, a.nLegs - 1));
        for (uint256 i = 0; i < a.currentLeg; i++) {
            a.results[i] = 1;
        }
        a.expiries[a.currentLeg] = EXPIRY;
        a.nowTs = EXPIRY - DAY + bound(nowOffset, 0, 2 * DAY);
        a.value6 = bound(value6, 0, 1e15);
        string memory s = art.svg(a);
        assertEq(_count(s, "<path "), 5 + (_count(s, "<clipPath") > 0 ? 1 : 0));
        assertEq(_count(s, "<svg "), 1);
        assertEq(_count(s, "</svg>"), 1);
        assertTrue(_has(s, unicode"KYMA · STREAK #7 · "));
    }
}
