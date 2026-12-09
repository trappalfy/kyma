// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @notice Minimal standard base64 decoder for tests (padding '=' supported).
library Base64Decode {
    function _val(uint8 c) private pure returns (uint8) {
        if (c >= 65 && c <= 90) return c - 65; // A-Z
        if (c >= 97 && c <= 122) return c - 71; // a-z
        if (c >= 48 && c <= 57) return c + 4; // 0-9
        if (c == 43) return 62; // +
        if (c == 47) return 63; // /
        revert("base64: bad char");
    }

    function decode(bytes memory s) internal pure returns (bytes memory out) {
        require(s.length % 4 == 0, "base64: length");
        if (s.length == 0) return out;
        uint256 pad = 0;
        if (s[s.length - 1] == "=") pad++;
        if (s[s.length - 2] == "=") pad++;
        out = new bytes((s.length / 4) * 3 - pad);
        uint256 o = 0;
        for (uint256 i = 0; i < s.length; i += 4) {
            uint256 n = (uint256(_val(uint8(s[i]))) << 18) | (uint256(_val(uint8(s[i + 1]))) << 12);
            if (s[i + 2] != "=") n |= uint256(_val(uint8(s[i + 2]))) << 6;
            if (s[i + 3] != "=") n |= uint256(_val(uint8(s[i + 3])));
            if (o < out.length) out[o++] = bytes1(uint8(n >> 16));
            if (o < out.length) out[o++] = bytes1(uint8(n >> 8));
            if (o < out.length) out[o++] = bytes1(uint8(n));
        }
    }

    /// @notice Decode the payload after `prefix` (which must match).
    function decodeAfter(string memory s, string memory prefix) internal pure returns (string memory) {
        bytes memory b = bytes(s);
        bytes memory p = bytes(prefix);
        require(b.length >= p.length, "prefix");
        for (uint256 i = 0; i < p.length; i++) {
            require(b[i] == p[i], "prefix mismatch");
        }
        bytes memory rest = new bytes(b.length - p.length);
        for (uint256 i = 0; i < rest.length; i++) {
            rest[i] = b[i + p.length];
        }
        return string(decode(rest));
    }
}
