// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {CoreWriterLib} from "../src/lib/CoreWriterLib.sol";
import {StreakAccount} from "../src/StreakAccount.sol";
import {ICoreWriter, ICoreDepositWallet} from "../src/interfaces/IHyperCore.sol";
import {MockHyperCore} from "./mocks/MockHyperCore.sol";

/// @notice Byte-exact CoreWriter encoding against the documented layout:
/// 0x01 version | 3-byte big-endian action id | abi.encode(fields), prices and sizes x 1e8.
/// Expected bytes are written out by hand (independent of abi.encode).
contract CoreWriterEncodingTest is Test {
    address internal constant CORE_WRITER = 0x3333333333333333333333333333333333333333;

    // asset 100000010 (outcome 1, side 0), isBuy, px 0.52, sz 190.38, reduceOnly false, tif 3 (Ioc), cloid
    bytes internal constant LIMIT_EXPECTED =
        hex"01000001"
        hex"0000000000000000000000000000000000000000000000000000000005f5e10a"
        hex"0000000000000000000000000000000000000000000000000000000000000001"
        hex"0000000000000000000000000000000000000000000000000000000003197500"
        hex"000000000000000000000000000000000000000000000000000000046ec0d380"
        hex"0000000000000000000000000000000000000000000000000000000000000000"
        hex"0000000000000000000000000000000000000000000000000000000000000003"
        hex"000000000000000000000000000000000123456789abcdef0123456789abcdef";

    // spot send 703.46385200 USDC (token 0) to the USDC system address
    bytes internal constant SPOT_EXPECTED =
        hex"01000006"
        hex"0000000000000000000000002000000000000000000000000000000000000000"
        hex"0000000000000000000000000000000000000000000000000000000000000000"
        hex"0000000000000000000000000000000000000000000000000000001060f8a730";

    uint128 internal constant CLOID = 0x0123456789abcdef0123456789abcdef;

    function test_limitOrderBytes() public pure {
        bytes memory got = CoreWriterLib.limitOrder(100_000_010, true, 52_000_000, 19_038_000_000, false, 3, CLOID);
        assertEq(got, LIMIT_EXPECTED);
        assertEq(got.length, 4 + 7 * 32);
        assertEq(uint8(got[0]), 1, "version");
        assertEq(uint8(got[3]), 1, "action id low byte");
    }

    function test_spotSendBytes() public pure {
        bytes memory got = CoreWriterLib.spotSend(CoreWriterLib.USDC_SYSTEM_ADDRESS, 0, 70_346_385_200);
        assertEq(got, SPOT_EXPECTED);
        assertEq(got.length, 4 + 3 * 32);
    }

    function test_actionIdIsBigEndian24() public pure {
        bytes memory got = CoreWriterLib.encodeAction(0x0a0b0c, hex"ff");
        assertEq(got, hex"010a0b0cff");
    }

    function test_outcomeAsset() public pure {
        assertEq(CoreWriterLib.outcomeAsset(1, 0), 100_000_010);
        assertEq(CoreWriterLib.outcomeAsset(1, 1), 100_000_011);
        assertEq(CoreWriterLib.outcomeAsset(0, 1), 100_000_001);
        assertEq(CoreWriterLib.outcomeAsset(CoreWriterLib.MAX_OUTCOME, 1), CoreWriterLib.MAX_OUTCOME * 10 + 100_000_001);
    }

    function test_outcomeAssetBounds() public {
        vm.expectRevert(abi.encodeWithSelector(CoreWriterLib.BadOutcomeSide.selector, uint8(2)));
        this.callOutcomeAsset(1, 2);
        uint32 tooBig = CoreWriterLib.MAX_OUTCOME + 1;
        vm.expectRevert(abi.encodeWithSelector(CoreWriterLib.OutcomeOutOfRange.selector, tooBig));
        this.callOutcomeAsset(tooBig, 0);
    }

    function callOutcomeAsset(uint32 outcome, uint8 side) external pure returns (uint32) {
        return CoreWriterLib.outcomeAsset(outcome, side);
    }

    /// @notice The bytes a StreakAccount sends to the real CoreWriter address are exactly the documented layout.
    function test_accountSendsExactBytes() public {
        vm.etch(CORE_WRITER, address(new MockHyperCore()).code);
        MockHyperCore core = MockHyperCore(CORE_WRITER);
        StreakAccount account = new StreakAccount(
            address(this), IERC20(address(1)), ICoreDepositWallet(address(2)), ICoreWriter(CORE_WRITER)
        );

        account.buy(100_000_010, 52_000_000, 19_038_000_000, CLOID);
        account.withdrawToEvm(70_346_385_200);

        assertEq(core.actionCount(), 2);
        (address sender0, bytes memory data0,) = core.actionAt(0);
        (address sender1, bytes memory data1,) = core.actionAt(1);
        assertEq(sender0, address(account));
        assertEq(sender1, address(account));
        assertEq(data0, LIMIT_EXPECTED);
        assertEq(data1, SPOT_EXPECTED);
    }

    function test_accountRefusesNonOutcomeAssetsAndStrangers() public {
        vm.etch(CORE_WRITER, address(new MockHyperCore()).code);
        StreakAccount account = new StreakAccount(
            address(this), IERC20(address(1)), ICoreDepositWallet(address(2)), ICoreWriter(CORE_WRITER)
        );
        vm.expectRevert(abi.encodeWithSelector(StreakAccount.NotOutcomeAsset.selector, uint32(150)));
        account.buy(150, 1e8, 1e8, 1);

        vm.startPrank(address(0xBAD));
        vm.expectRevert(StreakAccount.OnlyVault.selector);
        account.buy(100_000_010, 1e8, 1e8, 1);
        vm.expectRevert(StreakAccount.OnlyVault.selector);
        account.withdrawToEvm(100);
        vm.expectRevert(StreakAccount.OnlyVault.selector);
        account.sweepToVault();
        vm.expectRevert(StreakAccount.OnlyVault.selector);
        account.depositToCore(1);
        vm.stopPrank();
    }
}
