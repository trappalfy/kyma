// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {StreakStatus} from "kyma-shared/KymaShared.sol";

/// Storage and ABI types of KymaVault, shared with the StreakLogic library.
/// Units in names: *6 USDC 1e6, *8 HyperCore 1e8, bps 10_000.

struct Leg {
    uint8 underlying;
    uint8 side; // 0 Up (Yes), 1 Down (No)
}

struct Params {
    uint16 openFeeBps;
    uint16 slipBps;
    uint16 minFillBps;
    uint8 rollSlices;
    uint32 rollWindowSec;
    uint32 minTimeToExpirySec;
    uint32 confirmDelaySec;
    uint32 maxActiveStreaks;
    uint64 minLegPx8;
    uint64 maxLegPx8;
    uint64 lot8;
    uint128 minStake6;
    uint128 maxStake6;
    uint128 tvlCap6;
    uint128 maxLegValue6; // 0 = no cap
    uint128 minSliceValue6; // 0 = always `rollSlices` slices
    uint128 gasTankMin; // HYPE wei
}

struct LegState {
    uint32 outcome;
    uint64 expiry;
    uint64 shares8;
    uint64 cost8;
    uint8 result; // RESULT_* from KymaShared
    uint64 px8; // average fill
    uint64 payout8;
}

struct Streak {
    address owner; // Elysium recipient
    StreakStatus status;
    uint8 nLegs;
    uint8 currentLeg; // 0-based
    uint16 bankBps;
    uint8 legSlices; // slices of the current leg (fixed at its first slice)
    uint32 slicesSent; // bitmap
    address account; // StreakAccount clone
    uint80 legsPacked; // leg i at bits [16i,16i+16): underlying << 8 | side
    uint64 openTime;
    uint64 entryStart;
    uint64 entryEnd;
    uint64 lastSliceTime;
    uint64 lastSliceBlock;
    uint64 coreUsdcAtLegStart8;
    uint64 usdcAfterEntry8;
    uint64 updateNonce;
    uint64 pushedNonce;
    uint64 withdrawRequested8;
    uint64 withdrawRequestedAt;
    uint64 withdrawBlock;
    uint128 stake6;
    uint128 fee6;
    uint128 capital6; // C_i
    uint128 banked6; // B_i
    uint128 rest6; // r_i
    uint128 value6;
    uint128 payout6;
}

library LegPacking {
    function legOf(uint80 legsPacked, uint8 leg) internal pure returns (uint8 underlying, uint8 side) {
        uint256 v = (uint256(legsPacked) >> (16 * uint256(leg))) & 0xffff;
        // forge-lint: disable-next-line(unsafe-typecast)
        return (uint8(v >> 8), uint8(v));
    }

    function sideOf(uint80 legsPacked, uint8 leg) internal pure returns (uint8 side) {
        (, side) = legOf(legsPacked, leg);
    }
}

/// @notice Events and errors of KymaVault (also emitted / thrown by StreakLogic in the vault's context).
interface IKymaVault {
    event Initialized(address kymaStreaks);
    event StreakOpened(
        uint256 indexed streakId,
        address indexed owner,
        address indexed payer,
        address account,
        uint256 legsPacked,
        uint8 nLegs,
        uint16 bankBps,
        uint256 stake6,
        uint256 fee6,
        uint256 capital6,
        uint256 banked6,
        bool newAccount,
        uint256 mintTicket
    );
    event LegStarted(
        uint256 indexed streakId,
        uint8 leg,
        uint32 outcome,
        uint64 expiry,
        uint32 asset,
        uint64 coreUsdcAtLegStart8,
        uint256 capital6,
        uint8 slices,
        uint64 entryEnd
    );
    event SliceEntered(
        uint256 indexed streakId,
        uint8 leg,
        uint8 slice,
        uint32 asset,
        uint64 ask8,
        uint64 limitPx8,
        uint64 sz8,
        uint128 cloid
    );
    event LegConfirmed(
        uint256 indexed streakId, uint8 leg, uint64 shares8, uint64 cost8, uint64 px8, uint256 rest6, bool finalized
    );
    event LegSettled(
        uint256 indexed streakId, uint8 leg, uint8 result, uint64 payout8, uint256 total6, uint256 bankAdd6
    );
    event StatusChanged(
        uint256 indexed streakId, StreakStatus status, uint64 nonce, uint256 capital6, uint256 banked6, uint256 value6
    );
    event WithdrawRequested(uint256 indexed streakId, address indexed account, uint64 amount8);
    event StreakPaid(
        uint256 indexed streakId, address indexed owner, uint256 amount6, uint256 cumBridged6, uint256 settleTicket
    );
    event AccountCreated(address indexed account);
    event AccountRecycled(address indexed account, uint256 indexed streakId);
    event UpdatesPushed(uint256 indexed ticketId, uint256 count);
    event GasTankFunded(address indexed from, uint256 amount);
    event ActivationFunded(address indexed from, uint256 amount6);
    event FeesWithdrawn(address indexed to, uint256 amount6);
    event ParamsSet(Params params);
    event UnderlyingSet(uint8 indexed underlying, bool allowed);
    event PausedOpens(bool paused);
    event PausedAll(bool paused);
    event RetryableGasSet(uint64 gasLimit, uint64 gasPerUpdate, uint128 maxFeePerGas);
    event TreasurySet(address treasury);

    error NotInitialized();
    error AlreadyInitialized();
    error ZeroAddress();
    error OpensArePaused();
    error AllArePaused();
    error BadLegCount(uint256 n);
    error UnderlyingNotAllowed(uint8 underlying);
    error BadSide(uint8 side);
    error BadBank(uint16 bankBps);
    error StakeOutOfBounds(uint256 stake6);
    error TvlCapReached();
    error TooManyActive();
    error GasTankLow(uint256 balance, uint256 min);
    error NoActivationBudget(uint256 feesAccrued6);
    error UnknownStreak(uint256 streakId);
    error BadStatus(StreakStatus status);
    error RegistryIsFrozen();
    error MarketNotRegistered(uint32 day, uint8 underlying);
    error TooCloseToExpiry(uint64 expiry);
    error OutsideRollWindow(uint64 windowStart, uint64 windowEnd);
    error EntryWindowOver(uint64 entryEnd);
    error CoreBalanceNotReady(uint256 have8, uint256 need8);
    error BadSlice(uint8 slice, uint8 slices);
    error SliceAlreadySent(uint8 slice);
    error SliceTooEarly(uint64 notBefore);
    error PriceOutOfBounds(uint64 ask8);
    error NothingToConfirm();
    error SameBlock();
    error LegExpired(uint64 expiry);
    error NothingToSettle();
    error NotExpired(uint64 expiry);
    error NotSettledYet(uint64 tokenBalance8);
    error TooEarly(uint256 notBefore);
    error NothingToPush();
    error TooMany(uint256 n);
    error BadParams(uint8 field);
    error NotTreasury(address to);
    error FeesExceeded(uint256 requested6, uint256 available6);
    error RenounceDisabled();
}
