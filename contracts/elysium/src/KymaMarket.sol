// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Ownable, Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

import {StreakStatus} from "kyma-shared/KymaShared.sol";
import {KymaStreaks} from "./KymaStreaks.sol";

/// @title KymaMarket
/// @notice Fixed-price market for Kyma streak tokens on Elysium. The seller keeps the token until a sale (the
/// market needs approval). A listing is void if the owner changed, the streak's update nonce changed since listing
/// (buyer protection: `buy` takes `expectedUpdateNonce`), it expired, or the streak is Busted / Redeemed.
/// Fee `marketFeeBps` (snapshotted at listing) is taken from the seller's proceeds and sent to the treasury.
contract KymaMarket is Ownable2Step, ReentrancyGuard {
    using SafeERC20 for IERC20;

    uint16 public constant MAX_MARKET_FEE_BPS = 200;
    uint256 internal constant BPS = 10_000;

    struct Listing {
        address seller;
        uint64 expiry;
        uint16 feeBps;
        bool active;
        uint256 tokenId;
        uint256 price6;
        uint64 nonce; // KymaStreaks.updateNonce at listing
    }

    KymaStreaks public immutable streaks;
    IERC20 public immutable usdc;

    address public treasury;
    uint16 public marketFeeBps;
    uint256 public nextListingId = 1;
    mapping(uint256 => Listing) internal _listings;

    event Listed(
        uint256 indexed listingId,
        uint256 indexed tokenId,
        address indexed seller,
        uint256 price6,
        uint64 expiry,
        uint64 nonce,
        uint16 feeBps
    );
    event Bought(
        uint256 indexed listingId, uint256 indexed tokenId, address indexed buyer, address seller, uint256 price6, uint256 fee6
    );
    event Cancelled(uint256 indexed listingId, uint256 indexed tokenId);
    event MarketFeeSet(uint16 feeBps);
    event TreasurySet(address treasury);

    error NotOwner();
    error NotApproved();
    error BadPrice();
    error BadExpiry();
    error NotListable(StreakStatus status);
    error ListingInactive();
    error ListingExpired();
    error SellerNotOwner();
    error NonceChanged(uint64 current, uint64 listed, uint64 expected);
    error NotSeller();
    error BadFee();
    error ZeroAddress();
    error RenounceDisabled();

    constructor(KymaStreaks streaks_, IERC20 usdc_, address treasury_, uint16 feeBps_, address admin) Ownable(admin) {
        if (address(streaks_) == address(0) || address(usdc_) == address(0)) revert ZeroAddress();
        streaks = streaks_;
        usdc = usdc_;
        _setTreasury(treasury_);
        _setFee(feeBps_);
    }

    function list(uint256 tokenId, uint256 price6, uint64 expiry) external nonReentrant returns (uint256 listingId) {
        if (streaks.ownerOf(tokenId) != msg.sender) revert NotOwner();
        if (streaks.getApproved(tokenId) != address(this) && !streaks.isApprovedForAll(msg.sender, address(this))) {
            revert NotApproved();
        }
        if (price6 == 0) revert BadPrice();
        if (expiry <= block.timestamp) revert BadExpiry();
        StreakStatus st = streaks.statusOf(tokenId);
        if (!_listable(st)) revert NotListable(st);

        listingId = nextListingId++;
        uint64 nonce = streaks.updateNonce(tokenId);
        _listings[listingId] = Listing({
            seller: msg.sender,
            expiry: expiry,
            feeBps: marketFeeBps,
            active: true,
            tokenId: tokenId,
            price6: price6,
            nonce: nonce
        });
        emit Listed(listingId, tokenId, msg.sender, price6, expiry, nonce, marketFeeBps);
    }

    function buy(uint256 listingId, uint64 expectedUpdateNonce) external nonReentrant {
        Listing storage l = _listings[listingId];
        if (!l.active) revert ListingInactive();
        if (block.timestamp > l.expiry) revert ListingExpired();
        uint256 tokenId = l.tokenId;
        address seller = l.seller;
        if (streaks.ownerOf(tokenId) != seller) revert SellerNotOwner();
        uint64 current = streaks.updateNonce(tokenId);
        if (current != l.nonce || current != expectedUpdateNonce) revert NonceChanged(current, l.nonce, expectedUpdateNonce);
        StreakStatus st = streaks.statusOf(tokenId);
        if (!_listable(st)) revert NotListable(st);

        l.active = false;
        uint256 price6 = l.price6;
        uint256 fee6 = (price6 * l.feeBps) / BPS;
        if (fee6 > 0) usdc.safeTransferFrom(msg.sender, treasury, fee6);
        usdc.safeTransferFrom(msg.sender, seller, price6 - fee6);
        streaks.transferFrom(seller, msg.sender, tokenId);
        emit Bought(listingId, tokenId, msg.sender, seller, price6, fee6);
    }

    function cancel(uint256 listingId) external nonReentrant {
        Listing storage l = _listings[listingId];
        if (!l.active) revert ListingInactive();
        if (l.seller != msg.sender) revert NotSeller();
        l.active = false;
        emit Cancelled(listingId, l.tokenId);
    }

    /// @notice True if `buy(listingId, nonce)` would pass the listing checks with the current nonce.
    function isValid(uint256 listingId) external view returns (bool) {
        Listing storage l = _listings[listingId];
        if (!l.active || block.timestamp > l.expiry) return false;
        (bool ok, bytes memory ret) =
            address(streaks).staticcall(abi.encodeCall(streaks.ownerOf, (l.tokenId)));
        if (!ok || abi.decode(ret, (address)) != l.seller) return false;
        if (streaks.updateNonce(l.tokenId) != l.nonce) return false;
        return _listable(streaks.statusOf(l.tokenId));
    }

    function listingOf(uint256 listingId) external view returns (Listing memory) {
        return _listings[listingId];
    }

    function setMarketFee(uint16 feeBps_) external onlyOwner {
        _setFee(feeBps_);
    }

    function setTreasury(address treasury_) external onlyOwner {
        _setTreasury(treasury_);
    }

    function renounceOwnership() public pure override {
        revert RenounceDisabled();
    }

    function _listable(StreakStatus st) internal pure returns (bool) {
        return st != StreakStatus.Busted && st != StreakStatus.Redeemed;
    }

    function _setFee(uint16 feeBps_) internal {
        if (feeBps_ > MAX_MARKET_FEE_BPS) revert BadFee();
        marketFeeBps = feeBps_;
        emit MarketFeeSet(feeBps_);
    }

    function _setTreasury(address treasury_) internal {
        if (treasury_ == address(0)) revert ZeroAddress();
        treasury = treasury_;
        emit TreasurySet(treasury_);
    }
}
