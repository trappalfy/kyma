// SPDX-License-Identifier: MIT
pragma solidity ^0.8.28;

import {console} from "forge-std/console.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {IERC20Metadata} from "@openzeppelin/contracts/token/ERC20/extensions/IERC20Metadata.sol";

import {KymaDeployEnv} from "kyma-shared/KymaDeployEnv.sol";
import {KymaArt} from "../src/KymaArt.sol";
import {KymaStreaks} from "../src/KymaStreaks.sol";
import {KymaMarket} from "../src/KymaMarket.sol";

interface IStandardArbERC20 {
    function l1Address() external view returns (address);
}

/// @title Deploy (Elysium, chain 99901)
/// @notice Deploys KymaArt, KymaStreaks and KymaMarket. Meant to be SIMULATED:
///   forge script script/Deploy.s.sol                                  # local dry run
///   forge script script/Deploy.s.sol --rpc-url $ELYSIUM_RPC_URL       # dry run against mainnet state
/// Broadcasting is a mainnet transaction and needs the owner's explicit approval per transaction (see ../README.md).
/// NEXT_PUBLIC_VAULT_ADDRESS is the KymaVault on HyperEVM: KymaStreaks accepts messages only from its L2 alias.
contract Deploy is KymaDeployEnv {
    uint256 internal constant ELYSIUM_CHAIN_ID = 99_901;
    address internal constant HYPEREVM_USDC = 0xb88339CB7199b77E23DB6E890353E22632Ba630f;

    function run() external returns (KymaArt art, KymaStreaks streaks, KymaMarket market) {
        string memory chainId = _str("ELYSIUM_CHAIN_ID");
        require(
            bytes(chainId).length == 0 || _parseDec(chainId, 0, "ELYSIUM_CHAIN_ID") == ELYSIUM_CHAIN_ID, "chain"
        );
        address vault = _addr("NEXT_PUBLIC_VAULT_ADDRESS");
        IERC20 usdc = IERC20(_addrOr("ELYSIUM_USDC", 0xb47c4C8F73F009CC0C0d3f92B388d13E293F0B65));
        address admin = _addr("ADMIN_SAFE_ELYSIUM");
        address treasury = _addr("TREASURY_ADDRESS");
        uint16 feeBps = uint16(_dec("MARKET_FEE_BPS", "50", 0));
        _guardBroadcast(ELYSIUM_CHAIN_ID);

        if (block.chainid == ELYSIUM_CHAIN_ID) {
            require(address(usdc).code.length > 0, "USDC has no code");
            require(IERC20Metadata(address(usdc)).decimals() == 6, "USDC decimals");
            require(IStandardArbERC20(address(usdc)).l1Address() == _addrOr("HYPEREVM_USDC", HYPEREVM_USDC), "l1Address");
        }

        vm.startBroadcast();
        art = new KymaArt();
        streaks = new KymaStreaks(vault, usdc, art, admin);
        market = new KymaMarket(streaks, usdc, treasury, feeBps, admin);
        vm.stopBroadcast();

        console.log("chain id", block.chainid);
        console.log("KymaArt", address(art));
        console.log("KymaStreaks (NEXT_PUBLIC_STREAKS_ADDRESS)", address(streaks));
        console.log("KymaMarket (NEXT_PUBLIC_MARKET_ADDRESS)", address(market));
        console.log("vault on HyperEVM", vault);
        console.log("accepted message sender (vault alias)", streaks.vaultAlias());
        console.log("admin (Safe)", admin);
        console.log("treasury", treasury);
        console.log("market fee bps", feeBps);
        console.log("next: the HyperEVM admin Safe calls KymaVault.initialize(KymaStreaks)");
    }
}
