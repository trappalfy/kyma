// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";

import {StreakStatus, AddressAliasHelper} from "kyma-shared/KymaShared.sol";
import {KymaArt} from "../src/KymaArt.sol";
import {KymaStreaks} from "../src/KymaStreaks.sol";
import {KymaMarket} from "../src/KymaMarket.sol";

interface IStandardArbERC20 {
    function l1Address() external view returns (address);
    function l2Gateway() external view returns (address);
    function bridgeMint(address account, uint256 amount) external;
}

interface IL2GatewayRouter {
    function getGateway(address l1Token) external view returns (address);
}

interface IL2ERC20Gateway {
    function calculateL2TokenAddress(address l1Token) external view returns (address);
    function counterpartGateway() external view returns (address);
}

/// @notice Elysium mainnet (99901) fork smoke tests. Run only when ELYSIUM_RPC_URL is set; skipped otherwise.
/// Reads real state and simulates locally; nothing is broadcast.
contract ForkElysiumTest is Test {
    address internal constant HYPEREVM_USDC = 0xb88339CB7199b77E23DB6E890353E22632Ba630f;
    address internal constant ELY_ERC20_GATEWAY_PARENT = 0xd97B30dE0bA0C2eAeE942afce77530e06c5F122c;
    address internal constant ELY_GATEWAY_ROUTER_CHILD = 0x61EbbC3A29f1970aF2Ce862bA9c5364832E14d17;
    address internal constant ELY_ERC20_GATEWAY_CHILD = 0x5DC84e4Cb0F9082246E92a5585C5395592B1aF1f;
    address internal constant ELYSIUM_USDC = 0xb47c4C8F73F009CC0C0d3f92B388d13E293F0B65;
    address internal constant ELY_ARB_RETRYABLE_TX = 0x000000000000000000000000000000000000006E;

    bool internal forked;

    function setUp() public {
        string memory url = vm.envOr("ELYSIUM_RPC_URL", string(""));
        if (bytes(url).length == 0) return;
        vm.createSelectFork(url);
        assertEq(block.chainid, 99_901, "Elysium mainnet only");
        forked = true;
    }

    function test_fork_realAddressesHaveCode() public {
        if (!forked) return vm.skip(true);
        assertGt(ELYSIUM_USDC.code.length, 0, "USDC");
        assertEq(IERC20Metadata(ELYSIUM_USDC).decimals(), 6, "USDC decimals");
        assertEq(IStandardArbERC20(ELYSIUM_USDC).l1Address(), HYPEREVM_USDC, "l1Address");
        assertEq(IStandardArbERC20(ELYSIUM_USDC).l2Gateway(), ELY_ERC20_GATEWAY_CHILD, "l2Gateway");
        assertGt(ELY_GATEWAY_ROUTER_CHILD.code.length, 0, "child router");
        assertGt(ELY_ERC20_GATEWAY_CHILD.code.length, 0, "child gateway");
        assertEq(IL2GatewayRouter(ELY_GATEWAY_ROUTER_CHILD).getGateway(HYPEREVM_USDC), ELY_ERC20_GATEWAY_CHILD);
        assertEq(IL2ERC20Gateway(ELY_ERC20_GATEWAY_CHILD).calculateL2TokenAddress(HYPEREVM_USDC), ELYSIUM_USDC);
        assertEq(IL2ERC20Gateway(ELY_ERC20_GATEWAY_CHILD).counterpartGateway(), ELY_ERC20_GATEWAY_PARENT);
        assertGt(ELY_ARB_RETRYABLE_TX.code.length, 0, "ArbRetryableTx precompile marker");
    }

    /// @notice Deploy the Elysium contracts against the real USDC, deliver messages as the vault alias, finalise the
    /// payout the way the real child gateway does (bridgeMint), trade on the market and redeem.
    function test_fork_mintSettleRedeemWithRealUsdc() public {
        if (!forked) return vm.skip(true);
        address vault = makeAddr("kymaVaultOnHyperEvm");
        address admin = makeAddr("admin");
        address treasury = makeAddr("treasury");
        address alice = makeAddr("alice");
        address bob = makeAddr("bob");
        IERC20 usdc = IERC20(ELYSIUM_USDC);

        KymaStreaks streaks = new KymaStreaks(vault, usdc, new KymaArt(), admin);
        KymaMarket market = new KymaMarket(streaks, usdc, treasury, 50, admin);
        address alias_ = AddressAliasHelper.applyL1ToL2Alias(vault);

        vm.prank(alias_);
        streaks.mint(alice, 1, 0x0101, 2, 20e6, 0, address(0xACC1), 19.8e6);
        assertEq(streaks.ownerOf(1), alice);
        assertGt(bytes(streaks.tokenURI(1)).length, 1000);

        vm.prank(alias_);
        streaks.settle(1, 40e6, 40e6, 5);
        vm.prank(alice);
        vm.expectRevert(abi.encodeWithSelector(KymaStreaks.PayoutOnItsWay.selector, 0, 40e6));
        streaks.redeem(1);

        // alice sells the Paid claim
        vm.startPrank(alice);
        streaks.approve(address(market), 1);
        uint256 listingId = market.list(1, 39e6, uint64(block.timestamp + 1 hours));
        vm.stopPrank();
        vm.prank(ELY_ERC20_GATEWAY_CHILD);
        IStandardArbERC20(ELYSIUM_USDC).bridgeMint(bob, 39e6);
        vm.startPrank(bob);
        usdc.approve(address(market), 39e6);
        market.buy(listingId, 5); // settle carried nonce 5
        vm.stopPrank();
        assertEq(usdc.balanceOf(treasury), 0.195e6);
        assertEq(usdc.balanceOf(alice), 39e6 - 0.195e6);

        // the canonical gateway finalises the deposit: bridgeMint to KymaStreaks
        vm.prank(ELY_ERC20_GATEWAY_CHILD);
        IStandardArbERC20(ELYSIUM_USDC).bridgeMint(address(streaks), 40e6);
        vm.prank(bob);
        streaks.redeem(1);
        assertEq(usdc.balanceOf(bob), 40e6);
        assertEq(uint8(streaks.statusOf(1)), uint8(StreakStatus.Redeemed));
    }
}
