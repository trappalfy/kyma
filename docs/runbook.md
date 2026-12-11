# Kyma runbook

What to do when something breaks, and the order of the mainnet deploy. Written for whoever is on call: the owner, or
someone the owner trusts with the admin wallet.

**Admin = the owner wallet** `0x98036E3abe4A436eAEa858C5Ff8f8Af7D21D4694` on both chains (owner decision 2026-12-10, an
EOA, no Safe for now). Wherever this runbook says "the Safe", read "the admin wallet". If ownership later moves to a Safe
(`transferOwnership` + `acceptOwnership`), the steps stay the same.

**Rule above everything here:** every mainnet transaction needs the owner's explicit yes for that specific action,
with the network, the key, the cost and a simulation. That includes the "fix" transactions in this runbook. The keeper in
`live` mode is the only standing exception, and only the owner switches it on.

## 0. Where to look

| Source | What it tells you |
|---|---|
| `kyma.fun/status`, or `GET {INDEXER_URL}/status` | Indexer health, today's markets, contract addresses, keeper mode and last heartbeat, registry mismatches |
| Keeper and indexer logs (`railway logs --service keeper`, `--service indexer`) | Every alert below as an `ALERT` line. There is no webhook (owner decision 2026-12-10); `ALERT_WEBHOOK_URL` can still be set later for Discord or Telegram |
| Keeper log and `apps/keeper/plans/*.json` | Every planned call with its reason, simulation results, book probes, open tickets, balance checks |
| HyperEVM explorer, Elysium explorer | Contract calls, retryable tickets (`ArbRetryableTx` at `0x…006E` on Elysium) |
| `app.hyperliquid.xyz/explorer` | A streak's HyperCore account: USDC and outcome shares |

Restarting the indexer is always safe: it resumes from its saved block cursors and rewrites the same rows. Restarting the
keeper is always safe: every call it makes is idempotent or reverts harmlessly.

## 1. Alerts and what to do

### Keeper down

- **Alert:** `keeper-down` from the indexer (no heartbeat for `KEEPER_STALE_MIN`, 5 minutes by default), or `tick-failed` from the keeper.
- **Effect:** nothing is lost, only delayed. Every keeper call except the registry write is permissionless.
- **Do:** restart the keeper (`pnpm --filter @kyma/keeper start`). Check the RPC (rate limits are the usual cause; see §2).
- **If it stays down across 06:00 UTC:** the registry is not written, so no leg can be entered that day. Those streaks reach their window end, anyone can call `markOutOfBounds`, and they close with their capital. To keep the day, the Safe can point the registry at a backup key with `OutcomeRegistry.setRegistrar(newKey)`, then run the keeper with that key.

### Registry not written by 06:10 UTC

- **Alert:** `registry-late` (indexer and keeper).
- **Check:** keeper log for the `register` calls and their simulation result; `OutcomeRegistry.frozen()`; is the keeper key the current `registrar()`; does it have HYPE for gas.
- **Do:** fix the cause and let the keeper write inside the window (`REGISTRY_WINDOW_MIN`, 60 by default). Outside the window the day cannot be written; see "Keeper down" for the consequence.

### Registry mismatch

- **Alert:** `registry-mismatch-<asset>-<day>`: the outcome or expiry on chain differs from Hyperliquid's `outcomeMeta`.
- **Do first:** Safe calls `OutcomeRegistry.freeze(true)`. With the registry frozen, `enterLeg` reverts, so no money goes into a wrong market.
- **Then:** a registered day cannot be overwritten. Keep the registry frozen until that day's roll window has passed; affected streaks close through `markOutOfBounds` and pay back their capital. Find out why the keeper wrote the wrong value. If the key may be compromised, set a new registrar (`setRegistrar`) before unfreezing. Unfreeze with `freeze(false)`.

### Streak did not enter a leg

- **Alert:** `no-entry-<id>`: the window ended with no slice sent.
- **Usual causes:** price outside `[MIN_LEG_PRICE, MAX_LEG_PRICE]` the whole window, registry missing or frozen, `pauseAll`, keeper down.
- **Effect:** the keeper plans `markOutOfBounds`; the streak becomes `Closed` and is paid its capital. Nothing to fix for that streak. If it happens to many streaks on a normal day, check the keeper and the registry.

### Retryable not executed on Elysium

