// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {StreakStatus} from "kyma-shared/KymaShared.sol";
import {KymaMarket} from "../src/KymaMarket.sol";
import {KymaStreaks} from "../src/KymaStreaks.sol";
import {ElysiumBase} from "./utils/ElysiumBase.sol";

contract KymaMarketTest is ElysiumBase {
    event Bought(
        uint256 indexed listingId, uint256 indexed tokenId, address indexed buyer, address seller, uint256 price6, uint256 fee6
    );

    function setUp() public override {
        super.setUp();
        _mint(alice, 1);
        _update(_upd(1, 2, StreakStatus.Live, 0, 19.8e6));
        vm.prank(alice);
        streaks.setApprovalForAll(address(market), true);
    }

    function _list(uint256 price6) internal returns (uint256 id) {
        vm.prank(alice);
        id = market.list(1, price6, uint64(block.timestamp + 1 days));
    }

    function test_listAndBuy() public {
        uint256 id = _list(40e6);
        KymaMarket.Listing memory l = market.listingOf(id);
        assertEq(l.seller, alice);
        assertEq(l.tokenId, 1);
        assertEq(l.price6, 40e6);
        assertEq(l.nonce, 2);
        assertEq(l.feeBps, 50);
        assertTrue(l.active);
        assertTrue(market.isValid(id));

        vm.expectEmit(true, true, true, true, address(market));
        emit Bought(id, 1, bob, alice, 40e6, 0.2e6);
        vm.prank(bob);
        market.buy(id, 2);
        assertEq(streaks.ownerOf(1), bob);
        assertEq(usdc.balanceOf(treasury), 0.2e6);
        assertEq(usdc.balanceOf(alice), 10_000e6 + 39.8e6);
        assertEq(usdc.balanceOf(bob), 10_000e6 - 40e6);
        assertFalse(market.isValid(id));
        vm.prank(carol);
        vm.expectRevert(KymaMarket.ListingInactive.selector);
        market.buy(id, 2);
    }

    function test_listChecks() public {
        vm.prank(bob);
        vm.expectRevert(KymaMarket.NotOwner.selector);
        market.list(1, 40e6, uint64(block.timestamp + 1));

        _mint(bob, 2);
        vm.prank(bob);
        vm.expectRevert(KymaMarket.NotApproved.selector);
        market.list(2, 40e6, uint64(block.timestamp + 1));
        vm.prank(bob);
        streaks.approve(address(market), 2);
        vm.prank(bob);
        market.list(2, 40e6, uint64(block.timestamp + 1)); // single-token approval is enough

        vm.startPrank(alice);
        vm.expectRevert(KymaMarket.BadPrice.selector);
        market.list(1, 0, uint64(block.timestamp + 1));
        vm.expectRevert(KymaMarket.BadExpiry.selector);
        market.list(1, 40e6, uint64(block.timestamp));
        vm.stopPrank();

        _update(_upd(1, 3, StreakStatus.Busted, 0, 0));
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(KymaMarket.NotListable.selector, StreakStatus.Busted));
        market.list(1, 40e6, uint64(block.timestamp + 1));
    }

    /// @notice Any mirror update after listing voids it; the buyer also pins the nonce they saw.
    function test_nonceInvalidation() public {
        uint256 id = _list(40e6);
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(KymaMarket.NonceChanged.selector, 2, 2, 1));
        market.buy(id, 1);

        _update(_upd(1, 3, StreakStatus.Rolling, 1, 30e6));
        assertFalse(market.isValid(id));
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(KymaMarket.NonceChanged.selector, 3, 2, 2));
        market.buy(id, 2);
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(KymaMarket.NonceChanged.selector, 3, 2, 3));
        market.buy(id, 3);

        // a fresh listing at the new state works
        uint256 id2 = _list(60e6);
        vm.prank(bob);
        market.buy(id2, 3);
        assertEq(streaks.ownerOf(1), bob);
    }

    function test_settleVoidsListingButPaidIsListable() public {
        uint256 id = _list(40e6);
        _settle(1, 30e6, 0);
        assertFalse(market.isValid(id));
        vm.prank(bob);
        vm.expectRevert(abi.encodeWithSelector(KymaMarket.NonceChanged.selector, 3, 2, 2));
        market.buy(id, 2);
        // a Paid claim can be sold at its new nonce
        uint256 id2 = _list(29e6);
        vm.prank(bob);
        market.buy(id2, 3);
        _arrive(30e6);
        vm.prank(bob);
        streaks.redeem(1);
        assertEq(usdc.balanceOf(bob), 10_000e6 - 29e6 + 30e6);
        // the old listing of a redeemed token stays void
        assertFalse(market.isValid(id2));
    }

    function test_sellerMovedToken() public {
        uint256 id = _list(40e6);
        vm.prank(alice);
        streaks.transferFrom(alice, carol, 1);
        assertFalse(market.isValid(id));
        vm.prank(bob);
        vm.expectRevert(KymaMarket.SellerNotOwner.selector);
        market.buy(id, 2);
    }

    function test_expiredListing() public {
        uint256 id = _list(40e6);
        vm.warp(block.timestamp + 1 days + 1);
        assertFalse(market.isValid(id));
        vm.prank(bob);
        vm.expectRevert(KymaMarket.ListingExpired.selector);
        market.buy(id, 2);
    }

    function test_cancel() public {
        uint256 id = _list(40e6);
        vm.prank(bob);
        vm.expectRevert(KymaMarket.NotSeller.selector);
        market.cancel(id);
        vm.prank(alice);
        market.cancel(id);
        assertFalse(market.isValid(id));
        vm.prank(bob);
        vm.expectRevert(KymaMarket.ListingInactive.selector);
        market.buy(id, 2);
        vm.prank(alice);
        vm.expectRevert(KymaMarket.ListingInactive.selector);
        market.cancel(id);
    }

    function test_feeSnapshottedAtListing() public {
        uint256 id = _list(100e6);
        vm.prank(admin);
        market.setMarketFee(200);
        vm.prank(bob);
        market.buy(id, 2);
        assertEq(usdc.balanceOf(treasury), 0.5e6);

        vm.prank(bob);
        streaks.setApprovalForAll(address(market), true);
        vm.prank(bob);
        uint256 id2 = market.list(1, 100e6, uint64(block.timestamp + 1));
        vm.prank(carol);
        market.buy(id2, 2);
        assertEq(usdc.balanceOf(treasury), 0.5e6 + 2e6);
    }

    function test_zeroFee() public {
        vm.prank(admin);
        market.setMarketFee(0);
        uint256 id = _list(10e6);
        vm.prank(bob);
        market.buy(id, 2);
        assertEq(usdc.balanceOf(treasury), 0);
        assertEq(usdc.balanceOf(alice), 10_000e6 + 10e6);
    }

    function test_adminBounds() public {
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, alice));
        market.setMarketFee(10);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, alice));
        market.setTreasury(alice);
        vm.startPrank(admin);
        vm.expectRevert(KymaMarket.BadFee.selector);
        market.setMarketFee(201);
        vm.expectRevert(KymaMarket.ZeroAddress.selector);
        market.setTreasury(address(0));
        vm.expectRevert(KymaMarket.RenounceDisabled.selector);
        market.renounceOwnership();
        market.setTreasury(carol);
        vm.stopPrank();
        assertEq(market.treasury(), carol);
        vm.expectRevert(KymaMarket.BadFee.selector);
        new KymaMarket(streaks, IERC20(address(usdc)), treasury, 201, admin);
        vm.expectRevert(KymaMarket.ZeroAddress.selector);
        new KymaMarket(KymaStreaks(address(0)), IERC20(address(usdc)), treasury, 50, admin);
    }

    function test_buyerNeedsFunds() public {
        uint256 id = _list(40e6);
        address poor = makeAddr("poor");
        vm.prank(poor);
        vm.expectRevert();
        market.buy(id, 2);
        assertEq(streaks.ownerOf(1), alice);
        assertTrue(market.isValid(id));
    }

    function test_isValidFalseForBurnedToken() public {
        uint256 id = _list(40e6);
        _settle(1, 1e6, 0);
        _arrive(1e6);
        vm.prank(alice);
        streaks.redeem(1);
        assertFalse(market.isValid(id));
        vm.prank(bob);
        vm.expectRevert();
        market.buy(id, 3);
    }
}
