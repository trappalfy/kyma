# Kyma: internal security review before mainnet

This is the team's own checklist. It is not an external audit, and no external audit has been done. Nothing in the
product, the site or this repository may say otherwise (brief §0, §6).

State on 2026-12-09: contracts written and tested locally and on mainnet forks; nothing deployed; no mainnet
transaction sent. Boxes marked `[x]` were checked in this repository. Boxes marked `[ ]` are open and need the owner, the
deploy, or a person with a browser.

## 1. Scope

| Chain | Contract | Runtime size | Role |
|---|---|---|---|
| HyperEVM 999 | `KymaVault` | 21,416 B | Opens streaks, runs legs, pays out, sends retryables to Elysium |
| HyperEVM 999 | `StreakLogic` (linked library) | 7,904 B | Leg state machine, split out to stay under 24 KB |
| HyperEVM 999 | `StreakAccount` (EIP-1167 clones) | 2,241 B | One HyperCore account per live streak, vault-only calls |
| HyperEVM 999 | `OutcomeRegistry` | 2,265 B | Daily market per underlying, written by the keeper, frozen by the Safe |
| Elysium 99901 | `KymaStreaks` (ERC-721) | 9,816 B | Streak token, mirror of the vault state, payout redeem |
| Elysium 99901 | `KymaMarket` | 4,701 B | Fixed-price listings of streak tokens |
| Elysium 99901 | `KymaArt` | 7,933 B | On-chain SVG, no money |

Off-chain: `apps/keeper` (permissionless calls plus the registry write), `apps/indexer` (read-only API), `apps/web`
(wallet flows). Toolchain: solc 0.8.30, OpenZeppelin 5.7.0, forge-std 1.9.7, viem 2.58.

## 2. Money routes

There are exactly two ways USDC moves, both fixed in code:

- **Stake:** user wallet (HyperEVM, or Elysium through Relay `openFor`) to `KymaVault`; the open fee goes to
  `feesAccrued6`; the rest goes to the streak's `StreakAccount`, then `CoreDepositWallet` to HyperCore spot.
- **Payout:** HyperCore spot send to the clone's EVM address, `sweepToVault`, the canonical Elysium gateway to
  `KymaStreaks`, then `redeem` by the token holder.

`StreakAccount` can only deposit to HyperCore, place IOC buys on outcome assets (asset id ≥ 1e8), withdraw to its own
EVM address and sweep to the vault. It has no key and no other action.

## 3. Who can do what

