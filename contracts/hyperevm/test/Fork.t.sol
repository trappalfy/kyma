// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";

import {StreakStatus} from "kyma-shared/KymaShared.sol";
import {KymaVault} from "../src/KymaVault.sol";
import {Leg, Params, Streak} from "../src/KymaTypes.sol";
import {OutcomeRegistry} from "../src/OutcomeRegistry.sol";
import {IInbox, IGatewayRouter, ITokenGateway} from "../src/interfaces/IArbitrum.sol";
import {ICoreWriter, ICoreDepositWallet} from "../src/interfaces/IHyperCore.sol";
import {HyperCoreRead} from "../src/lib/HyperCoreRead.sol";
import {CoreWriterLib} from "../src/lib/CoreWriterLib.sol";
import {MockHyperCore, MockSpotBalancePrecompile, MockBboPrecompile} from "./mocks/MockHyperCore.sol";

interface IBridgeView {
    function delayedMessageCount() external view returns (uint256);
}

interface IInboxView {
    function allowListEnabled() external view returns (bool);
    function paused() external view returns (bool);
    function bridge() external view returns (address);
}

/// @notice Plays the HyperCore -> EVM USDC credit on a fork (real USDC moved from a pre-funded holder).
contract ForkCorePayOut {
    IERC20 internal immutable usdc;

    constructor(IERC20 usdc_) {
        usdc = usdc_;
    }

    function payOut(address to, uint256 amount6) external {
        require(usdc.transfer(to, amount6), "payOut");
    }
}

