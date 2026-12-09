// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @title HyperCoreRead
/// @notice Gas-capped, length-checked reads of HyperCore read precompiles on HyperEVM.
/// Invalid precompile input reverts and burns all gas given to the frame, so every call gets a fixed cap.
library HyperCoreRead {
    address internal constant SPOT_BALANCE = 0x0000000000000000000000000000000000000801;
    address internal constant L1_BLOCK_NUMBER = 0x0000000000000000000000000000000000000809;
    address internal constant BBO = 0x000000000000000000000000000000000000080e;
    address internal constant CORE_USER_EXISTS = 0x0000000000000000000000000000000000000810;

    uint256 internal constant GAS_CAP = 50_000;

    struct SpotBalance {
        uint64 total;
        uint64 hold;
        uint64 entryNtl;
    }

    error PrecompileFailed(address precompile);

    function _read(address precompile, bytes memory input, uint256 expectedLength)
        private
        view
        returns (bytes memory out)
    {
        bool ok;
        (ok, out) = precompile.staticcall{gas: GAS_CAP}(input);
        if (!ok || out.length != expectedLength) revert PrecompileFailed(precompile);
    }

    /// @notice Spot balance of `user` for `token` (USDC = 0, outcome side = 100_000_000 + encoding), 1e8 units.
    function spotBalance(address user, uint64 token) internal view returns (SpotBalance memory b) {
        bytes memory out = _read(SPOT_BALANCE, abi.encode(user, token), 96);
        (b.total, b.hold, b.entryNtl) = abi.decode(out, (uint64, uint64, uint64));
    }

    /// @notice Spendable spot balance (total - hold), 1e8 units.
    function spotAvailable(address user, uint64 token) internal view returns (uint64) {
        SpotBalance memory b = spotBalance(user, token);
        return b.total > b.hold ? b.total - b.hold : 0;
    }

    /// @notice Best bid/ask of `asset` (works for outcome asset ids), px8.
    function bbo(uint32 asset) internal view returns (uint64 bid8, uint64 ask8) {
        bytes memory out = _read(BBO, abi.encode(asset), 64);
        (bid8, ask8) = abi.decode(out, (uint64, uint64));
    }

    function l1BlockNumber() internal view returns (uint64 n) {
        bytes memory out = _read(L1_BLOCK_NUMBER, "", 32);
        n = abi.decode(out, (uint64));
    }

    function coreUserExists(address user) internal view returns (bool exists) {
        bytes memory out = _read(CORE_USER_EXISTS, abi.encode(user), 32);
        exists = abi.decode(out, (bool));
    }
}
