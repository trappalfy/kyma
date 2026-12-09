// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Base64} from "@openzeppelin/contracts/utils/Base64.sol";
import {Strings} from "@openzeppelin/contracts/utils/Strings.sol";
import {StreakStatus, RESULT_NONE, RESULT_HIT, RESULT_MISS, RESULT_PARTIAL} from "kyma-shared/KymaShared.sol";

/// @notice Everything the token picture needs, read from the KymaStreaks mirror.
struct ArtInput {
    uint256 tokenId;
    uint8 nLegs;
    StreakStatus status;
    uint8 currentLeg;
    uint8[5] results;
    uint64[5] expiries;
    uint256 value6;
    uint256 stake6;
    uint256 payout6;
    uint16 bankBps;
    uint256 nowTs;
}

/// @title KymaArt
/// @notice On-chain token picture: the Kyma mark is five shapes, one per leg (top to bottom = legs 1..5).
/// hit = filled #0A0A0B; current = water level by the elapsed fraction of the leg's day (clipPath);
/// future = outline; unused legs (n < 5) = 15% opacity; busted leg = outline #FF4D2E. Background #06EEF0.
/// Bottom mono line: `KYMA · STREAK #{id} · {M}×` (M = value / stake, 2 decimals).
/// Shapes: packages/ui/src/brand/kyma-mark-parts-chain.svg (viewBox 0 0 1000 1020.4).
contract KymaArt {
    using Strings for uint256;

    uint256 internal constant DAY = 86_400;

    string internal constant INK = "#0A0A0B";
    string internal constant MISS = "#FF4D2E";
    string internal constant CYAN = "#06EEF0";

    function _path(uint256 i) internal pure returns (string memory) {
        if (i == 0) {
            return
            "M464 1L427 5 404 10 401 14 400 19 405 70 414 126 424 172 434 209 446 240 460 264 472 279 480 284 489 288 503 290 512 288 520 284 528 278 534 271 548 252 563 217 575 176 586 126 595 70 600 18 599 13 596 10 586 7 558 3 530 0Z";
        }
        if (i == 1) {
            return
            "M242 71L234 75 203 97 177 117 153 140 133 160 106 192 103 196 103 201 104 205 130 239 161 274 206 317 250 351 286 374 332 397 377 414 422 425 474 432 502 433 544 430 577 426 613 417 645 407 671 396 696 383 733 362 764 341 794 317 818 295 844 268 872 236 892 210 897 202 897 197 889 185 864 157 844 137 819 115 797 97 766 76 758 72 754 73 751 77 735 116 720 151 688 209 673 233 651 263 618 303 600 319 582 333 561 345 544 353 526 358 507 361 493 361 475 358 448 349 431 341 415 331 386 307 358 275 327 233 302 193 272 134 249 78 246 74Z";
        }
        if (i == 2) {
            return
            "M25 379L22 382 18 391 7 437 1 479 0 507 1 540 6 577 17 623 21 637 24 640 29 641 33 639 78 614 121 595 157 582 202 569 248 560 309 550 375 544 431 541 511 540 600 542 690 550 755 560 814 574 868 591 920 613 966 638 975 641 978 638 980 633 990 597 995 569 999 537 999 485 995 452 990 424 980 388 976 380 971 380 967 382 921 406 874 427 825 443 770 457 714 467 644 475 564 480 489 480 432 479 357 475 287 467 222 455 172 442 123 426 79 407 34 382Z";
        }
        if (i == 3) {
            return
            "M497 587L469 588 441 592 413 597 385 604 358 612 337 621 307 635 282 649 235 680 209 701 188 719 155 753 130 781 107 811 103 819 103 824 115 839 136 864 156 884 181 906 207 926 234 945 243 949 247 946 271 890 285 860 303 827 327 787 346 760 364 738 393 707 419 687 435 677 452 669 466 664 479 661 498 659 512 660 531 663 549 669 566 677 586 690 604 705 621 721 654 761 673 788 691 816 718 865 754 947 758 949 767 944 794 926 820 905 848 880 864 863 895 827 897 823 897 818 895 814 869 781 841 749 814 722 786 697 760 677 721 650 696 637 667 622 640 612 613 603 581 595 558 591 530 588Z";
        }
        return
        "M497 730L488 732 479 736 472 742 465 749 450 773 435 807 424 848 411 908 403 965 400 1002 401 1007 404 1010 418 1014 474 1020 531 1020 564 1016 592 1012 596 1010 599 1006 600 1002 595 950 583 880 576 848 566 811 549 772 534 748 528 742 516 734 507 731Z";
    }

    /// @dev Vertical extent (minY, maxY) of each shape, for the water level.
    function _yRange(uint256 i) internal pure returns (uint256 minY, uint256 maxY) {
        if (i == 0) return (0, 290);
        if (i == 1) return (71, 433);
        if (i == 2) return (379, 641);
        if (i == 3) return (587, 949);
        return (730, 1020);
    }

    function _statusName(StreakStatus s) internal pure returns (string memory) {
        if (s == StreakStatus.Pending) return "Pending";
        if (s == StreakStatus.Live) return "Live";
        if (s == StreakStatus.Rolling) return "Rolling";
        if (s == StreakStatus.Won) return "Won";
        if (s == StreakStatus.Busted) return "Busted";
        if (s == StreakStatus.Closing) return "Closing";
        if (s == StreakStatus.Closed) return "Closed";
        if (s == StreakStatus.Paid) return "Paid";
        return "Redeemed";
    }

    /// @notice `data:application/json;base64,...` with an SVG image.
    function tokenURI(ArtInput calldata a) external pure returns (string memory) {
        string memory m = multiplier(a);
        string memory image = string.concat("data:image/svg+xml;base64,", Base64.encode(bytes(svg(a))));
        string memory json = string.concat(
            '{"name":"Kyma Streak #',
            a.tokenId.toString(),
            '","description":"A Kyma streak: legs on Hyperliquid daily outcome markets, one per day. Every win rolls into the next call.","image":"',
            image,
            '","attributes":[{"trait_type":"Status","value":"',
            _statusName(a.status),
            '"},{"trait_type":"Legs","value":',
            uint256(a.nLegs).toString(),
            '},{"trait_type":"Bank","value":"',
            (uint256(a.bankBps) / 100).toString(),
            '%"},{"trait_type":"Multiplier","value":"',
            m,
            '"}]}'
        );
        return string.concat("data:application/json;base64,", Base64.encode(bytes(json)));
    }

    /// @notice M = value / stake with 2 decimals (floored). Paid and Redeemed streaks use the bridged payout.
    function multiplier(ArtInput calldata a) public pure returns (string memory) {
        if (a.stake6 == 0) return "0.00";
        uint256 v = (a.status == StreakStatus.Paid || a.status == StreakStatus.Redeemed) ? a.payout6 : a.value6;
        uint256 m100 = (v * 100) / a.stake6;
        uint256 frac = m100 % 100;
        return string.concat((m100 / 100).toString(), ".", frac < 10 ? "0" : "", frac.toString());
    }

    function svg(ArtInput calldata a) public pure returns (string memory out) {
        out = string.concat(
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 1400"><rect width="1200" height="1400" fill="',
            CYAN,
            '"/><g transform="translate(100 80)">'
        );
        for (uint256 i = 0; i < 5; i++) {
            out = string.concat(out, _leg(a, i));
        }
        out = string.concat(
            out,
            '</g><text x="600" y="1300" text-anchor="middle" font-family="ui-monospace,Menlo,monospace" font-size="44" letter-spacing="4" fill="',
            INK,
            unicode'">KYMA · STREAK #',
            a.tokenId.toString(),
            unicode" · ",
            multiplier(a),
            unicode"×</text></svg>"
        );
    }

    function _leg(ArtInput calldata a, uint256 i) internal pure returns (string memory) {
        string memory d = _path(i);
        if (i >= a.nLegs) {
            return string.concat('<path d="', d, '" fill="', INK, '" fill-opacity=".15"/>');
        }
        uint8 r = a.results[i];
        if (r == RESULT_HIT || r == RESULT_PARTIAL) {
            return string.concat('<path d="', d, '" fill="', INK, '"/>');
        }
        if (r == RESULT_MISS) return _outline(d, MISS);
        if (r == RESULT_NONE && i == a.currentLeg && a.expiries[i] != 0 && _inPlay(a.status)) {
            return _water(d, i, a.expiries[i], a.nowTs);
        }
        return _outline(d, INK);
    }

    function _inPlay(StreakStatus s) internal pure returns (bool) {
        return s == StreakStatus.Live || s == StreakStatus.Rolling || s == StreakStatus.Closing;
    }

    function _outline(string memory d, string memory color) internal pure returns (string memory) {
        return string.concat(
            '<path d="', d, '" fill="none" stroke="', color, '" stroke-width="8" stroke-linejoin="round"/>'
        );
    }

    /// @dev Current leg: filled from the bottom up to the elapsed fraction of its day, over an outline.
    function _water(string memory d, uint256 i, uint64 expiry, uint256 nowTs) internal pure returns (string memory) {
        uint256 start = expiry > DAY ? expiry - DAY : 0;
        uint256 frac1000 = nowTs <= start ? 0 : nowTs >= expiry ? 1000 : ((nowTs - start) * 1000) / DAY;
        (uint256 minY, uint256 maxY) = _yRange(i);
        uint256 h = ((maxY - minY) * frac1000) / 1000;
        string memory id = string.concat("w", i.toString());
        return string.concat(
            '<clipPath id="',
            id,
            '"><rect x="0" y="',
            (maxY - h).toString(),
            '" width="1000" height="',
            h.toString(),
            '"/></clipPath><path d="',
            d,
            '" fill="',
            INK,
            '" clip-path="url(#',
            id,
            ')"/>',
            _outline(d, INK)
        );
    }
}
