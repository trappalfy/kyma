// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {console} from "forge-std/console.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";

import {KymaDeployEnv} from "kyma-shared/KymaDeployEnv.sol";
import {KymaVault} from "../src/KymaVault.sol";
import {Params} from "../src/KymaTypes.sol";
import {OutcomeRegistry} from "../src/OutcomeRegistry.sol";
import {IInbox, IGatewayRouter} from "../src/interfaces/IArbitrum.sol";
import {ICoreWriter, ICoreDepositWallet} from "../src/interfaces/IHyperCore.sol";

/// @title Deploy (HyperEVM, chain 999)
/// @notice Deploys StreakLogic (linked library), OutcomeRegistry and KymaVault. Meant to be SIMULATED:
///   forge script script/Deploy.s.sol                                  # local dry run
///   forge script script/Deploy.s.sol --rpc-url $HYPEREVM_RPC_URL      # dry run against mainnet state
/// Broadcasting is a mainnet transaction and needs the owner's explicit approval per transaction (see ../README.md);
/// the deployer must have HyperEVM big blocks enabled (the vault does not fit a 3M-gas small block).
/// After deploy: deploy the Elysium contracts with NEXT_PUBLIC_VAULT_ADDRESS, then the admin Safe calls
/// `KymaVault.initialize(NEXT_PUBLIC_STREAKS_ADDRESS)` (calldata printed below when the address is known).
contract Deploy is KymaDeployEnv {
    uint256 internal constant HYPEREVM_CHAIN_ID = 999;

    function _underlyingIndex(string memory name) internal pure returns (uint8) {
        // same order as packages/core/src/markets.ts UNDERLYINGS
        bytes32 h = keccak256(bytes(name));
        if (h == keccak256("BTC")) return 0;
        if (h == keccak256("ETH")) return 1;
        if (h == keccak256("HYPE")) return 2;
        if (h == keccak256("SOL")) return 3;
        revert(string.concat("KymaDeploy: unknown underlying ", name));
    }

    function params() public view returns (Params memory p) {
        p.openFeeBps = uint16(_dec("OPEN_FEE_BPS", "100", 0));
        p.slipBps = uint16(_dec("SLIP_BPS", "150", 0));
        p.minFillBps = uint16(_dec("MIN_FILL", "0.5", 4));
        p.rollSlices = uint8(_dec("ROLL_SLICES", "6", 0));
        p.rollWindowSec = uint32(_dec("ROLL_WINDOW_MIN", "60", 0) * 60);
        p.minTimeToExpirySec = uint32(_dec("MIN_TIME_TO_EXPIRY_MIN", "30", 0) * 60);
        p.confirmDelaySec = uint32(_dec("CONFIRM_DELAY_SEC", "5", 0));
        p.maxActiveStreaks = uint32(_dec("MAX_ACTIVE_STREAKS", "1000", 0));
        p.minLegPx8 = uint64(_dec("MIN_LEG_PRICE", "0.10", 8));
        p.maxLegPx8 = uint64(_dec("MAX_LEG_PRICE", "0.85", 8));
        p.lot8 = uint64(_dec("OUTCOME_LOT", "1", 8));
        p.minStake6 = uint128(_dec("MIN_STAKE_USDC", "20", 6));
        // owner decision 2026-12-10: no stake cap and no TVL cap ("0" = no limit)
        p.maxStake6 = _noLimitIfZero(_dec("MAX_STAKE_USDC", "0", 6));
        p.tvlCap6 = _noLimitIfZero(_dec("TVL_CAP_USDC", "0", 6));
        // per-leg cap: what the thin books fill (phase 0 §5.2); the rest waits in the bank. 0 = no cap.
        p.maxLegValue6 = uint128(_dec("MAX_LEG_VALUE_USDC", "250", 6));
        // HyperCore rejects orders under 10 USDC: a slice is at least 12 USDC, so a 20 USDC leg is one order and
        // only legs of 72 USDC and more use all 6 slices (also less keeper gas). The vault enforces >= 11.
        p.minSliceValue6 = uint128(_dec("MIN_SLICE_VALUE_USDC", "12", 6));
        p.gasTankMin = uint128(_dec("GAS_TANK_MIN_HYPE", "0.1", 18));
    }

    function _noLimitIfZero(uint256 v) internal pure returns (uint128) {
        return v == 0 ? type(uint128).max : uint128(v);
    }

    function underlyings() public view returns (uint8[] memory out) {
        string[] memory dflt = new string[](4);
        dflt[0] = "BTC";
        dflt[1] = "ETH";
        dflt[2] = "HYPE";
        dflt[3] = "SOL";
        string[] memory names = vm.envOr("UNDERLYINGS", ",", dflt);
        out = new uint8[](names.length);
        for (uint256 i = 0; i < names.length; i++) {
            out[i] = _underlyingIndex(_clean(names[i]));
        }
    }

    /// @dev Values fixed in the contracts; the env must agree or the script stops.
    function _checkFixedRules() internal view {
        require(_dec("MIN_LEGS", "2", 0) == 2, "KymaDeploy: MIN_LEGS is fixed at 2");
        require(_dec("MAX_LEGS", "5", 0) == 5, "KymaDeploy: MAX_LEGS is fixed at 5");
        string memory bank = _str("BANK_OPTIONS_BPS");
        require(
            bytes(bank).length == 0 || keccak256(bytes(bank)) == keccak256("0,2500,5000"),
            "KymaDeploy: BANK_OPTIONS_BPS is fixed at 0,2500,5000"
        );
        string memory chainId = _str("HYPEREVM_CHAIN_ID");
        require(bytes(chainId).length == 0 || _parseDec(chainId, 0, "HYPEREVM_CHAIN_ID") == HYPEREVM_CHAIN_ID, "chain");
    }

    function run() external returns (KymaVault vault, OutcomeRegistry registry) {
        _checkFixedRules();
        IERC20 usdc = IERC20(_addrOr("HYPEREVM_USDC", 0xb88339CB7199b77E23DB6E890353E22632Ba630f));
        ICoreDepositWallet cdw =
            ICoreDepositWallet(_addrOr("USDC_CORE_DEPOSIT_WALLET", 0x6B9E773128f453f5c2C60935Ee2DE2CBc5390A24));
        ICoreWriter coreWriter = ICoreWriter(_addrOr("CORE_WRITER", 0x3333333333333333333333333333333333333333));
        IInbox inbox = IInbox(_addrOr("ELY_INBOX", 0xce59f8B65ad41C9DAE4c07A0571a39824bD92cff));
        IGatewayRouter router =
            IGatewayRouter(_addrOr("ELY_GATEWAY_ROUTER_PARENT", 0x5D24f760DD7664b4214bDD4B04a3f62B9edd68c0));
        address admin = _addr("ADMIN_SAFE_HYPEREVM");
        address treasury = _addr("TREASURY_ADDRESS");
        address registrar = _addr("KEEPER_ADDRESS");
        // Elysium gas measured by forge: mint <= 145k, settle <= 113k, update <= 163k. Each message takes
        // gasLimit x maxFee from the gas tank; the unused part is refunded to the treasury on Elysium.
        uint64 retryGasLimit = uint64(_dec("RETRY_GAS_LIMIT", "400000", 0));
        uint64 retryGasPerUpdate = uint64(_dec("RETRY_GAS_PER_UPDATE", "200000", 0));
        uint128 retryMaxFeePerGas = uint128(_dec("RETRY_MAX_FEE_GWEI", "1", 9));
        Params memory p = params();
        uint8[] memory unders = underlyings();
        _guardBroadcast(HYPEREVM_CHAIN_ID);

        if (block.chainid == HYPEREVM_CHAIN_ID) {
            // dry run against mainnet state: the wiring must point at live contracts
            require(address(usdc).code.length > 0, "USDC has no code");
            require(IERC20Metadata(address(usdc)).decimals() == 6, "USDC decimals");
            require(cdw.token() == address(usdc), "CoreDepositWallet.token");
            require(address(inbox).code.length > 0, "Inbox has no code");
            require(router.getGateway(address(usdc)) != address(0), "no USDC gateway");
        }

        vm.startBroadcast();
        registry = new OutcomeRegistry(admin, registrar, p.rollWindowSec);
        vault = new KymaVault(
            admin, usdc, cdw, coreWriter, inbox, router, registry, treasury, p, unders, retryGasLimit,
            retryGasPerUpdate, retryMaxFeePerGas
        );
        vm.stopBroadcast();

        console.log("chain id", block.chainid);
        console.log("OutcomeRegistry", address(registry));
        console.log("KymaVault (NEXT_PUBLIC_VAULT_ADDRESS)", address(vault));
        console.log("StreakAccount implementation", vault.accountImpl());
        console.log("admin (Safe)", admin);
        console.log("treasury", treasury);
        console.log("registrar (keeper)", registrar);
        console.log("vault runtime size", address(vault).code.length);
        string memory streaks = _str("NEXT_PUBLIC_STREAKS_ADDRESS");
        if (bytes(streaks).length != 0) {
            console.log("admin Safe tx: KymaVault.initialize(KymaStreaks) calldata:");
            console.logBytes(abi.encodeCall(KymaVault.initialize, (vm.parseAddress(streaks))));
        } else {
            console.log("next: deploy Elysium with NEXT_PUBLIC_VAULT_ADDRESS, then the Safe calls initialize(streaks)");
        }
        console.log("then: fund the gas tank (HYPE to the vault) and the activation budget (fundActivation)");
    }
}