- **Alert:** `ticket-<id>`: a ticket from the vault is still open on Elysium after `RETRY_STUCK_MIN` (10) minutes.
- **Why it matters:** `update` tickets are replaced by the next update (newer nonce), but a lost `mint` or `settle` is not. A ticket lives 7 days, then it is gone.
- **Check:** `cast call 0x000000000000000000000000000000000000006E "getTimeout(bytes32)(uint256)" <ticketId> --rpc-url $ELYSIUM_RPC_URL`. A revert means it was executed.
- **Do:** with the keeper in `live` it sends `ArbRetryableTx.redeem(ticketId)` itself. By hand, after the owner's yes: `cast send 0x000000000000000000000000000000000000006E "redeem(bytes32)" <ticketId> --rpc-url $ELYSIUM_RPC_URL` from any funded Elysium key (gas is paid in HYPE). Redeem gives the call all the gas you send, so a ticket that ran out of gas at auto-redeem goes through.
- **If it keeps happening:** raise the retryable gas for new tickets with the Safe: `KymaVault.setRetryableGas(gasLimit, gasPerUpdate, maxFeePerGas)` (bounds: 30M, 2M, 1000 gwei).
- **Before 7 days:** if a redeem cannot succeed yet (for example Elysium is halted), `keepalive(ticketId)` extends the lifetime by another 7 days.

### Gas tank low

- **Alert:** `gas-tank`: the vault's HYPE balance is below `gasTankMin`.
- **Effect:** `open` reverts (the app shows opens as paused). Running streaks keep going; tickets for them may fail to be created if the tank is empty.
- **Do:** after the owner's yes, send HYPE to the vault address on HyperEVM (plain transfer, `receive()` accepts it). Size it from recent ticket costs in the keeper log.

### Thin book in the roll window

- **Signal:** keeper book probes show `partial` or `skip` for the usual stake sizes; streaks end their window in `Closing`.
- **Effect:** handled by the contract. A partial fill plays out and pays everything at the end; no fill closes the streak with its capital.
- **Do:** nothing for running streaks. If it lasts, lower `MAX_LEG_VALUE_USDC` or `MAX_STAKE_USDC` with `setParams` (Safe), or `pauseOpens(true)` until books recover.

### Account balance mismatch

- **Alert:** `balance-<id>`: while a leg is held, the streak's HyperCore account does not hold exactly the recorded shares, or holds less USDC than recorded.
- **This should never happen.** Treat it as an incident: `pauseOpens(true)` from the Safe, open the account in the Hyperliquid explorer, compare with `KymaVault.getStreak(id)` and `getLegs(id)`, and collect the account's fills (`userFills`). Do not unpause until the cause is known.

### Elysium halted

- **Signal:** the Elysium RPC returns no new blocks; tickets stay open; the app's Elysium actions fail.
- **Effect:** streaks keep running on HyperEVM and HyperCore. Payouts still bridge out and wait. Tokens, the market and redeem wait for Elysium.
- **Do:** `pauseOpens(true)` (new streaks would wait for their token too). Post a note on X. When Elysium is back, check every open ticket (keeper does it every tick) and redeem stuck ones before their 7 days end, or `keepalive` them. Then `pauseOpens(false)`.

### HyperCore halted, or HIP-4 changes

- **Do:** `pauseOpens(true)`. If leg entries could hit a changed market format, `pauseAll(true)` too: it stops opens and entries, while confirm, settle, payout and updates keep working. Read the Hyperliquid announcement before anything else.

### Relay down

- **Effect:** paying from Elysium fails; the app tells the user and offers paying on HyperEVM. No action needed.

### Indexer down

- **Effect:** the site shows stale markets and empty lists; money is not affected.
- **Do:** restart. It catches up from `cursor:hyperevm` and `cursor:elysium` in its state. A fresh database replays from `HYPEREVM_FROM_BLOCK` and `ELYSIUM_FROM_BLOCK`.

### Key compromise

- **Keeper key:** it holds only HYPE and can only write the registry. Safe: `freeze(true)`, `setRegistrar(newKey)`, check the latest registry writes against `outcomeMeta`, `freeze(false)`.
- **Deployer key:** it has no role after the deploy (ownership is the Safe from the constructor). Move any leftover HYPE.
- **A Safe signer:** rotate the signer in the Safe. Admin powers cannot move streak money in any case (see `docs/security-review.md` §3).

## 2. RPC

Owner decision 2026-12-10: spend as little as possible. Helius was considered and does not fit: it serves Solana only,
not HyperEVM or Elysium.

- **Keeper:** a free Alchemy app with HyperEVM and Elysium mainnet enabled (30M compute units a month, no card) first,
  the public RPC second: `HYPEREVM_RPC_URL=https://hyperliquid-mainnet.g.alchemy.com/v2/<key>,https://rpc.hyperliquid.xyz/evm`
  and the same for `ELYSIUM_RPC_URL`. Several URLs, comma separated: the first serves, the next take over on errors. The
  keeper ticks every 60 s when nothing is due and every 15 s around the 06:00 roll and open entry windows
  (`KEEPER_IDLE_TICK_MS`, `KEEPER_TICK_MS`): about 25k calls a day, roughly 20M compute units a month.
