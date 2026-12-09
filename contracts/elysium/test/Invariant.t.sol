// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {console} from "forge-std/console.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {StreakStatus, StreakUpdate, AddressAliasHelper} from "kyma-shared/KymaShared.sol";
import {KymaArt} from "../src/KymaArt.sol";
import {KymaStreaks} from "../src/KymaStreaks.sol";
import {KymaMarket} from "../src/KymaMarket.sol";
import {MockUSDC} from "./mocks/MockUSDC.sol";

/// @notice Drives KymaStreaks/KymaMarket the way the bridge does: messages from the vault alias (also replayed and
/// reordered), gateway deposits that finalise out of order, holders and strangers trying to redeem, market trades.
contract ElysiumHandler is Test {
    KymaStreaks public streaks;
    KymaMarket public market;
    MockUSDC public usdc;
    address public vaultAlias;
    address public admin;

    address[] public actors;
    uint256 public nextId = 1;
    uint256 public cum6;
    uint256 public delivered6;
    uint256[] internal _pending; // bridged on the vault side, not yet finalised on Elysium
    bytes[] internal _sent; // every message delivered so far (for replays)
    mapping(uint256 => uint64) public vaultNonce;
    mapping(uint256 => bool) public vaultSettled;

    // ghosts
    bool public nonHolderRedeemed;
    bool public replayChangedState;
    bool public overpaid;
    uint256 public nRedeemed;
    uint256 public nReplays;
    uint256 public nTrades;

    constructor(KymaStreaks s, KymaMarket m, MockUSDC u, address admin_) {
        streaks = s;
        market = m;
        usdc = u;
        admin = admin_;
        vaultAlias = s.vaultAlias();
        for (uint256 i = 0; i < 4; i++) {
            address a = makeAddr(string.concat("actor", vm.toString(i)));
            actors.push(a);
            u.mint(a, 1_000_000e6);
            vm.startPrank(a);
            u.approve(address(m), type(uint256).max);
            s.setApprovalForAll(address(m), true);
            vm.stopPrank();
        }
    }

    function pendingCount() external view returns (uint256) {
        return _pending.length;
    }

    function _actor(uint256 seed) internal view returns (address) {
        return actors[seed % actors.length];
    }

    function _id(uint256 seed) internal view returns (uint256) {
        return nextId == 1 ? 1 : (seed % (nextId - 1)) + 1;
    }

    function _deliver(bytes memory data) internal {
        vm.prank(vaultAlias);
        (bool ok,) = address(streaks).call(data);
        require(ok, "message reverted");
        _sent.push(data);
    }

    // ---------------------------------------------------------------- vault -> Elysium

    function mint(uint256 actorSeed, uint8 nLegs, uint256 stake6) external {
        uint256 id = nextId++;
        nLegs = uint8(bound(nLegs, 2, 5));
        stake6 = bound(stake6, 20e6, 50e6);
        _deliver(
            abi.encodeCall(
                streaks.mint, (_actor(actorSeed), id, 0x0101, nLegs, stake6, 0, address(0xACC1), (stake6 * 99) / 100)
            )
        );
    }

    function update(uint256 idSeed, uint8 status, uint256 value6) external {
        if (nextId == 1) return;
        uint256 id = _id(idSeed);
        if (vaultSettled[id]) return;
        StreakUpdate[] memory us = new StreakUpdate[](1);
        us[0].streakId = id;
        us[0].nonce = ++vaultNonce[id];
        us[0].status = StreakStatus(bound(status, 1, 6));
        us[0].value6 = bound(value6, 0, 1_000e6);
        _deliver(abi.encodeCall(streaks.update, (us)));
    }

    /// @dev Vault payout step B: bridge `amount6` (deposit pending) and send settle with the new cumBridged6.
    function settle(uint256 idSeed, uint256 amount6) external {
        if (nextId == 1) return;
        uint256 id = _id(idSeed);
        if (vaultSettled[id]) return;
        vaultSettled[id] = true;
        amount6 = bound(amount6, 0, 1_000e6);
        if (amount6 > 0) {
            cum6 += amount6;
            _pending.push(amount6);
        }
        _deliver(abi.encodeCall(streaks.settle, (id, amount6, cum6, ++vaultNonce[id])));
    }

    /// @dev Gateway deposits finalise in any order.
    function arrive(uint256 seed) external {
        if (_pending.length == 0) return;
        uint256 k = seed % _pending.length;
        uint256 amount6 = _pending[k];
        _pending[k] = _pending[_pending.length - 1];
        _pending.pop();
        delivered6 += amount6;
        usdc.mint(address(streaks), amount6);
    }

    function replay(uint256 seed) external {
        if (_sent.length == 0) return;
        bytes memory data = _sent[seed % _sent.length];
        bytes32 before = _snapshot();
        vm.prank(vaultAlias);
        (bool ok,) = address(streaks).call(data);
        nReplays++;
        if (!ok || _snapshot() != before) replayChangedState = true;
    }

    // ---------------------------------------------------------------- users

    function redeem(uint256 actorSeed, uint256 idSeed) external {
        if (nextId == 1) return;
        uint256 id = _id(idSeed);
        (bool exists, bytes memory ret) = address(streaks).staticcall(abi.encodeCall(streaks.ownerOf, (id)));
        address holder = exists ? abi.decode(ret, (address)) : address(0);
        // mostly the holder, sometimes anyone else
        address who = (exists && actorSeed % 4 != 0) ? holder : _actor(actorSeed / 4);
        uint256 balBefore = usdc.balanceOf(address(streaks));
        uint256 owed6 = streaks.payoutOf(id).payout6;
        vm.prank(who);
        try streaks.redeem(id) {
            nRedeemed++;
            if (holder != who) nonHolderRedeemed = true;
            if (owed6 > balBefore) overpaid = true;
        } catch {}
    }

    function transfer(uint256 fromSeed, uint256 toSeed, uint256 idSeed) external {
        if (nextId == 1) return;
        uint256 id = _id(idSeed);
        address from = _actor(fromSeed);
        vm.prank(from);
        try streaks.transferFrom(from, _actor(toSeed), id) {} catch {}
    }

    function trade(uint256 sellerSeed, uint256 buyerSeed, uint256 idSeed, uint256 price6) external {
        if (nextId == 1) return;
        uint256 id = _id(idSeed);
        address seller = _actor(sellerSeed);
        price6 = bound(price6, 1, 10_000e6);
        vm.prank(seller);
        try market.list(id, price6, uint64(block.timestamp + 1 hours)) returns (uint256 listingId) {
            uint64 nonce = streaks.updateNonce(id);
            vm.prank(_actor(buyerSeed));
            try market.buy(listingId, nonce) {
                nTrades++;
            } catch {}
        } catch {}
    }

    /// @dev The admin of both contracts tries everything it can call.
    function adminChaos(uint256 op, uint256 x) external {
        vm.startPrank(admin);
        op = op % 3;
        if (op == 0) streaks.setArt(new KymaArt());
        else if (op == 1) market.setMarketFee(uint16(bound(x, 0, 200)));
        else market.setTreasury(_actor(x));
        vm.stopPrank();
    }

    function _snapshot() internal view returns (bytes32 h) {
        h = keccak256(abi.encode(streaks.totalSettled6(), streaks.totalRedeemed6(), usdc.balanceOf(address(streaks))));
        for (uint256 id = 1; id < nextId; id++) {
            (bool exists, bytes memory ret) = address(streaks).staticcall(abi.encodeCall(streaks.ownerOf, (id)));
            h = keccak256(
                abi.encode(
                    h,
                    exists ? abi.decode(ret, (address)) : address(0),
                    streaks.infoOf(id),
                    streaks.mirrorOf(id),
                    streaks.payoutOf(id)
                )
            );
        }
    }
}

