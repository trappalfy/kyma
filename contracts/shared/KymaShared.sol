// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

/// Kyma cross-chain types shared by HyperEVM (999) and Elysium (99901).
/// Units in every name: *6 = USDC 6 decimals, *8 = HyperCore 1e8 fixed point, bps = 10_000 = 100%.

/// @dev Never reorder. Mirrored in packages/core STREAK_STATUSES and used as uint8 in the cross-chain ABI.
enum StreakStatus {
    Pending,
    Live,
    Rolling,
    Won,
    Busted,
    Closing,
    Closed,
    Paid,
    Redeemed
}

/// @dev Leg result codes (per-leg `result` field).
uint8 constant RESULT_NONE = 0;
uint8 constant RESULT_HIT = 1;
uint8 constant RESULT_MISS = 2;
uint8 constant RESULT_PARTIAL = 3;

/// @dev Hard cap on legs per streak (the mark has five shapes).
uint256 constant MAX_STREAK_LEGS = 5;

/// @dev Snapshot of a streak carried by `KymaStreaks.update`. Applied on Elysium only if `nonce` is newer.
struct StreakUpdate {
    uint256 streakId;
    uint64 nonce;
    StreakStatus status;
    uint8 currentLeg;
    uint8[5] results;
    uint64[5] px8s;
    uint64[5] shares8s;
    uint32[5] outcomes;
    uint64[5] expiries;
    uint256 value6;
    uint256 banked6;
}

/// @notice Messages KymaVault (HyperEVM) sends to KymaStreaks (Elysium) as retryable tickets.
/// `legsPacked`: leg i occupies bits [16i, 16i+16): high byte = underlying index, low byte = side (0 Up, 1 Down).
interface IKymaStreaksMessages {
    function mint(
        address owner,
        uint256 streakId,
        uint256 legsPacked,
        uint8 nLegs,
        uint256 stake6,
        uint16 bankBps,
        address account,
        uint256 value6
    ) external;

    function update(StreakUpdate[] calldata updates) external;

    function settle(uint256 streakId, uint256 amount6, uint256 cumBridged6, uint64 nonce) external;
}

/// @notice Arbitrum L1 -> L2 address aliasing (same constant as nitro-contracts AddressAliasHelper).
library AddressAliasHelper {
    uint160 internal constant OFFSET = uint160(0x1111000000000000000000000000000000001111);

    function applyL1ToL2Alias(address l1Address) internal pure returns (address l2Address) {
        unchecked {
            l2Address = address(uint160(l1Address) + OFFSET);
        }
    }

    function undoL1ToL2Alias(address l2Address) internal pure returns (address l1Address) {
        unchecked {
            l1Address = address(uint160(l2Address) - OFFSET);
        }
    }
}