| Actor | Can | Cannot |
|---|---|---|
| Anyone | `open`, `openFor`, `enterLeg`, `confirmLeg`, `settleLeg`, `markOutOfBounds`, `payout`, `pushUpdates`, `fundActivation`, send HYPE to the gas tank | Choose prices (limit is computed on chain from the BBO), enter a slice twice, move streak money |
| Keeper key | Everything anyone can, plus `OutcomeRegistry.register` inside the 06:00 UTC window | Overwrite a registered day, reuse an outcome, register a past expiry, touch money |
| Admin Safe (HyperEVM) | `pauseOpens`, `pauseAll`, `setUnderlying`, `setParams` within hard bounds, `setRetryableGas` within bounds, `setTreasury`, `withdrawFees` to the treasury up to `feesAccrued6`, `freeze` the registry, `setRegistrar` | Withdraw streak money, change the money routes, upgrade (no proxy), renounce ownership |
| Admin Safe (Elysium) | Market fee (≤ 2%), treasury, cosmetic `setArt` | Mint, update or settle tokens (only the vault's L2 alias can) |

Hard bounds in `KymaVault`: open fee ≤ 200 bps; slip ≤ 500 bps; max leg price ≤ 0.95; min leg price ≥ 0.01; roll window
≤ 180 min; slices ≤ 24; min time to expiry ≤ 12 h; confirm delay ≤ 10 min; retryable gas limit ≤ 30M, per update ≤ 2M,
max fee ≤ 1000 gwei.

`pauseAll` stops opens and leg entries only. Confirm, settle, close, payout and updates keep working, so a pause can never
trap money. A streak that cannot enter because of a pause or a frozen registry reaches `Closed` through
`markOutOfBounds` after its window and pays out its capital.

## 4. Checklist

### Contracts

- [x] No proxy, no `delegatecall` to mutable targets, no `selfdestruct`. System addresses (USDC, CoreDepositWallet, CoreWriter, Inbox, GatewayRouter) are constructor immutables, read from the phase 0 report.
- [x] Two-step ownership; `renounceOwnership` reverts.
- [x] Reentrancy guard on every external function that moves tokens; SafeERC20 everywhere.
- [x] `withdrawFees` is limited to `feesAccrued6` and the treasury; the invariant `adminCannotMoveStreakMoney` holds.
- [x] Approvals from the web app are for the exact stake or price, never unlimited.
- [x] Limit price computed on chain from the BBO ask with slip and bounds, 5 significant figures; reverts outside `[minLegPx, maxLegPx]`.
- [x] Each slice can be sent once (bitmap); the cloid is `uint128(keccak256(abi.encode(streakId, leg, slice)))`, matched byte for byte by the SDK.
- [x] CoreWriter action encoding matches the documented layout byte for byte (7 tests).
- [x] `HyperCoreRead` uses gas-capped static calls and checks return lengths.
- [x] Vault math equals `packages/core` on the §3.7 example and the random vectors (vitest and Foundry read the same JSON).
- [x] Full lifecycle tested: open, entry, confirm, settle (hit, miss, partial), roll, payout, mint, update, settle on Elysium, redeem.
- [x] Bank 0/25/50, partial fill, out-of-bounds price, `Closing`, `maxLegValue` tested.
- [x] Invariants (HyperEVM, 40 runs, 6,000 calls): `usdcOnlyAllowedRoutes`, `adminCannotMoveStreakMoney`, `onlyHoldersRedeem`, `replayHarmlessAndL2Accounting`, `tvlCounters`.
- [x] Invariants (Elysium, 48 runs, 1,920 calls): `onlyHoldersRedeem`, `replaysAreNoOps`, `accounting`, `allRedeemableWhenNothingPending`.
- [x] Fork tests against mainnet state pass (3 HyperEVM, 2 Elysium); nothing is sent.
- [x] `KymaStreaks.mint/update/settle` accept only the vault alias; mint once, update only with a newer nonce, settle once.
- [x] `redeem` pays only when the USDC for that payout has arrived (`balance + totalRedeemed ≥ cumBridged`), else `PayoutOnItsWay`.
- [x] Market buy checks the update nonce the buyer saw, the seller still holds the token, expiry, and status (not `Busted`/`Redeemed`).
- [x] Retryable tickets name the vault as beneficiary, so only its alias can cancel them; excess fees refund to the treasury.
- [ ] Run Slither and a 10x longer invariant campaign (`FOUNDRY_INVARIANT_RUNS=400`) before the deploy and attach the output here.
- [ ] [VERIFY] `CoreDepositWallet.deposit(amount, destinationDex)` uses `type(uint32).max` for the spot dex. Confirm from Circle's docs or with one small owner-approved deposit.
- [ ] Owner confirms immutable contracts without proxies (§14.7).

### Cross-chain (HyperEVM to Elysium)

- [x] Retryable ticket ids recomputed off chain match three real mainnet tickets (`apps/keeper/test/retryable.test.ts`).
- [x] Replaying any message is a no-op (invariant `replaysAreNoOps`).
- [x] The keeper watches every ticket the vault creates until Elysium executes it; one still open after 10 minutes (`RETRY_STUCK_MIN`) is alerted and planned for `ArbRetryableTx.redeem`. Fresh tickets are left to auto-redeem.
- [ ] After deploy, check one real `mint`, `update` and `settle` ticket end to end in the explorer.

### Keeper (`apps/keeper`)

- [x] Default mode is `dry`: plans, simulates with `eth_call` when contracts exist, sends nothing. Only the owner sets `KEEPER_MODE=live`.
- [x] The key comes only from `KEEPER_PRIVATE_KEY` in `.env`; `describe()` hides secrets in logs.
- [x] The keeper's only privilege is the registry write; it cannot move money. A dead keeper only delays: every other call is permissionless.
- [x] Registry plan comes from `outcomeMeta` and is cross-checked by the indexer (`/status` shows mismatches).
- [x] Heartbeat to the indexer uses a Bearer token compared in constant time, or localhost only when no token is set.
- [x] Alerts from brief §5.3 are all wired: registry late (06:10 UTC) and mismatch, streak without entry at the end of its window, retryable not executed in 10 minutes, gas tank below `GAS_TANK_MIN_HYPE`, keeper down (indexer, no heartbeat for `KEEPER_STALE_MIN`), and streak account balances on HyperCore that do not match the vault's accounting (exact shares, USDC not below the recorded amount).
- [ ] 3 days of `dry` on live mainnet data (§13), run by the owner on the keeper machine, with the book depth report.

### Indexer and API (`apps/indexer`)

- [x] Read-only: holds no key, sends no transactions.
- [x] Rate limit 240 requests per minute per IP; 30 per minute on the heartbeat route.
- [x] Fastify logger off: no request logs, so no address and IP pairs are stored.
- [x] CORS limited to `INDEXER_CORS_ORIGINS`.
- [x] Contract events are decoded with the generated ABIs, and every touched streak is read back from both chains, so the API shows chain state, not event guesses.
- [x] Registry cross-check against `outcomeMeta` with alerts (`registry-mismatch`, `registry-late`).

### Web app (`apps/web`)

- [x] CSP: `default-src 'self'`; `connect-src` limited to the own API and WS, HyperEVM and Elysium RPC, `api.hyperliquid.xyz`, `api.relay.link`, WalletConnect only when its project id is set; `frame-ancestors 'none'`; `object-src 'none'`.
- [x] No third-party trackers or analytics.
- [x] `nosniff`, strict referrer policy, camera, microphone and geolocation disabled.
- [x] The Base Account connector (not offered) is replaced by a stub at build time, so its dependency tree is not shipped.
- [x] All Elysium token addresses come from `packages/sdk` constants (checked against Kinetiq's address page in phase 0), never looked up by symbol. Elysium has look-alike USDC and WHYPE tokens.
- [x] Every send button simulates until contract addresses are set; risk line under the ticket; no "audited", "risk-free", "guaranteed" or similar anywhere (`scripts/check-copy.mjs`).
- [ ] `script-src` still needs `'unsafe-inline'` for Next.js inline scripts. Move to nonces when the app is live if the hosting allows it.

### Keys and operations

- [x] `.env*` is git-ignored except `.env.example`; no key in the repo, logs or bundle (`NEXT_PUBLIC_*` holds addresses only).
- [x] Deploy scripts never read private keys and refuse to broadcast with a placeholder address or on the wrong chain.
- [x] No testnet chain ids, RPCs or variables (`scripts/check-mainnet-only.mjs`).
- [ ] [OWNER] Safe signers and threshold on HyperEVM and Elysium.
- [ ] [OWNER] Deployer and keeper keys on a separate machine, with only HYPE for gas.
- [ ] [OWNER] Alert webhook (Telegram or Discord) set in `ALERT_WEBHOOK_URL`.
- [ ] [OWNER] Dedicated RPC for the keeper and indexer (the public HyperEVM RPC rate-limits log scans).
- [ ] [OWNER] Bug bounty, terms, privacy, geoblocking.

## 5. Deviations from `docs/contracts-spec.md`

All reviewed and accepted; each one is covered by tests.

1. Message signatures: `settle` carries a nonce (so listings made before the settle become invalid); `mint` carries `value6`; `setRetryableGas` has a third argument, `gasPerUpdate`.
2. `StreakAccount` has no `initialize`. Vault and system addresses are immutables of the implementation and clones inherit them, so there is no initialisation to front-run.
3. A confirm with zero shares and `markOutOfBounds` go straight to `Closed` (nothing left to play out). A `Closing` streak settles to `Closed`, or `Busted` on a miss.
4. Additions: `confirmDelaySec` and `minSliceValue6`; interim confirms during the window; a never-confirmed leg settles to `Closed` with value equal to the account's USDC; a `Pending` streak that never entered can close after its first window; payout step A retries after 1 h if the spot send failed; `pushUpdates` sends only changed streaks.
5. `StreakLogic` is an external linked library (the vault was 28.4 KB without it).
6. Retryable beneficiary is the vault; refunds go to the treasury.
7. `KymaArt.tokenURI(ArtInput)` instead of `render(view)`; the market fee is fixed at listing time.
8. `BadSide` in `CoreWriterLib` renamed `BadOutcomeSide` to avoid a duplicate error in the vault ABI.

## 6. Known risks that stay with the user

These are stated in Docs and in the app's risk line, not engineered away:

- **Market risk.** Most streaks lose the stake. In the phase 0 backtest the median payout is 0 for every asset, side and length.
- **HyperCore and HIP-4.** Settlement, books and balances live on HyperCore. A HyperCore halt or a change to HIP-4 stops legs until it resumes.
- **Elysium.** A young Arbitrum Orbit chain with HyperEVM as parent. Tokens, the market and redeem live there; withdrawals from Elysium to HyperEVM take the challenge period. If Elysium halts, streaks still run and pay into the bridge; redeem waits for Elysium.
- **Thin books at the roll.** A leg can fill partly or not at all. Partial fills play out (`Closing`); no fill closes the streak and returns its capital.
- **Registry trust.** The keeper writes the daily market. The indexer cross-checks it with `outcomeMeta`, and the Safe can freeze it. A wrong write within the window would point legs at a wrong market; freeze stops entries.
- **Relay.** Paying from Elysium depends on Relay. If Relay is down, the app offers paying on HyperEVM.
- **Estimates.** Prices for legs 2 to 5 are estimates (`est.`); the settlement fee estimate (14 bps) is checked on the first real settlement.

## 7. Before the deploy

1. Close every `[ ]` above that is not marked for after the deploy.
2. Owner decisions from brief §14 and `docs/phase0-report.md` §8, including recommendation 5 (leg 1 at the next roll needs a contract change, so decide before the contracts are frozen).
3. Canary limits: `MAX_STAKE_USDC=50`, `TVL_CAP_USDC=1000`, `MAX_LEG_VALUE_USDC=250`.
4. Deploy order and the per-transaction approvals are in `docs/runbook.md`.
