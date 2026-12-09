// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {Ownable, Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

import {
    StreakStatus,
    StreakUpdate,
    IKymaStreaksMessages,
    AddressAliasHelper
} from "kyma-shared/KymaShared.sol";
import {KymaArt, ArtInput} from "./KymaArt.sol";

/// @title KymaStreaks ("Kyma Streak", KYMA-S)
/// @notice ERC-721 streak tokens on Elysium (chain 99901) with a mirror of the streak state on HyperEVM, and the
/// USDC payout. `mint`, `update`, `settle` arrive as retryable tickets from KymaVault and are accepted only from
/// its L2 alias. All three are idempotent: mint once per id, update only with a newer nonce, settle once.
/// USDC arrives separately through the canonical gateway (no call hook), so `redeem` checks balance accounting:
/// `usdc.balanceOf(this) + totalRedeemed6 >= cumBridged6` of the token, else `PayoutOnItsWay`.
contract KymaStreaks is ERC721, Ownable2Step, ReentrancyGuard, IKymaStreaksMessages {
    using SafeERC20 for IERC20;

    struct Info {
        address account; // the streak's HyperCore account (StreakAccount clone on HyperEVM)
        uint80 legsPacked;
        uint8 nLegs;
        uint16 bankBps;
        bool minted;
        uint128 stake6;
    }

    struct Mirror {
        uint64 nonce;
        StreakStatus status;
        uint8 currentLeg;
        uint8[5] results;
        uint64[5] px8s;
        uint64[5] shares8s;
        uint32[5] outcomes;
        uint64[5] expiries;
        uint128 value6;
        uint128 banked6;
    }

    struct Payout {
        uint128 payout6;
        uint128 cumBridged6;
        bool settled;
        bool redeemed;
    }

    address public immutable kymaVault; // HyperEVM address
    address public immutable vaultAlias; // its L2 alias, the only sender of mint/update/settle
    IERC20 public immutable usdc; // Elysium USDC (canonical gateway token of HyperEVM USDC)

    KymaArt public art;
    uint256 public totalRedeemed6;
    uint256 public totalSettled6;

    mapping(uint256 => Info) internal _info;
    mapping(uint256 => Mirror) internal _mirror;
    mapping(uint256 => Payout) internal _payout;

    event StreakMinted(
        uint256 indexed tokenId,
        address indexed owner,
        address account,
        uint256 legsPacked,
        uint8 nLegs,
        uint256 stake6,
        uint16 bankBps,
        uint256 value6
    );
    event StreakUpdated(
        uint256 indexed tokenId, uint64 nonce, StreakStatus status, uint8 currentLeg, uint256 value6, uint256 banked6
    );
    event StreakSettled(uint256 indexed tokenId, uint256 payout6, uint256 cumBridged6, uint64 nonce);
    event StreakRedeemed(uint256 indexed tokenId, address indexed holder, uint256 payout6);
    /// @dev reason: 1 already minted, 2 stale or after settle, 3 already settled
    event MessageIgnored(uint256 indexed tokenId, uint8 reason);
    event ArtSet(address art);

    error NotVault();
    error NotHolder();
    error NotPaid();
    error PayoutOnItsWay(uint256 received6, uint256 needed6);
    error ZeroAddress();
    error RenounceDisabled();

    constructor(address kymaVault_, IERC20 usdc_, KymaArt art_, address admin)
        ERC721("Kyma Streak", "KYMA-S")
        Ownable(admin)
    {
        if (kymaVault_ == address(0) || address(usdc_) == address(0) || address(art_) == address(0)) {
            revert ZeroAddress();
        }
        kymaVault = kymaVault_;
        vaultAlias = AddressAliasHelper.applyL1ToL2Alias(kymaVault_);
        usdc = usdc_;
        art = art_;
        emit ArtSet(address(art_));
    }

    modifier onlyVault() {
        if (msg.sender != vaultAlias) revert NotVault();
        _;
    }

    // ---------------------------------------------------------------- messages from KymaVault

    function mint(
        address owner,
        uint256 streakId,
        uint256 legsPacked,
        uint8 nLegs,
        uint256 stake6,
        uint16 bankBps,
        address account,
        uint256 value6
    ) external onlyVault {
        Info storage info = _info[streakId];
        if (info.minted) {
            emit MessageIgnored(streakId, 1);
            return;
        }
        info.minted = true;
        info.account = account;
        info.legsPacked = uint80(legsPacked);
        info.nLegs = nLegs;
        info.bankBps = bankBps;
        info.stake6 = uint128(stake6);
        Mirror storage m = _mirror[streakId];
        if (m.nonce == 0 && !_payout[streakId].settled) m.value6 = uint128(value6);
        _mint(owner, streakId);
        emit StreakMinted(streakId, owner, account, legsPacked, nLegs, stake6, bankBps, value6);
    }

    function update(StreakUpdate[] calldata updates) external onlyVault {
        for (uint256 i = 0; i < updates.length; i++) {
            StreakUpdate calldata u = updates[i];
            Mirror storage m = _mirror[u.streakId];
            if (u.nonce <= m.nonce || _payout[u.streakId].settled) {
                emit MessageIgnored(u.streakId, 2);
                continue;
            }
            m.nonce = u.nonce;
            m.status = u.status;
            m.currentLeg = u.currentLeg;
            m.results = u.results;
            m.px8s = u.px8s;
            m.shares8s = u.shares8s;
            m.outcomes = u.outcomes;
            m.expiries = u.expiries;
            m.value6 = uint128(u.value6);
            m.banked6 = uint128(u.banked6);
            emit StreakUpdated(u.streakId, u.nonce, u.status, u.currentLeg, u.value6, u.banked6);
        }
    }

    function settle(uint256 streakId, uint256 amount6, uint256 cumBridged6, uint64 nonce) external onlyVault {
        Payout storage p = _payout[streakId];
        if (p.settled) {
            emit MessageIgnored(streakId, 3);
            return;
        }
        p.settled = true;
        p.payout6 = uint128(amount6);
        p.cumBridged6 = uint128(cumBridged6);
        totalSettled6 += amount6;
        Mirror storage m = _mirror[streakId];
        m.status = StreakStatus.Paid;
        if (nonce > m.nonce) m.nonce = nonce;
        else m.nonce += 1;
        emit StreakSettled(streakId, amount6, cumBridged6, m.nonce);
    }

    // ---------------------------------------------------------------- holder

    /// @notice Burn a Paid streak and receive its USDC payout. Holder only.
    function redeem(uint256 tokenId) external nonReentrant {
        if (_ownerOf(tokenId) != msg.sender) revert NotHolder();
        Payout storage p = _payout[tokenId];
        if (!p.settled || p.redeemed) revert NotPaid();
        uint256 received6 = usdc.balanceOf(address(this)) + totalRedeemed6;
        if (received6 < p.cumBridged6) revert PayoutOnItsWay(received6, p.cumBridged6);

        uint256 amount6 = p.payout6;
        p.redeemed = true;
        totalRedeemed6 += amount6;
        _mirror[tokenId].status = StreakStatus.Redeemed;
        _burn(tokenId);
        if (amount6 > 0) usdc.safeTransfer(msg.sender, amount6);
        emit StreakRedeemed(tokenId, msg.sender, amount6);
    }

    // ---------------------------------------------------------------- views

    /// @notice True when `redeem` would pass the payout checks for the current holder.
    function redeemable(uint256 tokenId) external view returns (bool) {
        Payout storage p = _payout[tokenId];
        return p.settled && !p.redeemed && _ownerOf(tokenId) != address(0)
            && usdc.balanceOf(address(this)) + totalRedeemed6 >= p.cumBridged6;
    }

    function statusOf(uint256 tokenId) external view returns (StreakStatus) {
        return _mirror[tokenId].status;
    }

    /// @notice Version of the mirror; changes with every applied update and with settle. Used by KymaMarket.
    function updateNonce(uint256 tokenId) external view returns (uint64) {
        return _mirror[tokenId].nonce;
    }

    function infoOf(uint256 tokenId) external view returns (Info memory) {
        return _info[tokenId];
    }

    function mirrorOf(uint256 tokenId) external view returns (Mirror memory) {
        return _mirror[tokenId];
    }

    function payoutOf(uint256 tokenId) external view returns (Payout memory) {
        return _payout[tokenId];
    }

    function legOf(uint256 tokenId, uint8 leg) external view returns (uint8 underlying, uint8 side) {
        uint256 v = (uint256(_info[tokenId].legsPacked) >> (16 * uint256(leg))) & 0xffff;
        return (uint8(v >> 8), uint8(v));
    }

    function tokenURI(uint256 tokenId) public view override returns (string memory) {
        _requireOwned(tokenId);
        return art.tokenURI(artInput(tokenId));
    }

    function artInput(uint256 tokenId) public view returns (ArtInput memory a) {
        Info storage info = _info[tokenId];
        Mirror storage m = _mirror[tokenId];
        a.tokenId = tokenId;
        a.nLegs = info.nLegs;
        a.status = m.status;
        a.currentLeg = m.currentLeg;
        a.results = m.results;
        a.expiries = m.expiries;
        a.value6 = m.value6;
        a.stake6 = info.stake6;
        a.payout6 = _payout[tokenId].payout6;
        a.bankBps = info.bankBps;
        a.nowTs = block.timestamp;
    }

    // ---------------------------------------------------------------- admin (cosmetic only)

    function setArt(KymaArt art_) external onlyOwner {
        if (address(art_) == address(0)) revert ZeroAddress();
        art = art_;
        emit ArtSet(address(art_));
    }

    function renounceOwnership() public pure override {
        revert RenounceDisabled();
    }
}