/// @notice HyperEVM mainnet (999) fork smoke tests. Run only when HYPEREVM_RPC_URL is set; skipped otherwise.
/// Reads real state and simulates locally; nothing is broadcast. HyperCore precompiles are native (no EVM code on
/// a fork), so the CoreWriter and read precompiles are replaced by mocks with vm.etch.
contract ForkHyperEvmTest is Test {
    address internal constant USDC = 0xb88339CB7199b77E23DB6E890353E22632Ba630f;
    address internal constant CORE_DEPOSIT_WALLET = 0x6B9E773128f453f5c2C60935Ee2DE2CBc5390A24;
    address internal constant CORE_WRITER = 0x3333333333333333333333333333333333333333;
    address internal constant ELY_ROLLUP = 0x508C173dFe5F737B3493195Bf785d71fA76fD217;
    address internal constant ELY_BRIDGE = 0x503D572157113fAaaD4DbeD2647Bb10b949216B6;
    address internal constant ELY_INBOX = 0xce59f8B65ad41C9DAE4c07A0571a39824bD92cff;
    address internal constant ELY_OUTBOX = 0xeC6B106DfA14428FE5Eec2a4065a7be599f02728;
    address internal constant ELY_GATEWAY_ROUTER = 0x5D24f760DD7664b4214bDD4B04a3f62B9edd68c0;
    address internal constant ELY_ERC20_GATEWAY = 0xd97B30dE0bA0C2eAeE942afce77530e06c5F122c;
    address internal constant ELYSIUM_USDC = 0xb47c4C8F73F009CC0C0d3f92B388d13E293F0B65;

    bool internal forked;

    function setUp() public {
        string memory url = vm.envOr("HYPEREVM_RPC_URL", string(""));
        if (bytes(url).length == 0) return;
        vm.createSelectFork(url);
        assertEq(block.chainid, 999, "HyperEVM mainnet only");
        forked = true;
    }

    function test_fork_realAddressesHaveCode() public {
        if (!forked) return vm.skip(true);
        assertGt(USDC.code.length, 0, "USDC");
        assertEq(IERC20Metadata(USDC).decimals(), 6, "USDC decimals");
        assertGt(CORE_DEPOSIT_WALLET.code.length, 0, "CoreDepositWallet");
        assertEq(ICoreDepositWallet(CORE_DEPOSIT_WALLET).token(), USDC, "CoreDepositWallet.token");
        assertGt(CORE_WRITER.code.length, 0, "CoreWriter");
        assertGt(ELY_ROLLUP.code.length, 0, "Rollup");
        assertGt(ELY_BRIDGE.code.length, 0, "Bridge");
        assertGt(ELY_INBOX.code.length, 0, "Inbox");
        assertGt(ELY_OUTBOX.code.length, 0, "Outbox");
        assertGt(ELY_GATEWAY_ROUTER.code.length, 0, "GatewayRouter");
        assertGt(ELY_ERC20_GATEWAY.code.length, 0, "ERC20 gateway");
        assertEq(IInboxView(ELY_INBOX).bridge(), ELY_BRIDGE, "inbox.bridge");
        assertFalse(IInboxView(ELY_INBOX).allowListEnabled(), "inbox allow list");
        assertFalse(IInboxView(ELY_INBOX).paused(), "inbox paused");
        assertEq(IGatewayRouter(ELY_GATEWAY_ROUTER).getGateway(USDC), ELY_ERC20_GATEWAY, "USDC gateway");
        bytes memory cd = ITokenGateway(ELY_ERC20_GATEWAY).getOutboundCalldata(USDC, address(this), address(0xdead), 1e6, "");
        assertGt(cd.length, 0, "outbound calldata");
        (bool ok, bytes memory ret) =
            ELY_ERC20_GATEWAY.staticcall(abi.encodeWithSignature("calculateL2TokenAddress(address)", USDC));
        assertTrue(ok);
        assertEq(abi.decode(ret, (address)), ELYSIUM_USDC, "L2 USDC address");
        uint256 fee = IInbox(ELY_INBOX).calculateRetryableSubmissionFee(1000, 1e8);
        assertEq(fee, (1400 + 6 * 1000) * 1e8, "submission fee formula");
    }

    function readSpot(address user) external view returns (uint64) {
        return HyperCoreRead.spotBalance(user, 0).total;
    }

    /// @notice Read precompiles have no EVM code on a fork: HyperCoreRead fails closed instead of decoding garbage.
    function test_fork_precompileWithoutCodeFailsClosed() public {
        if (!forked) return vm.skip(true);
        assertEq(address(0x801).code.length, 0);
        vm.expectRevert(abi.encodeWithSelector(HyperCoreRead.PrecompileFailed.selector, address(0x801)));
        this.readSpot(address(this));
    }

    /// @notice Open with real USDC through the real CoreDepositWallet, mint retryable through the real Inbox,
    /// then pay out through the real GatewayRouter (USDC escrowed by the real ERC20 gateway).
    function test_fork_openAndPayoutThroughRealBridge() public {
        if (!forked) return vm.skip(true);
        vm.etch(CORE_WRITER, address(new MockHyperCore()).code);
        vm.etch(address(0x801), address(new MockSpotBalancePrecompile()).code);
        vm.etch(address(0x80e), address(new MockBboPrecompile()).code);
        MockHyperCore core = MockHyperCore(CORE_WRITER);
        ForkCorePayOut payOut = new ForkCorePayOut(IERC20(USDC));
        deal(USDC, address(payOut), 1_000e6);
        core.configure(USDC, address(payOut));

        address admin = makeAddr("admin");
        address registrar = makeAddr("registrar");
        address user = makeAddr("user");
        address l2Streaks = makeAddr("kymaStreaksOnElysium");

        OutcomeRegistry registry = new OutcomeRegistry(admin, registrar, 60 minutes);
        Params memory p;
        p.openFeeBps = 100;
        p.slipBps = 150;
        p.minFillBps = 5_000;
        p.rollSlices = 1;
        p.rollWindowSec = 60 minutes;
        p.minTimeToExpirySec = 30 minutes;
        p.confirmDelaySec = 5;
        p.maxActiveStreaks = 200;
        p.minLegPx8 = 10_000_000;
        p.maxLegPx8 = 85_000_000;
        p.lot8 = 100_000_000;
        p.minStake6 = 20e6;
        p.maxStake6 = 50e6;
        p.tvlCap6 = 1_000e6;
        p.maxLegValue6 = 25_000e6;
        p.minSliceValue6 = 12e6;
        p.gasTankMin = 2 ether;
        uint8[] memory unders = new uint8[](1);
        KymaVault vault = new KymaVault(
            admin,
            IERC20(USDC),
            ICoreDepositWallet(CORE_DEPOSIT_WALLET),
            ICoreWriter(CORE_WRITER),
            IInbox(ELY_INBOX),
            IGatewayRouter(ELY_GATEWAY_ROUTER),
            registry,
            admin,
            p,
            unders,
            1_000_000,
            300_000,
            1 gwei
        );
        vm.prank(admin);
        vault.initialize(l2Streaks);
        vm.deal(address(vault), 10 ether);
        deal(USDC, admin, 5e6);
        vm.startPrank(admin);
        IERC20(USDC).approve(address(vault), 5e6);
        vault.fundActivation(5e6);
        vm.stopPrank();

        // register today's market for underlying 0 inside a 06:00 window
        uint64 expiry = uint64(((block.timestamp - 21_600) / 86_400 + 2) * 86_400 + 21_600);
        vm.warp(expiry - 86_400 + 60);
        vm.prank(registrar);
        registry.register(uint32(expiry / 86_400), 0, 4242, expiry);
        uint32 asset = CoreWriterLib.outcomeAsset(4242, 0);
        core.setBbo(asset, 49_000_000, 50_000_000);
        core.setFill(asset, 50_000_000, 10_000, false);

        uint256 delayedBefore = IBridgeView(ELY_BRIDGE).delayedMessageCount();
        uint256 cdwBefore = IERC20(USDC).balanceOf(CORE_DEPOSIT_WALLET);
        deal(USDC, user, 20e6);
        Leg[] memory legs = new Leg[](2);
        legs[0] = Leg(0, 0);
        legs[1] = Leg(0, 1);
        vm.startPrank(user);
        IERC20(USDC).approve(address(vault), 20e6);
        uint256 id = vault.open(legs, 0, 20e6, user);
        vm.stopPrank();
        Streak memory s = vault.getStreak(id);
        assertEq(IBridgeView(ELY_BRIDGE).delayedMessageCount(), delayedBefore + 1, "mint retryable enqueued");
        assertEq(IERC20(USDC).balanceOf(CORE_DEPOSIT_WALLET) - cdwBefore, 19.8e6 + 1e6, "deposit pulled by CDW");

        // HyperCore credit is native: play it on the mock
        core.setExists(s.account);
        core.setBalance(s.account, 0, 19.8e6 * 100);
        // via-ir may cache block.number inside one test frame: keep an explicit counter
        uint256 bn = block.number;
        vm.roll(++bn);
        vault.enterLeg(id, 0);
        vm.roll(++bn);
        vm.warp(block.timestamp + 10);
        core.process();
        vault.confirmLeg(id);
        assertEq(uint8(vault.getStreak(id).status), uint8(StreakStatus.Live));
        vm.warp(expiry);
        core.settleOutcome(4242, 0, 14); // Up misses
        vault.settleLeg(id);
        assertEq(uint8(vault.getStreak(id).status), uint8(StreakStatus.Busted));

        uint256[] memory ids = new uint256[](1);
        ids[0] = id;
        vault.payout(ids);
        vm.roll(++bn);
        core.process();
        uint256 gwBefore = IERC20(USDC).balanceOf(ELY_ERC20_GATEWAY);
        uint256 rest6 = vault.getStreak(id).value6;
        vault.payout(ids);
        assertEq(uint8(vault.getStreak(id).status), uint8(StreakStatus.Paid));
        assertEq(IERC20(USDC).balanceOf(ELY_ERC20_GATEWAY) - gwBefore, rest6, "USDC escrowed by the real gateway");
        assertEq(IBridgeView(ELY_BRIDGE).delayedMessageCount(), delayedBefore + 3, "deposit + settle enqueued");
    }
}
