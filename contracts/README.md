# Kyma contracts

Two Foundry projects, **mainnet only**: HyperEVM (chain 999) and Elysium (chain 99901, Arbitrum Orbit with HyperEVM as parent).
Implementation spec: `../docs/contracts-spec.md`. Nothing here is upgradeable: no proxies, immutable wiring, a two-step
admin (Safe) with bounded parameters and no function that moves streak money.

```
contracts/
  shared/KymaShared.sol        StreakStatus enum, StreakUpdate struct, IKymaStreaksMessages, AddressAliasHelper
  shared/KymaDeployEnv.sol     env parsing for the deploy scripts (placeholders for simulation, broadcast guard)
  hyperevm/                    KymaVault, StreakAccount, OutcomeRegistry
    src/lib/                   CoreWriterLib, HyperCoreRead, StreakMath, ElysiumBridgeLib, StreakLogic (linked library)
    test/                      unit, lifecycle (incl. Elysium side), vector parity, CoreWriter bytes, invariants, fork
    script/Deploy.s.sol
  elysium/                     KymaStreaks (ERC-721), KymaArt (on-chain SVG), KymaMarket
    test/                      unit, art, market, invariants, fork
    script/Deploy.s.sol
```

## Setup

Foundry (tested with forge 1.8.5). solc 0.8.30 is fetched by forge. Dependencies are not committed (`*/lib/` is
git-ignored); install the pinned versions in each project:

```sh
cd contracts/hyperevm && forge install --no-git foundry-rs/forge-std@v1.9.7 OpenZeppelin/openzeppelin-contracts@v5.7.0
cd ../elysium        && forge install --no-git foundry-rs/forge-std@v1.9.7 OpenZeppelin/openzeppelin-contracts@v5.7.0
```

(`--no-git` keeps forge from writing `.gitmodules` at the repository root.)

## Build and test

```sh
cd contracts/hyperevm && forge build --sizes && forge test
cd contracts/elysium  && forge build --sizes && forge test
```

- `KymaVault` stays under the 24 KB limit by delegating the leg state machine to the external library `StreakLogic`.
  Forge links it automatically in tests and scripts (the deploy script deploys it first).
- The HyperEVM tests read the shared vectors from `../../packages/core/vectors/*.json`; the Elysium art test reads the
  brand shapes from `../../packages/ui/src/brand/kyma-mark-parts-chain.svg` (`fs_permissions` in `foundry.toml`).
- HyperCore is simulated with mocks etched at the real addresses: CoreWriter `0x3333…3333`, precompiles `0x…0801`
  (spot balance) and `0x…080e` (BBO); the Elysium bridge with a MockInbox / MockGatewayRouter that deliver retryables
  to the Elysium contracts as the vault's L2 alias.
- Invariant runs and depth are set in `foundry.toml` and per test (`forge-config` comments).

### Fork tests (read mainnet state, simulate locally, nothing is sent)

Skipped unless the RPC env var is set:

```sh
cd contracts/hyperevm && HYPEREVM_RPC_URL=https://rpc.hyperliquid.xyz/evm forge test --match-contract ForkHyperEvmTest -vv
cd contracts/elysium  && ELYSIUM_RPC_URL=https://rpc.elysium.kinetiq.xyz forge test --match-contract ForkElysiumTest -vv
```

