// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Ownable, Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {CoreWriterLib} from "./lib/CoreWriterLib.sol";

/// @title OutcomeRegistry
/// @notice Daily HIP-4 market per (day, underlying), written by the keeper (`registrar`) inside the creation window.
/// `day = expiry / 86400`; a daily market is created at 06:00 UTC of day-1 and expires at 06:00 UTC of `day`.
/// The indexer cross-checks every entry with `outcomeMeta`; the admin Safe can freeze the registry.
contract OutcomeRegistry is Ownable2Step {
    uint64 public constant DAY = 86_400;
    uint64 public constant SETTLE_OFFSET = 21_600; // 06:00 UTC
    uint32 public constant MAX_WINDOW_SEC = 180 minutes;

    struct Market {
        uint32 outcome;
        uint64 expiry;
    }

    address public registrar;
    bool public frozen;
    uint32 public windowSec;

    mapping(uint32 day => mapping(uint8 underlying => Market)) internal _markets;
    mapping(uint8 underlying => uint64) public lastExpiry;
    mapping(uint32 outcome => bool) public outcomeUsed;

    event MarketRegistered(
        uint32 indexed day, uint8 indexed underlying, uint32 indexed outcome, uint64 expiry, address registrar
    );
    event RegistrarSet(address registrar);
    event Frozen(bool frozen);
    event WindowSet(uint32 windowSec);

    error NotRegistrar();
    error RegistryFrozen();
    error BadExpiry(uint64 expiry);
    error DayMismatch(uint32 day, uint64 expiry);
    error OutsideWindow(uint256 nowTs, uint64 windowStart, uint64 windowEnd);
    error ExpiryNotIncreasing(uint64 expiry, uint64 last);
    error OutcomeAlreadyUsed(uint32 outcome);
    error OutcomeOutOfRange(uint32 outcome);
    error BadWindow(uint32 windowSec);
    error RenounceDisabled();

    constructor(address admin, address registrar_, uint32 windowSec_) Ownable(admin) {
        _setRegistrar(registrar_);
        _setWindow(windowSec_);
    }

    function register(uint32 day, uint8 underlying, uint32 outcome, uint64 expiry) external {
        if (msg.sender != registrar) revert NotRegistrar();
        if (frozen) revert RegistryFrozen();
        if (expiry % DAY != SETTLE_OFFSET) revert BadExpiry(expiry);
        if (uint64(day) != expiry / DAY) revert DayMismatch(day, expiry);
        uint64 windowStart = expiry - DAY;
        uint64 windowEnd = windowStart + windowSec;
        if (block.timestamp < windowStart || block.timestamp >= windowEnd) {
            revert OutsideWindow(block.timestamp, windowStart, windowEnd);
        }
        if (expiry <= lastExpiry[underlying]) revert ExpiryNotIncreasing(expiry, lastExpiry[underlying]);
        if (outcome > CoreWriterLib.MAX_OUTCOME) revert OutcomeOutOfRange(outcome);
        if (outcomeUsed[outcome]) revert OutcomeAlreadyUsed(outcome);

        outcomeUsed[outcome] = true;
        lastExpiry[underlying] = expiry;
        _markets[day][underlying] = Market(outcome, expiry);
        emit MarketRegistered(day, underlying, outcome, expiry, msg.sender);
    }

    /// @notice Registered market for (day, underlying); `expiry == 0` means not registered.
    function marketOf(uint32 day, uint8 underlying) external view returns (uint32 outcome, uint64 expiry) {
        Market memory m = _markets[day][underlying];
        return (m.outcome, m.expiry);
    }

    function freeze(bool frozen_) external onlyOwner {
        frozen = frozen_;
        emit Frozen(frozen_);
    }

    function setRegistrar(address registrar_) external onlyOwner {
        _setRegistrar(registrar_);
    }

    function setWindow(uint32 windowSec_) external onlyOwner {
        _setWindow(windowSec_);
    }

    function renounceOwnership() public pure override {
        revert RenounceDisabled();
    }

    function _setRegistrar(address registrar_) internal {
        registrar = registrar_;
        emit RegistrarSet(registrar_);
    }

    function _setWindow(uint32 windowSec_) internal {
        if (windowSec_ == 0 || windowSec_ > MAX_WINDOW_SEC) revert BadWindow(windowSec_);
        windowSec = windowSec_;
        emit WindowSet(windowSec_);
    }
}
