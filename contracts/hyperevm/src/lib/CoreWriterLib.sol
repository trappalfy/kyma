// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// @title CoreWriterLib
/// @notice Byte-exact encoders for HyperCore CoreWriter actions (`sendRawAction(bytes)` at 0x3333…3333).
/// Layout: 1 byte version (0x01) | 3 bytes big-endian action id | raw `abi.encode` of the action fields.
/// Prices and sizes are HyperCore fixed point × 1e8 (px8, sz8).
library CoreWriterLib {
    uint8 internal constant VERSION = 1;

    uint24 internal constant ACTION_LIMIT_ORDER = 1;
    uint24 internal constant ACTION_SPOT_SEND = 6;

    uint8 internal constant TIF_ALO = 1;
    uint8 internal constant TIF_GTC = 2;
    uint8 internal constant TIF_IOC = 3;

    /// @dev HyperCore -> HyperEVM USDC route: spot send of token 0 to this system address.
    address internal constant USDC_SYSTEM_ADDRESS = 0x2000000000000000000000000000000000000000;
    uint64 internal constant USDC_CORE_TOKEN = 0;

    /// @dev Outcome asset id = spot balance token index = 100_000_000 + encoding, encoding = 10 * outcome + side.
    uint32 internal constant OUTCOME_ASSET_OFFSET = 100_000_000;
    uint32 internal constant MAX_OUTCOME = (type(uint32).max - OUTCOME_ASSET_OFFSET - 1) / 10;

    error OutcomeOutOfRange(uint32 outcome);
    error BadOutcomeSide(uint8 side);

    function encodeAction(uint24 actionId, bytes memory fields) internal pure returns (bytes memory) {
        return abi.encodePacked(VERSION, actionId, fields);
    }

    /// @notice Action 1: limit order `(uint32 asset, bool isBuy, uint64 limitPx, uint64 sz, bool reduceOnly, uint8 encodedTif, uint128 cloid)`.
    function limitOrder(
        uint32 asset,
        bool isBuy,
        uint64 limitPx8,
        uint64 sz8,
        bool reduceOnly,
        uint8 encodedTif,
        uint128 cloid
    ) internal pure returns (bytes memory) {
        return encodeAction(
            ACTION_LIMIT_ORDER, abi.encode(asset, isBuy, limitPx8, sz8, reduceOnly, encodedTif, cloid)
        );
    }

    /// @notice Action 6: spot send `(address destination, uint64 token, uint64 wei)`.
    function spotSend(address destination, uint64 token, uint64 amountWei) internal pure returns (bytes memory) {
        return encodeAction(ACTION_SPOT_SEND, abi.encode(destination, token, amountWei));
    }

    /// @notice Asset id (and spot token index) of one side of an outcome.
    function outcomeAsset(uint32 outcome, uint8 side) internal pure returns (uint32) {
        if (outcome > MAX_OUTCOME) revert OutcomeOutOfRange(outcome);
        if (side > 1) revert BadOutcomeSide(side);
        return OUTCOME_ASSET_OFFSET + outcome * 10 + side;
    }
}
