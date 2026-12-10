// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Ownable, Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import {Clones} from "@openzeppelin/contracts/proxy/Clones.sol";

import {StreakStatus, StreakUpdate, IKymaStreaksMessages, MAX_STREAK_LEGS} from "kyma-shared/KymaShared.sol";
import {Leg, Params, LegState, Streak, LegPacking, IKymaVault} from "./KymaTypes.sol";
import {IInbox, IGatewayRouter} from "./interfaces/IArbitrum.sol";
import {ICoreWriter, ICoreDepositWallet} from "./interfaces/IHyperCore.sol";
import {CoreWriterLib} from "./lib/CoreWriterLib.sol";
import {HyperCoreRead} from "./lib/HyperCoreRead.sol";
import {StreakMath} from "./lib/StreakMath.sol";
import {StreakLogic} from "./lib/StreakLogic.sol";
import {ElysiumBridgeLib} from "./lib/ElysiumBridgeLib.sol";
import {StreakAccount} from "./StreakAccount.sol";
import {OutcomeRegistry} from "./OutcomeRegistry.sol";

/// @title KymaVault
/// @notice Entry and accounting for Kyma streaks on HyperEVM (chain 999). Immutable, no proxy.
/// Every streak lives on its own StreakAccount clone (own HyperCore account, no private key). All lifecycle
/// functions are permissionless; the contract checks the rules. The admin cannot move streak money: the only
/// USDC routes are payer -> vault -> streak clone -> HyperCore, HyperCore -> clone -> vault -> canonical gateway
/// -> KymaStreaks on Elysium, and accrued open fees -> treasury.
/// @dev Units in names: *6 USDC 1e6, *8 HyperCore 1e8 (px8, shares8, sz8), bps 10_000.
/// The leg state machine (enterLeg / confirmLeg / settleLeg / markOutOfBounds) runs in the linked StreakLogic
/// library by DELEGATECALL; its events and errors are declared in IKymaVault.
contract KymaVault is IKymaVault, Ownable2Step, ReentrancyGuard {
    using SafeERC20 for IERC20;

    // ---------------------------------------------------------------- constants

    uint256 public constant BPS = 10_000;
    uint256 public constant CORE_TO_EVM = 100; // 1e8 -> 1e6
    uint256 public constant ACTIVATION_FEE6 = 1_000_000; // new HyperCore account pays 1 USDC on first inbound transfer
    uint256 public constant MAX_PUSH = 32;
    uint256 public constant WITHDRAW_RETRY_DELAY = 1 hours;

    // hard bounds for setParams (brief §4.1, packages/core BOUNDS)
    uint16 public constant MAX_OPEN_FEE_BPS = 200;
    uint16 public constant MAX_SLIP_BPS = 500;
    uint64 public constant MAX_LEG_PX8_CEIL = 95_000_000;
    uint64 public constant MIN_LEG_PX8_FLOOR = 1_000_000;
    uint32 public constant MAX_ROLL_WINDOW_SEC = 180 minutes;
    uint8 public constant MAX_ROLL_SLICES = 24;
    uint32 public constant MAX_MIN_TTE_SEC = 12 hours;
    uint32 public constant MAX_CONFIRM_DELAY_SEC = 10 minutes;
    uint64 public constant MAX_LOT8 = 10_000_000_000;
    uint64 public constant MAX_RETRY_GAS_LIMIT = 30_000_000;
    uint64 public constant MAX_RETRY_GAS_PER_UPDATE = 2_000_000;
    uint128 public constant MAX_RETRY_FEE_PER_GAS = 1_000 gwei;
    /// HyperCore rejects orders under 10 USDC (size x price). A slice of at least 11 USDC stays above it after the
    /// size is floored to whole shares at a limit price of at most 0.95.
    uint128 public constant MIN_SLICE_FLOOR6 = 11_000_000;

    // ---------------------------------------------------------------- immutables and storage

    IERC20 public immutable usdc;
    ICoreDepositWallet public immutable coreDepositWallet;
    ICoreWriter public immutable coreWriter;
    IInbox public immutable inbox;
    IGatewayRouter public immutable gatewayRouter;
    OutcomeRegistry public immutable registry;
    address public immutable accountImpl;

    address public kymaStreaks; // Elysium, set once by initialize
    address public treasury;
    bool public pausedOpens;
    bool public pausedAll;

    uint64 public retryGasLimit;
    uint64 public retryGasPerUpdate;
    uint128 public retryMaxFeePerGas;

    Params internal _params;
    mapping(uint8 underlying => bool) public underlyingAllowed;

    uint256 public nextStreakId = 1;
    uint256 public tvl6; // sum of stakes of streaks not yet Paid
    uint256 public activeStreaks; // streaks not yet Paid
    uint256 public feesAccrued6; // open fees + activation top-ups - activations paid - withdrawn
    uint256 public cumBridged6; // USDC sent to KymaStreaks through the gateway, cumulative

    address[] internal _freeAccounts;
    mapping(uint256 => Streak) internal _streaks;
    mapping(uint256 => LegState[5]) internal _legs;

    // ---------------------------------------------------------------- constructor / admin

    constructor(
        address admin,
        IERC20 usdc_,
        ICoreDepositWallet coreDepositWallet_,
        ICoreWriter coreWriter_,
        IInbox inbox_,
        IGatewayRouter gatewayRouter_,
        OutcomeRegistry registry_,
        address treasury_,
        Params memory params_,
        uint8[] memory underlyings,
        uint64 retryGasLimit_,
        uint64 retryGasPerUpdate_,
        uint128 retryMaxFeePerGas_
    ) Ownable(admin) {
        if (
            address(usdc_) == address(0) || address(coreDepositWallet_) == address(0)
                || address(coreWriter_) == address(0) || address(inbox_) == address(0)
                || address(gatewayRouter_) == address(0) || address(registry_) == address(0)
        ) revert ZeroAddress();
        usdc = usdc_;
        coreDepositWallet = coreDepositWallet_;
        coreWriter = coreWriter_;
        inbox = inbox_;
        gatewayRouter = gatewayRouter_;
        registry = registry_;
        accountImpl = address(new StreakAccount(address(this), usdc_, coreDepositWallet_, coreWriter_));
        _setTreasury(treasury_);
        _setParams(params_);
        _setRetryableGas(retryGasLimit_, retryGasPerUpdate_, retryMaxFeePerGas_);
        for (uint256 i = 0; i < underlyings.length; i++) {
            underlyingAllowed[underlyings[i]] = true;
            emit UnderlyingSet(underlyings[i], true);
        }
    }

    /// @notice Gas tank for retryables (HYPE). Anyone can top up.
    receive() external payable {
        emit GasTankFunded(msg.sender, msg.value);
    }

    /// @notice Set the Elysium KymaStreaks address once. Inbox, gateway, USDC, CoreWriter are immutable.
    function initialize(address kymaStreaks_) external onlyOwner {
        if (kymaStreaks != address(0)) revert AlreadyInitialized();
        if (kymaStreaks_ == address(0)) revert ZeroAddress();
        kymaStreaks = kymaStreaks_;
        emit Initialized(kymaStreaks_);
    }

    function pauseOpens(bool paused) external onlyOwner {
        pausedOpens = paused;
        emit PausedOpens(paused);
    }

    /// @notice Stops opens and leg entries. Confirm, settle, close, payout and updates keep working.
    function pauseAll(bool paused) external onlyOwner {
        pausedAll = paused;
        emit PausedAll(paused);
    }

    function setUnderlying(uint8 underlying, bool allowed) external onlyOwner {
        underlyingAllowed[underlying] = allowed;
        emit UnderlyingSet(underlying, allowed);
    }

    function setParams(Params calldata p) external onlyOwner {
        _setParams(p);
    }

    function setRetryableGas(uint64 gasLimit, uint64 gasPerUpdate, uint128 maxFeePerGas) external onlyOwner {
        _setRetryableGas(gasLimit, gasPerUpdate, maxFeePerGas);
    }

    function setTreasury(address treasury_) external onlyOwner {
        _setTreasury(treasury_);
    }

    /// @notice Withdraw accrued open fees, only to the treasury, only up to `feesAccrued6`.
    function withdrawFees(address to, uint256 amount6) external onlyOwner nonReentrant {
        if (to != treasury) revert NotTreasury(to);
        if (amount6 > feesAccrued6) revert FeesExceeded(amount6, feesAccrued6);
        feesAccrued6 -= amount6;
        usdc.safeTransfer(to, amount6);
        emit FeesWithdrawn(to, amount6);
    }

    /// @notice Top up the budget that pays the 1 USDC activation of new streak accounts. Anyone can call. Open fees
    /// also land in this budget; when it is empty, a streak that needs a new account pays the 1 USDC itself.
    function fundActivation(uint256 amount6) external nonReentrant {
        feesAccrued6 += amount6;
        usdc.safeTransferFrom(msg.sender, address(this), amount6);
        emit ActivationFunded(msg.sender, amount6);
    }

    function renounceOwnership() public pure override {
        revert RenounceDisabled();
    }

    // ---------------------------------------------------------------- open

    /// @notice Open a streak with USDC from the caller. The token is minted to `elysiumRecipient` on Elysium.
    function open(Leg[] calldata legs, uint16 bankBps, uint256 stake6, address elysiumRecipient)
        external
        nonReentrant
        returns (uint256 streakId)
    {
        return _open(elysiumRecipient, legs, bankBps, stake6);
    }

    /// @notice Same as `open` for Relay destination calls: pulls `stake6` from msg.sender, token to `owner`.
    function openFor(address owner, Leg[] calldata legs, uint16 bankBps, uint256 stake6)
        external
        nonReentrant
        returns (uint256 streakId)
    {
        return _open(owner, legs, bankBps, stake6);
    }

    function _open(address owner, Leg[] calldata legs, uint16 bankBps, uint256 stake6)
        internal
        returns (uint256 streakId)
    {
        if (kymaStreaks == address(0)) revert NotInitialized();
        if (pausedOpens || pausedAll) revert OpensArePaused();
        if (owner == address(0)) revert ZeroAddress();
        uint256 n = legs.length;
        if (n < 2 || n > MAX_STREAK_LEGS) revert BadLegCount(n);
        uint256 legsPacked;
        for (uint256 i = 0; i < n; i++) {
            Leg calldata leg = legs[i];
            if (!underlyingAllowed[leg.underlying]) revert UnderlyingNotAllowed(leg.underlying);
            if (leg.side > 1) revert BadSide(leg.side);
            legsPacked |= ((uint256(leg.underlying) << 8) | leg.side) << (16 * i);
        }
        if (bankBps != 0 && bankBps != 2_500 && bankBps != 5_000) revert BadBank(bankBps);
        Params storage p = _params;
        if (stake6 < p.minStake6 || stake6 > p.maxStake6) revert StakeOutOfBounds(stake6);
        if (tvl6 + stake6 > p.tvlCap6) revert TvlCapReached();
        if (activeStreaks >= p.maxActiveStreaks) revert TooManyActive();
        if (address(this).balance < p.gasTankMin) revert GasTankLow(address(this).balance, p.gasTankMin);

        uint256 fee6 = StreakMath.openFee6(stake6, p.openFeeBps);
        feesAccrued6 += fee6;
        uint256 deposit6 = stake6 - fee6;
        // a new HyperCore account costs 1 USDC on its first deposit; recycled accounts cost nothing
        uint256 value6 = deposit6;
        (address account, bool fresh) = _takeAccount();
        if (fresh) {
            if (feesAccrued6 >= ACTIVATION_FEE6) {
                // paid from the activation budget (open fees + top-ups)
                feesAccrued6 -= ACTIVATION_FEE6;
                deposit6 += ACTIVATION_FEE6;
            } else {
                // budget empty: the streak pays it, so opens never stop
                if (deposit6 <= ACTIVATION_FEE6) revert StakeOutOfBounds(stake6);
                value6 -= ACTIVATION_FEE6;
                fee6 += ACTIVATION_FEE6;
            }
        }
        (uint256 capital6, uint256 banked6,) = StreakMath.capToBank(value6, 0, p.maxLegValue6);

        streakId = nextStreakId++;
        Streak storage s = _streaks[streakId];
        s.owner = owner;
        s.status = StreakStatus.Pending;
        s.nLegs = uint8(n);
        s.bankBps = bankBps;
        s.account = account;
        s.legsPacked = uint80(legsPacked);
        s.openTime = uint64(block.timestamp);
        s.stake6 = uint128(stake6);
        s.fee6 = uint128(fee6);
        s.capital6 = uint128(capital6);
        s.banked6 = uint128(banked6);
        s.value6 = uint128(capital6 + banked6);
        tvl6 += stake6;
        activeStreaks += 1;

        usdc.safeTransferFrom(msg.sender, address(this), stake6);
        usdc.safeTransfer(account, deposit6);
        StreakAccount(account).depositToCore(deposit6);

        uint256 ticket = _sendMessage(
            abi.encodeCall(
                IKymaStreaksMessages.mint,
                (owner, streakId, legsPacked, uint8(n), stake6, bankBps, account, capital6 + banked6)
            ),
            retryGasLimit
        );
        emit StreakOpened(
            streakId,
            owner,
            msg.sender,
            account,
            legsPacked,
            uint8(n),
            bankBps,
            stake6,
            fee6,
            capital6,
            banked6,
            fresh,
            ticket
        );
    }

    function _takeAccount() internal returns (address account, bool fresh) {
        uint256 len = _freeAccounts.length;
        if (len > 0) {
            account = _freeAccounts[len - 1];
            _freeAccounts.pop();
            return (account, false);
        }
        account = Clones.clone(accountImpl);
        emit AccountCreated(account);
        return (account, true);
    }

    // ---------------------------------------------------------------- legs (StreakLogic)

    /// @notice Send slice `slice` of the current leg as an IOC buy. Permissionless.
    /// Leg 1: within one roll window after the open while `expiry - now >= minTimeToExpiry` (today's market); if it
    /// could not start then (evening: price out of bounds, too close to expiry), in the next roll window like every
    /// other leg. Legs 2+: inside the roll window that starts at the previous leg's expiry. In a roll window slice k
    /// is not sent before `windowStart + k * window / slices`. Limit price is computed on
    /// chain from the BBO ask: `min(ask * (1 + slip), maxLegPx)`, 5 significant figures; reverts if the ask is
    /// outside `[minLegPx, maxLegPx]`.
    function enterLeg(uint256 streakId, uint8 slice) external nonReentrant {
        if (pausedAll) revert AllArePaused();
        if (registry.frozen()) revert RegistryIsFrozen();
        StreakLogic.enterLeg(_existing(streakId), _legs[streakId], _params, registry, streakId, slice);
    }

    /// @notice Record the fill of the current leg from the account's HyperCore balances. Permissionless.
    /// Interim before the entry ends; final after all slices or the entry end (and `confirmDelaySec` after
    /// the last slice): Live, Closing (fill below MIN_FILL) or Closed (no shares).
    function confirmLeg(uint256 streakId) external nonReentrant {
        StreakLogic.confirmLeg(_existing(streakId), _legs[streakId], _params, streakId);
    }

    /// @notice After expiry, once HyperCore settled the leg (outcome balance 0): book the payout and roll to the
    /// next leg, or finish (Won / Busted / Closed). Permissionless.
    function settleLeg(uint256 streakId) external nonReentrant {
        StreakLogic.settleLeg(_existing(streakId), _legs[streakId], _params, streakId);
    }

    /// @notice Close a streak whose leg could not be entered: Pending past the first roll window after open, or
    /// Rolling with no slice sent by the end of its roll window (price out of bounds, pause, no registry entry).
    /// Nothing was bought, so it is Closed and immediately payable. Permissionless.
    function markOutOfBounds(uint256 streakId) external nonReentrant {
        StreakLogic.markOutOfBounds(_existing(streakId), _legs[streakId], _params, streakId);
    }

    // ---------------------------------------------------------------- payout

    /// @notice Pay finished streaks (Won / Busted / Closed) to their token on Elysium. Two steps per streak:
    /// A) the account spot-sends its HyperCore USDC (rounded down to x100) to the system address;
    /// B) in a later block, once the EVM USDC arrived: account -> vault -> gateway -> KymaStreaks, plus a
    /// `settle` retryable. Streaks that are not ready are skipped. Permissionless.
    function payout(uint256[] calldata streakIds) external nonReentrant {
        for (uint256 i = 0; i < streakIds.length; i++) {
            _payoutOne(streakIds[i]);
        }
    }

    function _payoutOne(uint256 streakId) internal {
        Streak storage s = _streaks[streakId];
        StreakStatus st = s.status;
        if (st != StreakStatus.Won && st != StreakStatus.Busted && st != StreakStatus.Closed) return;
        address account = s.account;

        if (s.withdrawRequested8 == 0) {
            uint64 amount8 = HyperCoreRead.spotAvailable(account, CoreWriterLib.USDC_CORE_TOKEN);
            amount8 -= amount8 % uint64(CORE_TO_EVM);
            if (amount8 == 0) {
                _markPaid(streakId, s, 0);
                return;
            }
            s.withdrawRequested8 = amount8;
            s.withdrawRequestedAt = uint64(block.timestamp);
            s.withdrawBlock = uint64(block.number);
            StreakAccount(account).withdrawToEvm(amount8);
            emit WithdrawRequested(streakId, account, amount8);
            return;
        }

        if (block.number <= s.withdrawBlock) return;
        uint256 have6 = usdc.balanceOf(account);
        if (have6 < s.withdrawRequested8 / CORE_TO_EVM) {
            // The spot send never executed (HyperCore still holds the amount long after the request): resend
            // after a delay. A successful send debits HyperCore within seconds, so this cannot withdraw twice.
            if (
                have6 == 0 && block.timestamp >= uint256(s.withdrawRequestedAt) + WITHDRAW_RETRY_DELAY
                    && HyperCoreRead.spotAvailable(account, CoreWriterLib.USDC_CORE_TOKEN) >= s.withdrawRequested8
            ) {
                s.withdrawRequestedAt = uint64(block.timestamp);
                s.withdrawBlock = uint64(block.number);
                StreakAccount(account).withdrawToEvm(s.withdrawRequested8);
                emit WithdrawRequested(streakId, account, s.withdrawRequested8);
            }
            return;
        }
        _markPaid(streakId, s, StreakAccount(account).sweepToVault());
    }

    function _markPaid(uint256 streakId, Streak storage s, uint256 amount6) internal {
        uint256 cum6 = cumBridged6 + amount6;
        cumBridged6 = cum6;
        s.payout6 = uint128(amount6);
        s.status = StreakStatus.Paid;
        uint64 nonce = s.updateNonce + 1;
        s.updateNonce = nonce;
        s.pushedNonce = nonce;
        tvl6 -= s.stake6;
        activeStreaks -= 1;
        _maybeRecycle(streakId, s);

        if (amount6 > 0) {
            ElysiumBridgeLib.bridgeToken(
                gatewayRouter, inbox, usdc, kymaStreaks, amount6, retryGasLimit, retryMaxFeePerGas
            );
        }
        uint256 ticket = _sendMessage(
            abi.encodeCall(IKymaStreaksMessages.settle, (streakId, amount6, cum6, nonce)), retryGasLimit
        );
        emit StatusChanged(streakId, StreakStatus.Paid, nonce, s.capital6, s.banked6, s.value6);
        emit StreakPaid(streakId, s.owner, amount6, cum6, ticket);
    }

    /// @dev The account goes back to the pool only when HyperCore holds < 1e-6 USDC and no outcome shares of its
    /// last leg, and no EVM USDC is left on it.
    function _maybeRecycle(uint256 streakId, Streak storage s) internal {
        address account = s.account;
        if (usdc.balanceOf(account) != 0) return;
        if (HyperCoreRead.spotBalance(account, CoreWriterLib.USDC_CORE_TOKEN).total >= CORE_TO_EVM) return;
        LegState storage L = _legs[streakId][s.currentLeg];
        if (L.expiry != 0) {
            uint32 asset = CoreWriterLib.outcomeAsset(L.outcome, LegPacking.sideOf(s.legsPacked, s.currentLeg));
            if (HyperCoreRead.spotBalance(account, asset).total != 0) return;
        }
        _freeAccounts.push(account);
        emit AccountRecycled(account, streakId);
    }

    // ---------------------------------------------------------------- Elysium mirror

    /// @notice One retryable `KymaStreaks.update` for every listed streak whose state changed since its last push.
    /// Reverts if nothing changed, so repeated calls cannot drain the gas tank. Permissionless.
    function pushUpdates(uint256[] calldata streakIds) external nonReentrant {
        uint256 len = streakIds.length;
        if (len > MAX_PUSH) revert TooMany(len);
        StreakUpdate[] memory ups = new StreakUpdate[](len);
        uint256 count;
        for (uint256 i = 0; i < len; i++) {
            uint256 id = streakIds[i];
            Streak storage s = _streaks[id];
            if (s.owner == address(0) || s.status == StreakStatus.Paid || s.updateNonce <= s.pushedNonce) continue;
            s.pushedNonce = s.updateNonce;
            ups[count++] = _buildUpdate(id);
        }
        if (count == 0) revert NothingToPush();
        assembly {
            mstore(ups, count)
        }
        uint256 ticket = _sendMessage(
            abi.encodeCall(IKymaStreaksMessages.update, (ups)), uint256(retryGasLimit) + count * retryGasPerUpdate
        );
        emit UpdatesPushed(ticket, count);
    }

    // ---------------------------------------------------------------- views

    function params() external view returns (Params memory) {
        return _params;
    }

    function getStreak(uint256 streakId) external view returns (Streak memory) {
        return _streaks[streakId];
    }

    function getLegs(uint256 streakId) external view returns (LegState[5] memory) {
        return _legs[streakId];
    }

    function buildUpdate(uint256 streakId) external view returns (StreakUpdate memory) {
        return _buildUpdate(streakId);
    }

    function freeAccounts() external view returns (address[] memory) {
        return _freeAccounts;
    }

    /// @notice Daily market of the current leg: stored once the leg started, else the registry entry for now.
    function currentMarket(uint256 streakId) external view returns (uint32 outcome, uint64 expiry, uint32 asset) {
        Streak storage s = _streaks[streakId];
        uint8 leg = s.currentLeg;
        LegState storage L = _legs[streakId][leg];
        (uint8 underlying, uint8 side) = LegPacking.legOf(s.legsPacked, leg);
        if (L.expiry != 0) {
            (outcome, expiry) = (L.outcome, L.expiry);
        } else {
            uint64 t = uint64(block.timestamp);
            // leg 1 past its first window after the open waits for the next roll: that day's market
            if (leg == 0 && t >= s.openTime + _params.rollWindowSec) {
                uint64 roll = uint64(StreakLogic.nextSettleTime(s.openTime));
                if (t < roll) t = roll;
            }
            (outcome, expiry) = registry.marketOf(StreakLogic.targetDay(t), underlying);
        }
        if (expiry != 0) asset = CoreWriterLib.outcomeAsset(outcome, side);
    }

    // ---------------------------------------------------------------- internals

    function _existing(uint256 streakId) internal view returns (Streak storage s) {
        s = _streaks[streakId];
        if (s.owner == address(0)) revert UnknownStreak(streakId);
    }

    function _buildUpdate(uint256 streakId) internal view returns (StreakUpdate memory u) {
        Streak storage s = _streaks[streakId];
        u.streakId = streakId;
        u.nonce = s.updateNonce;
        u.status = s.status;
        u.currentLeg = s.currentLeg;
        LegState[5] storage legs = _legs[streakId];
        for (uint256 i = 0; i < MAX_STREAK_LEGS; i++) {
            LegState storage L = legs[i];
            u.results[i] = L.result;
            u.px8s[i] = L.px8;
            u.shares8s[i] = L.shares8;
            u.outcomes[i] = L.outcome;
            u.expiries[i] = L.expiry;
        }
        u.value6 = s.value6;
        u.banked6 = s.banked6;
    }

    function _sendMessage(bytes memory data, uint256 gasLimit) internal returns (uint256 ticket) {
        (ticket,) = ElysiumBridgeLib.sendRetryable(
            inbox, kymaStreaks, data, gasLimit, retryMaxFeePerGas, treasury, address(this)
        );
    }

    function _setParams(Params memory p) internal {
        if (p.openFeeBps > MAX_OPEN_FEE_BPS) revert BadParams(0);
        if (p.slipBps > MAX_SLIP_BPS) revert BadParams(1);
        if (p.minFillBps > BPS) revert BadParams(2);
        if (p.rollSlices == 0 || p.rollSlices > MAX_ROLL_SLICES) revert BadParams(3);
        if (p.rollWindowSec == 0 || p.rollWindowSec > MAX_ROLL_WINDOW_SEC) revert BadParams(4);
        if (p.minTimeToExpirySec > MAX_MIN_TTE_SEC) revert BadParams(5);
        if (p.confirmDelaySec > MAX_CONFIRM_DELAY_SEC) revert BadParams(6);
        if (p.minLegPx8 < MIN_LEG_PX8_FLOOR || p.maxLegPx8 > MAX_LEG_PX8_CEIL || p.minLegPx8 >= p.maxLegPx8) {
            revert BadParams(7);
        }
        if (p.lot8 == 0 || p.lot8 > MAX_LOT8) revert BadParams(8);
        if (p.minStake6 == 0 || p.minStake6 > p.maxStake6) revert BadParams(9);
        // every slice must clear HyperCore's 10 USDC minimum order, and the smallest stake must still buy leg 1
        // after the largest open fee and a 1 USDC account activation
        if (p.minSliceValue6 < MIN_SLICE_FLOOR6) revert BadParams(10);
        if ((uint256(p.minStake6) * (BPS - MAX_OPEN_FEE_BPS)) / BPS < uint256(p.minSliceValue6) + ACTIVATION_FEE6) {
            revert BadParams(11);
        }
        _params = p;
        emit ParamsSet(p);
    }

    function _setRetryableGas(uint64 gasLimit, uint64 gasPerUpdate, uint128 maxFeePerGas) internal {
        if (gasLimit == 0 || gasLimit > MAX_RETRY_GAS_LIMIT) revert BadParams(20);
        if (gasPerUpdate > MAX_RETRY_GAS_PER_UPDATE) revert BadParams(21);
        if (maxFeePerGas == 0 || maxFeePerGas > MAX_RETRY_FEE_PER_GAS) revert BadParams(22);
        retryGasLimit = gasLimit;
        retryGasPerUpdate = gasPerUpdate;
        retryMaxFeePerGas = maxFeePerGas;
        emit RetryableGasSet(gasLimit, gasPerUpdate, maxFeePerGas);
    }

    function _setTreasury(address treasury_) internal {
        if (treasury_ == address(0)) revert ZeroAddress();
        treasury = treasury_;
        emit TreasurySet(treasury_);
    }
}