contract ElysiumInvariantTest is Test {
    address internal constant VAULT = 0x00000000000000000000000000000000000ba017;
    ElysiumHandler internal handler;
    KymaStreaks internal streaks;
    MockUSDC internal usdc;

    function setUp() public {
        address admin = makeAddr("admin");
        usdc = new MockUSDC();
        streaks = new KymaStreaks(VAULT, IERC20(address(usdc)), new KymaArt(), admin);
        KymaMarket market = new KymaMarket(streaks, IERC20(address(usdc)), makeAddr("treasury"), 50, admin);
        handler = new ElysiumHandler(streaks, market, usdc, admin);
        targetContract(address(handler));
    }

    /// @notice Only the current holder of a token ever redeems it.
    function invariant_onlyHoldersRedeem() public view {
        assertFalse(handler.nonHolderRedeemed());
    }

    /// @notice Replaying any delivered message changes nothing.
    function invariant_replaysAreNoOps() public view {
        assertFalse(handler.replayChangedState());
    }

    /// @notice USDC in the contract is exactly what arrived minus what was redeemed; no redeem ever overdraws.
    function invariant_accounting() public view {
        assertEq(usdc.balanceOf(address(streaks)) + streaks.totalRedeemed6(), handler.delivered6());
        assertLe(streaks.totalRedeemed6(), streaks.totalSettled6());
        assertEq(streaks.totalSettled6(), handler.cum6());
        assertFalse(handler.overpaid());
    }

    /// @notice Once every bridged deposit has landed, every settled token still held is redeemable.
    function invariant_allRedeemableWhenNothingPending() public view {
        if (handler.pendingCount() != 0) return;
        for (uint256 id = 1; id < handler.nextId(); id++) {
            KymaStreaks.Payout memory p = streaks.payoutOf(id);
            if (!p.settled || p.redeemed) continue;
            assertTrue(streaks.redeemable(id));
        }
    }

    function afterInvariant() external view {
        console.log("redeems", handler.nRedeemed());
        console.log("replays", handler.nReplays());
        console.log("trades", handler.nTrades());
    }
}

/// @notice The handler paths the invariants rely on are reachable (redeem, trade, replay of every message kind).
contract ElysiumHandlerSmokeTest is Test {
    function test_handlerReachesRedeemTradeAndReplay() public {
        address admin = makeAddr("admin");
        MockUSDC usdc = new MockUSDC();
        KymaStreaks streaks =
            new KymaStreaks(0x00000000000000000000000000000000000ba017, IERC20(address(usdc)), new KymaArt(), admin);
        KymaMarket market = new KymaMarket(streaks, IERC20(address(usdc)), makeAddr("treasury"), 50, admin);
        ElysiumHandler h = new ElysiumHandler(streaks, market, usdc, admin);
        h.mint(0, 3, 20e6); // id 1 -> actor0
        h.update(0, 1, 19e6);
        h.trade(0, 1, 0, 25e6); // actor0 -> actor1
        assertEq(h.nTrades(), 1);
        h.settle(0, 30e6);
        h.arrive(0);
        for (uint256 i = 0; i < 3; i++) {
            h.replay(i); // mint, update, settle
        }
        assertFalse(h.replayChangedState());
        h.redeem(1, 0); // holder (actor1)
        assertEq(h.nRedeemed(), 1);
        assertFalse(h.nonHolderRedeemed());
        assertEq(usdc.balanceOf(address(streaks)), 0);
    }
}