- **Indexer:** the public RPC first, Alchemy second. Its log polling every 4 s would use the whole free budget alone.
- **Site:** the public RPCs, called from each visitor's browser (their own rate limit). Never put a URL with an API key
  into a `NEXT_PUBLIC_*` variable.

The public HyperEVM RPC allows about 100 requests a minute per IP and rate-limits bursts of `eth_getLogs` (`-32005`).
The indexer and keeper scan in spans of 500 blocks with pauses (`INDEXER_LOG_SPAN`, `INDEXER_LOG_PACE_MS`,
`KEEPER_LOG_SPAN`) and back off on errors.

## 3. Keeper dry run: one roll window (owner decision 2026-12-10)

Brief §13 asked for 3 days of `KEEPER_MODE=dry`. The owner shortened it to a short check:

1. One dry tick against mainnet: done 2026-12-10 08:44 UTC. All four daily markets found (BTC, ETH, SOL, HYPE, expiry
   2026-12-11 06:00 UTC), registry plan printed, books probed: 20 to 1,000 USDC filled 98 to 100% on every side,
   5,000 USDC 76 to 100%.
2. One roll window, 05:50 to 07:15 UTC on 2026-12-11, dry, on the build machine: registry plan at 06:00 and the book
   probes in the thinnest minutes. Plans are kept for the go/no-go.
3. After the contracts are deployed: the keeper on Railway stays `dry` for one more 06:00 window with the real registry
   and vault (simulated calls, no reverts), then the owner switches it to `live`.

What to look at in each plan (`apps/keeper/plans/*.json`, or the `railway logs` output):

1. The keeper finds all four daily markets and its registry plan equals `outcomeMeta` (no `MISMATCH` notes).
2. Book probes during the roll window: how much of 20, 50, 250, 1,000 and 5,000 USDC would fill, at what average price.
3. No `tick-failed` alerts; `/status` shows a fresh keeper heartbeat.

## 4. Mainnet deploy (phase 5)

Each numbered step is a separate approval. Simulate, show the owner the output and the cost, wait for the yes.

**Before step 1:** owner decisions from brief §14 are made (done 2026-12-10, see `docs/security-review.md` §7); `.env`
has the owner wallet in `ADMIN_SAFE_HYPEREVM`, `ADMIN_SAFE_ELYSIUM` and `TREASURY_ADDRESS`, the generated deployer and
keeper keys (`DEPLOYER_ADDRESS`, `KEEPER_ADDRESS`), limits `MAX_STAKE_USDC=0`, `TVL_CAP_USDC=0` (no limit),
`MAX_LEG_VALUE_USDC=250`, `MAX_ACTIVE_STREAKS=1000`, `MIN_SLICE_VALUE_USDC=12`, `GAS_TANK_MIN_HYPE=0.1`, the RPC of §2;
the open checks in `docs/security-review.md` are closed. Funded (minimum, owner decision: spend as little as possible):

| Wallet | Network | Amount | For |
|---|---|---|---|
| deployer | HyperEVM | 0.01 HYPE | 10.8M gas; about 0.0012 HYPE at 0.104 gwei, the rest is headroom for a big-block fee spike |
| deployer | HyperCore | 2 USDC (spot send from the owner) | the address must exist on HyperCore to switch on big blocks; the first transfer to a new account costs 1 USDC |
| deployer | Elysium | 0.006 HYPE | 6.8M gas at 0.5 gwei = 0.0034 HYPE |
| keeper | HyperEVM | 0.05 HYPE | registry writes and streak calls: about 0.0003 HYPE per small 3-leg streak |
| keeper | Elysium | 0.003 HYPE | redeeming a stuck retryable by hand, about 0.0002 HYPE each |
| owner | HyperEVM | 0.15 HYPE + gas | the gas tank (step 6) and `initialize` |

Leftovers on the deployer can be sent back after the deploy.

Dry runs on 2026-12-10 against mainnet state: HyperEVM 10.77M gas (registry `0x0141…663C`, vault `0xA1e2…0e9B` at deployer
nonce 0), Elysium 6.83M gas. Total well under 0.01 HYPE at current gas prices.

**Deployed 2026-12-10** (steps 1, 2, 4, 5, 6 done; step 3 and 7 skipped). Deployer spent 0.0034 HYPE in all.

| Contract | Network | Address | First block |
|---|---|---|---|
| KymaVault | HyperEVM | `0xA1e2a5165F627f3297ddC10e38BB7A2AB7ed0e9B` | 53536403 |
| OutcomeRegistry | HyperEVM | `0x0141B114587078Dd958D9294403E788F80f2663C` | 53536342 |
| StreakLogic (library) | HyperEVM | `0x8af3cde29bafbc446b4d25ea194cbaa958bf3a4e` | 53536281 |
| KymaStreaks | Elysium | `0x0141B114587078Dd958D9294403E788F80f2663C` | 21735337 |
| KymaMarket | Elysium | `0xA1e2a5165F627f3297ddC10e38BB7A2AB7ed0e9B` | 21735351 |
| KymaArt | Elysium | `0xF077Ffd554f677087317cc92C6684f979552471D` | 21735324 |