HyperEVM: real USDC, CoreDepositWallet, Inbox, GatewayRouter and ERC20 gateway (HyperCore itself has no EVM code on a fork,
so CoreWriter and the precompiles are etched mocks). Elysium: real USDC (`l1Address`, gateway, decimals), child router and
gateway, then deploy + mint/settle/market/redeem against the real token (deposit finalised with the gateway's `bridgeMint`).
`disable_block_gas_limit = true` is set for the HyperEVM project because a fork inherits the 3M-gas small-block limit.

## Deploy: simulation only

The scripts read the names of the repository's `.env.example`. Missing `[OWNER]` addresses become labelled placeholders
(printed as `PLACEHOLDER …`) so the scripts can always be simulated; a run that used a placeholder, or runs on the wrong
chain, refuses to broadcast. Private keys are never read by the scripts.

```sh
# HyperEVM: StreakLogic (library) + OutcomeRegistry + KymaVault
cd contracts/hyperevm
forge script script/Deploy.s.sol                                   # local dry run
forge script script/Deploy.s.sol --rpc-url $HYPEREVM_RPC_URL       # dry run against mainnet state, gas estimate

# Elysium: KymaArt + KymaStreaks + KymaMarket (needs NEXT_PUBLIC_VAULT_ADDRESS = KymaVault on HyperEVM)
cd contracts/elysium
forge script script/Deploy.s.sol
forge script script/Deploy.s.sol --rpc-url $ELYSIUM_RPC_URL
```

Order: (1) HyperEVM script; (2) Elysium script with `NEXT_PUBLIC_VAULT_ADDRESS`; (3) the HyperEVM admin Safe calls
`KymaVault.initialize(KymaStreaks)` (the HyperEVM script prints the calldata when `NEXT_PUBLIC_STREAKS_ADDRESS` is set);
(4) fund the gas tank (send HYPE to the vault) and the activation budget (`fundActivation`).

Env read by the HyperEVM script: `HYPEREVM_USDC`, `USDC_CORE_DEPOSIT_WALLET`, `CORE_WRITER`, `ELY_INBOX`,
`ELY_GATEWAY_ROUTER_PARENT` (mainnet defaults built in), `ADMIN_SAFE_HYPEREVM`, `TREASURY_ADDRESS`, `OPEN_FEE_BPS`, `SLIP_BPS`,
`MIN_FILL`, `ROLL_SLICES`, `ROLL_WINDOW_MIN`, `MIN_TIME_TO_EXPIRY_MIN`, `MAX_ACTIVE_STREAKS`, `MIN_LEG_PRICE`, `MAX_LEG_PRICE`,
`OUTCOME_LOT`, `MIN_STAKE_USDC`, `MAX_STAKE_USDC`, `TVL_CAP_USDC`, `MAX_LEG_VALUE_USDC`, `GAS_TANK_MIN_HYPE`, `UNDERLYINGS`
(index = position in `BTC,ETH,HYPE,SOL`, as `packages/core`), checked against the fixed rules `MIN_LEGS`, `MAX_LEGS`,
`BANK_OPTIONS_BPS`; optional `NEXT_PUBLIC_STREAKS_ADDRESS`; also `KEEPER_ADDRESS` (registrar of OutcomeRegistry,
required for a broadcast), `RETRY_GAS_LIMIT` [1000000], `RETRY_GAS_PER_UPDATE` [300000], `RETRY_MAX_FEE_GWEI`
[1; Elysium base fee read on 2026-12-09: 0.5 gwei], `CONFIRM_DELAY_SEC` [5], `MIN_SLICE_VALUE_USDC` [0] (script defaults
in brackets).

Env read by the Elysium script: `NEXT_PUBLIC_VAULT_ADDRESS`, `ELYSIUM_USDC` (default built in), `ADMIN_SAFE_ELYSIUM`,
`TREASURY_ADDRESS`, `MARKET_FEE_BPS`.

### Broadcasting

**Broadcasting sends mainnet transactions and requires the owner's explicit approval for each transaction.** Never add
`--broadcast` without it. Before a HyperEVM broadcast the deployer must have HyperEVM big blocks enabled (the vault
deployment needs about 7.3M gas; small blocks carry 3M), which is itself a HyperCore action that needs the same approval.

## Money routes (for review)

- Stake: user, then vault (fee to `feesAccrued6`), then StreakAccount clone, then CoreDepositWallet, then HyperCore.
- Payout: HyperCore spot send to the clone's EVM balance, then vault, then canonical gateway, then `KymaStreaks`, then `redeem` by the holder.
- The admin can only: pause, set bounded params and underlyings, set retryable gas within bounds, set the treasury, and
  withdraw `feesAccrued6` to the treasury. `renounceOwnership` is disabled. StreakAccount functions are vault-only.
