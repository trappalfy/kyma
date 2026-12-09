// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Script} from "forge-std/Script.sol";
import {VmSafe} from "forge-std/Vm.sol";
import {console} from "forge-std/console.sol";

/// @notice Env helpers for the Kyma deploy scripts. Values are read with the names of the repo's `.env.example`.
/// Missing addresses get a labelled placeholder so the script can be simulated; a script that used a placeholder
/// refuses to run in broadcast mode. Private keys are never read: the sender comes from the forge CLI.
abstract contract KymaDeployEnv is Script {
    bool internal usedPlaceholder;

    /// @dev Reverts when the script runs with --broadcast (or resume) and something is not ready for mainnet.
    function _guardBroadcast(uint256 mainnetChainId) internal view {
        bool broadcasting = vm.isContext(VmSafe.ForgeContext.ScriptBroadcast)
            || vm.isContext(VmSafe.ForgeContext.ScriptResume);
        if (!broadcasting) return;
        require(block.chainid == mainnetChainId, "KymaDeploy: wrong chain");
        require(!usedPlaceholder, "KymaDeploy: placeholder address, set every [OWNER] value first");
    }

    /// @dev The value up to the first whitespace or '#', so inline comments from `.env` files do not leak in.
    function _clean(string memory raw) internal pure returns (string memory) {
        bytes memory b = bytes(raw);
        uint256 start = 0;
        while (start < b.length && (b[start] == " " || b[start] == "\t")) start++;
        uint256 end = start;
        while (end < b.length && b[end] != " " && b[end] != "\t" && b[end] != "#" && b[end] != "\r" && b[end] != "\n") {
            end++;
        }
        bytes memory out = new bytes(end - start);
        for (uint256 i = 0; i < out.length; i++) {
            out[i] = b[start + i];
        }
        return string(out);
    }

    function _str(string memory name) internal view returns (string memory) {
        return _clean(vm.envOr(name, string("")));
    }

    /// @notice Required for a broadcast; a labelled placeholder (logged) for simulation.
    function _addr(string memory name) internal returns (address a) {
        string memory s = _str(name);
        if (bytes(s).length == 0) {
            a = address(uint160(uint256(keccak256(abi.encodePacked("kyma.placeholder.", name)))));
            usedPlaceholder = true;
            console.log(string.concat("PLACEHOLDER ", name, " (simulation only):"), a);
            return a;
        }
        a = vm.parseAddress(s);
    }

    /// @notice Address with a fixed mainnet default (system and bridge addresses already in `.env.example`).
    function _addrOr(string memory name, address dflt) internal view returns (address) {
        string memory s = _str(name);
        return bytes(s).length == 0 ? dflt : vm.parseAddress(s);
    }

    /// @notice Decimal string -> fixed point with `decimals` digits ("0.10", 8 -> 10_000_000). Extra digits revert.
    function _dec(string memory name, string memory dflt, uint8 decimals) internal view returns (uint256) {
        string memory s = _str(name);
        if (bytes(s).length == 0) s = dflt;
        return _parseDec(s, decimals, name);
    }

    function _parseDec(string memory s, uint8 decimals, string memory name) internal pure returns (uint256 v) {
        bytes memory b = bytes(s);
        require(b.length > 0, string.concat("KymaDeploy: empty ", name));
        bool dot = false;
        uint256 frac = 0;
        for (uint256 i = 0; i < b.length; i++) {
            bytes1 c = b[i];
            if (c == ".") {
                require(!dot, string.concat("KymaDeploy: bad number ", name));
                dot = true;
                continue;
            }
            require(c >= "0" && c <= "9", string.concat("KymaDeploy: bad number ", name));
            if (dot) {
                frac++;
                require(frac <= decimals, string.concat("KymaDeploy: too many decimals ", name));
            }
            v = v * 10 + (uint8(c) - 48);
        }
        v *= 10 ** (decimals - frac);
    }
}