The HyperEVM and Elysium addresses match because the deployer had the same nonces on both chains. Owner and treasury
of every contract: the owner wallet; registrar: the keeper; `initialize` done; gas tank 0.15 HYPE.
On 2026-12-11 the keeper went live, and the owner lowered `gasTankMin` from 0.1 to 0.02 HYPE with `setParams` (tx
`0x939aec045552555925e042e46c29a94f4b339fd77b81175b6d8d5a4fa1d64825`, every other parameter unchanged): 0.15 HYPE now
covers about 26 small streaks before opens pause. Top the tank up as streaks come in.

1. **Big blocks for the deployer.** `KymaVault` needs about 7.3M gas; HyperEVM small blocks carry 3M. Switch the deployer to big blocks with the HyperCore action `evmUserModify { usingBigBlocks: true }`: an L1 action signed by the deployer key (phantom agent, EIP-712 domain `Exchange`, chain id 1337, source `a`) and posted to `https://api.hyperliquid.xyz/exchange`. It costs nothing; check it with `eth_usingBigBlocks`. The deployer must exist on HyperCore first (the 2 USDC send).
2. **HyperEVM contracts:** `cd contracts/hyperevm && forge script script/Deploy.s.sol --rpc-url $HYPEREVM_RPC_URL --sender $DEPLOYER_ADDRESS` (simulation), then the same with `--broadcast --private-key $DEPLOYER_PRIVATE_KEY` after the yes. Export the root `.env` into the shell first (for example `node --env-file=../../.env` wrapping `forge`), since Foundry only reads a `.env` next to `foundry.toml`. About 10.6M gas: StreakLogic, OutcomeRegistry, KymaVault. Write `NEXT_PUBLIC_VAULT_ADDRESS`, `NEXT_PUBLIC_REGISTRY_ADDRESS` and `HYPEREVM_FROM_BLOCK` to `.env`.
3. **Deployer back to small blocks** (optional).
4. **Elysium contracts:** `cd contracts/elysium && forge script script/Deploy.s.sol --rpc-url $ELYSIUM_RPC_URL`, then `--broadcast` after the yes. About 6.8M gas: KymaArt, KymaStreaks, KymaMarket. Write `NEXT_PUBLIC_STREAKS_ADDRESS`, `NEXT_PUBLIC_MARKET_ADDRESS` and `ELYSIUM_FROM_BLOCK`.
5. **Initialize:** the owner wallet calls `KymaVault.initialize(KymaStreaks)` on HyperEVM (one transaction signed in the owner's own wallet). Rerun the HyperEVM script without `--broadcast` to print the calldata.
6. **Gas tank:** send HYPE to the vault. Opens pause below `GAS_TANK_MIN_HYPE` (0.1, enough for about 20 streaks in flight). The tank only pays retryables to
   Elysium and nothing can withdraw it, so send little and top up: 0.15 HYPE to start. Each message takes
   gasLimit x maxFee (400k x 1 gwei = 0.0004 HYPE; a push of n updates takes (400k + 200k n) x 1 gwei); the unused part,
   about 75%, is refunded to the treasury on Elysium. A small 3-leg streak takes about 0.005 HYPE from the tank and
   really spends about 0.0002. The keeper alerts when the tank is below the minimum.
7. **Activation budget (optional):** approve and call `fundActivation(amount6)`. Open fees refill it, and when it is empty a streak pays its own 1 USDC activation, so opens never stop. A few USDC (for example 5) only spares the first users that 1 USDC.
8. **Check:** `/status` shows the contracts; the keeper (still `dry`) simulates its calls without reverts; the next 06:00 UTC registry plan is correct.
9. **Keeper live:** the owner sets `KEEPER_MODE=live` and the sealed `KEEPER_PRIVATE_KEY` on the Railway keeper service (`docs/deploy-railway.md`). The keeper batches vault calls through Multicall3. If one keeper cannot finish the 06:00 window (watch the plan logs), start a second one with `KEEPER_SHARD=1/2` (and the first with `0/2`); shard 0 keeps the registrar key.
10. **Docs and app:** the addresses come from `.env` (`NEXT_PUBLIC_*`); redeploy the site. `NEXT_PUBLIC_APP_LIVE` stays `false`.

## 5. First streaks and launch (phases 6 and 8)

Brief §13: one owner streak with 2 legs and 20 USDC through Relay from Elysium (token minted, listed and cancelled on the
market, paid, redeemed); a second one directly on HyperEVM with Bank 50%. Only after both work does the owner raise the
limits and set `NEXT_PUBLIC_APP_LIVE=true`.
