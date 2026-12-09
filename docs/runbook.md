# Kyma runbook

What to do when something breaks, and the order of the mainnet deploy. Written for whoever is on call: the owner, or
someone the owner trusts with the Safe.

**Rule above everything here:** every mainnet transaction needs the owner's explicit yes for that specific action,
with the network, the key, the cost and a simulation. That includes the "fix" transactions in this runbook. The keeper in
`live` mode is the only standing exception, and only the owner switches it on.

## 0. Where to look

| Source | What it tells you |
|---|---|
| `kyma.fun/status`, or `GET {INDEXER_URL}/status` | Indexer health, today's markets, contract addresses, keeper mode and last heartbeat, registry mismatches |
| Alert webhook (`ALERT_WEBHOOK_URL`) | Every alert below, deduplicated per hour |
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

The public HyperEVM RPC rate-limits bursts of `eth_getLogs` (`-32005`). The indexer and keeper scan in spans of 500 blocks
with pauses (`INDEXER_LOG_SPAN`, `INDEXER_LOG_PACE_MS`, `KEEPER_LOG_SPAN`) and back off on errors. For production use a
dedicated RPC [OWNER] and set `HYPEREVM_RPC_URL` and `ELYSIUM_RPC_URL`.

## 3. Keeper dry run: 3 days, run by the owner

Brief §13 asks for 3 days of `KEEPER_MODE=dry` on live mainnet data before the deploy. It has to run on the keeper machine;
it could not finish inside the build session.

```sh
pnpm install
pnpm --filter @kyma/indexer start        # terminal 1, http://localhost:8787/status
pnpm --filter @kyma/keeper start         # terminal 2, KEEPER_MODE=dry (default)
```

Check once a day, best between 06:00 and 07:00 UTC:

1. The keeper finds all four daily markets and its registry plan equals `outcomeMeta` (no `MISMATCH` notes).
2. Book probes during the roll window: how much of 20, 50, 200, 1,000 and 5,000 USDC would fill, at what average price.
3. No `tick-failed` alerts; `/status` shows a fresh keeper heartbeat.

Keep the plans folder; summarise depth and fill in `docs/keeper-dry-run.md` for the go/no-go.

## 4. Mainnet deploy (phase 5)

Each numbered step is a separate approval. Simulate, show the owner the output and the cost, wait for the yes.

**Before step 1:** owner decisions from brief §14 are made; Safes exist on HyperEVM and Elysium; `.env` has
`ADMIN_SAFE_HYPEREVM`, `ADMIN_SAFE_ELYSIUM`, `TREASURY_ADDRESS`, `KEEPER_ADDRESS`, canary limits (`MAX_STAKE_USDC=50`,
`TVL_CAP_USDC=1000`, `MAX_LEG_VALUE_USDC=250`); the open checks in `docs/security-review.md` are closed.

1. **Big blocks for the deployer.** `KymaVault` needs about 7.3M gas; HyperEVM small blocks carry 3M. Switch the deployer to big blocks with the HyperCore action `evmUserModify { usingBigBlocks: true }` [VERIFY the exact steps on the day].
2. **HyperEVM contracts:** `cd contracts/hyperevm && forge script script/Deploy.s.sol --rpc-url $HYPEREVM_RPC_URL` (simulation), then the same with `--broadcast` and the deployer key after the yes. About 10.6M gas: StreakLogic, OutcomeRegistry, KymaVault. Write `NEXT_PUBLIC_VAULT_ADDRESS`, `NEXT_PUBLIC_REGISTRY_ADDRESS` and `HYPEREVM_FROM_BLOCK` to `.env`.
3. **Deployer back to small blocks** (optional).
4. **Elysium contracts:** `cd contracts/elysium && forge script script/Deploy.s.sol --rpc-url $ELYSIUM_RPC_URL`, then `--broadcast` after the yes. About 6.8M gas: KymaArt, KymaStreaks, KymaMarket. Write `NEXT_PUBLIC_STREAKS_ADDRESS`, `NEXT_PUBLIC_MARKET_ADDRESS` and `ELYSIUM_FROM_BLOCK`.
5. **Initialize:** the HyperEVM Safe calls `KymaVault.initialize(KymaStreaks)`. Rerun the HyperEVM script without `--broadcast` to print the calldata.
6. **Gas tank:** send HYPE to the vault (amount [OWNER]).
7. **Activation budget:** approve and call `fundActivation(amount6)` (1 USDC per new streak account) [OWNER: who funds].
8. **Check:** `/status` shows the contracts; the keeper (still `dry`) simulates its calls without reverts; the next 06:00 UTC registry plan is correct.
9. **Keeper live:** the owner sets `KEEPER_MODE=live` with `KEEPER_PRIVATE_KEY` on the keeper machine.
10. **Docs and app:** the addresses come from `.env` (`NEXT_PUBLIC_*`); redeploy the site. `NEXT_PUBLIC_APP_LIVE` stays `false`.

## 5. First streaks and launch (phases 6 and 8)

Brief §13: one owner streak with 2 legs and 20 USDC through Relay from Elysium (token minted, listed and cancelled on the
market, paid, redeemed); a second one directly on HyperEVM with Bank 50%. Only after both work does the owner raise the
limits and set `NEXT_PUBLIC_APP_LIVE=true`.
