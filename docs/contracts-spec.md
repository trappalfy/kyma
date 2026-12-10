# Kyma contracts: implementation spec (v1)

Source of truth for product rules: `KYMA-BRIEF.md` §2–§4, §6. This file pins the decisions made after
phase 0 mainnet reads (`docs/phase0-report.md`). Mainnet only: HyperEVM 999, Elysium 99901.
No testnet chain ids, RPCs or addresses anywhere.

## Units (in every name)

| suffix | meaning |
|---|---|
| `amount6`, `*6` | USDC, 6 decimals (EVM USDC on HyperEVM and Elysium) |
| `*8` | HyperCore fixed point 1e8: USDC on HyperCore (`weiDecimals` 8), prices `px8`, shares `sz8`, settle fraction `sf8` |
| `bps` | 10_000 = 100% |

Rounding is identical to `packages/core/src/math.ts`: shares floor to lot, cost ceil to 1e-6, payouts floor,
open fee floor, bank floor. `StreakMath.sol` must match `packages/core/vectors/*.json` bit for bit.

## Verified mainnet facts (phase 0, 2026-12-09)

- CoreWriter `0x3333…3333`, `sendRawAction(bytes)`. Encoding: `0x01` version byte, 3-byte big-endian action id, raw `abi.encode` of fields.
  - action 1 limit order `(uint32 asset, bool isBuy, uint64 limitPx, uint64 sz, bool reduceOnly, uint8 encodedTif, uint128 cloid)`; tif 3 = Ioc; px and sz × 1e8.
  - action 6 spot send `(address destination, uint64 token, uint64 wei)`.
  - CoreWriter order actions are delayed a few seconds on HyperCore; results are only visible in a **later** EVM block.
- Read precompiles (staticcall, invalid input reverts and burns all gas given to the frame; always pass a gas cap, e.g. 50_000):
  - `0x…0801` spot balance `(address user, uint64 token) -> (uint64 total, uint64 hold, uint64 entryNtl)`. USDC token = 0 (8 decimals). **Outcome token index = 100_000_000 + encoding** (verified: returns 699.00000000 shares for a real holder).
  - `0x…080e` BBO `(uint32 asset) -> (uint64 bid, uint64 ask)` **works for outcome asset ids** (`100_000_000 + encoding`), px × 1e8.
  - `0x…0809` L1 block number, `0x…0810` core user exists `(address) -> bool`.
- Outcome encoding: `encoding = 10*outcome + side`, side 0 = Yes = Up, side 1 = No = Down. Asset id `100_000_000 + encoding`.
- Outcome books trade **whole shares** (all sizes and balances observed are integers) -> default `lot8 = 1e8`. Keep lot a parameter.
- HyperCore prices: max 5 significant figures (use `roundSigFigsDown`).
- USDC HyperEVM `0xb88339CB7199b77E23DB6E890353E22632Ba630f` (6 decimals).
- Circle CoreDepositWallet (from `spotMeta` USDC `evmContract`) `0x6b9e773128f453f5c2c60935ee2de2cbc5390a24`, proxy, has
  `deposit(uint256 amount, uint32 destinationDex)` and `depositFor(address,uint256,uint32)`, `token()` = USDC.
  Use `destinationDex = type(uint32).max` for **spot** [VERIFY against Circle docs before deploy; spot balance is what we read].
- HyperCore -> EVM for USDC: spot send (action 6) of token 0 to system address `0x2000000000000000000000000000000000000000`;
  `evm_extra_wei_decimals = -2` -> send a multiple of 100 (in 1e8 units); the EVM side credits 6-decimal USDC to the sender address.
- New HyperCore account: first inbound transfer pays **1 USDC** activation. An account **cannot send CoreWriter actions until it exists before the EVM block is built** -> deposit and the first order must be in different transactions (keeper does `enterLeg` later anyway).
- Elysium (Arbitrum Orbit, ArbOS 116, native gas HYPE, parent = HyperEVM):
  - HyperEVM side: Rollup `0x508C…D217` (`confirmPeriodBlocks = 86400` ≈ 24 h), Bridge `0x503D…16B6`, Inbox `0xce59…2cff`,
    Outbox `0xeC6B…2728`, GatewayRouter `0x5D24…68c0`, ERC20 gateway `0xd97B…122c`.
  - Elysium side: GatewayRouter `0x61Eb…4d17`, ERC20 gateway `0x5DC8…1aF1f`, USDC `0xb47c4C8F73F009CC0C0d3f92B388d13E293F0B65`
    (6 decimals, `l1Address` = HyperEVM USDC), ArbRetryableTx `0x…006E` (ticket lifetime 604800 s = 7 days).
  - The standard ERC20 gateway rejects deposit call-hook data (`EXTRA_DATA_DISABLED`) -> no hook on Elysium; use balance accounting.
- Relay supports Elysium 99901 -> HyperEVM 999 USDC with destination calls (`txs`). Destination calls run from Relay's
  multicaller, so `openFor` **pulls** USDC with `transferFrom(msg.sender)` after an `approve` the Relay `txs` include.
  (Brief said "balance reconciliation"; pull is used instead because a balance sweep lets anyone claim stray USDC.)
- Safe 1.4.1 singleton and proxy factory are deployed on both chains.

## HyperEVM (999)

### `KymaVault` (immutable, no proxy)

Roles: `admin` (owner wallet, an EOA by owner decision 2026-12-10; two-step transfer, so it can move to a Safe later), `registrar` (keeper key, only for `OutcomeRegistry`). Everything else permissionless.

Storage per streak (`streakId` = sequential from 1):
```
owner (Elysium recipient), account (StreakAccount), legs[5] packed (uint8 underlyingIndex, uint8 side), nLegs,
bankBps, stake6, fee6, status, currentLeg (0-based), capital6 (C_i), banked6 (B_i), rest6,
per-leg: outcome (uint32), expiry (uint64), shares8, cost8, px8 (avg fill), result (0 none,1 hit,2 miss,3 partial), payout8
coreUsdcAtLegStart8 (USDC on the account before the leg's orders), slicesSent bitmap, updateNonce
```
Status enum (never reorder; mirrored in TS `STREAK_STATUSES` and `KymaStreaks`):
`Pending, Live, Rolling, Won, Busted, Closing, Closed, Paid, Redeemed`.

Functions:
- `open(Leg[] legs, uint16 bankBps, uint256 stake6, address elysiumRecipient)`: pulls USDC from caller.
- `openFor(address owner, Leg[] legs, uint16 bankBps, uint256 stake6)`: same, pulls from `msg.sender` (Relay).
- Checks: 2 ≤ legs ≤ 5; underlying in whitelist; bank ∈ {0, 2500, 5000}; `minStake ≤ stake ≤ maxStake`; `tvl + stake ≤ tvlCap`;
  `activeStreaks < maxActive`; not `pausedOpens`/`pausedAll`; gas tank `address(this).balance ≥ gasTankMin` (else revert, UI shows paused).
- Fee: `fee6 = stake6 * openFeeBps / 10000` -> `feesAccrued6`. Capital `C_1 = stake6 - fee6`.
- Clone: pop free clone from pool, else `Clones.clone(accountImpl)` and pay the **1 USDC activation from `feesAccrued6`**
  (open fees land there too; anyone can top up with `fundActivation(amount6)`). If the budget is below 1 USDC the streak
  pays the activation itself: `fee6 += 1 USDC`, `C_1 = stake6 - fee6`, so opens never stop (owner decision 2026-12-10).
- Clone deposits `C_1` (+1 USDC if new) to HyperCore via CoreDepositWallet.
- Sends retryable `KymaStreaks.mint(owner, streakId, legsPacked, nLegs, stake6, bankBps, account)` to Elysium.
- `enterLeg(streakId, uint8 slice)`: permissionless. Leg market comes from `OutcomeRegistry` (day, underlying).
  Leg 1: within one roll window after the open while `expiry - now ≥ minTimeToExpiry` (today's market, slices sent
  right away). If it could not start then (evening: price out of bounds or too close to expiry) it waits in `Pending`
  for the next roll window `[nextSettleTime(openTime), +rollWindowMin)` and takes that day's market with spaced slices,
  like every other leg (owner decision 2026-12-10, phase 0 rec 5). A price swing back into bounds later the same
  evening cannot pull it into today's market.
  Legs 2+: only inside the roll window `[settleTime, settleTime + rollWindowMin)`; slice k not before `windowStart + k*window/slices`.
  Limit price computed **on chain** from BBO ask: `min(ask*(1+slipBps), maxLegPx)`, 5 sig figs; revert if `ask > maxLegPx` or `ask < minLegPx` or ask==0.
  Size: `floorLot((capitalForSlice6 * 1e10) / limitPx8)`; cloid = `uint128(uint256(keccak256(streakId, leg, slice)))`. Each slice once.
  Status -> `Rolling` during entry.
- `confirmLeg(streakId)`: reads account balances (USDC 8, outcome token 8). `shares8 = tokenBal`, `cost8 = usdcAtStart - usdcNow`,
  `px8 = cost8*1e8/shares8`. Allowed after at least one slice and a later block. After window end (or after all slices):
  if `cost8 < minFillBps * capital` -> `Closing` (bought shares play out, then everything pays); if no shares and price stayed out of bounds -> `Closing`.
  Else `Live`.
- `markOutOfBounds(streakId)`: anyone, after window end with zero fills -> `Closed` (no shares) and immediately payable.
  For `Pending` the window end is the end of the first roll window after the open (`nextSettleTime(openTime) + rollWindow`).
- `settleLeg(streakId)`: after expiry: outcome token balance must be 0 (HyperCore auto-settled). `payout8 = usdcNow - usdcAfterEntry`.
  Result: 0 -> miss; `≥ 0.9*shares` -> hit; else partial. Then core math: `T = payout + rest`; last leg or miss -> finished
  (`Won`/`Busted`/`Closed`); else bank `b*T`, `C_{i+1} = T - bank`, apply `maxLegValue` (excess to bank), status `Rolling` for next day.
  Fractional and `T < minStake` -> `Closed`.
- `payout(uint256[] ids)`: finished streaks: step A `requestWithdraw` (clone spot-sends USDC 8 rounded down to ×100 to `0x2000…0000`);
  step B (later block, clone EVM USDC balance > 0): clone transfers to vault, vault bridges to `KymaStreaks` through GatewayRouter
  `outboundTransfer(USDC, streaks, amount6, gasLimit, maxFeePerGas, abi.encode(maxSubmissionCost, ""))` and sends retryable
  `settle(streakId, amount6, cumBridged6)`. Status `Paid`. Clone returns to pool when its HyperCore USDC < 1e-6 and no outcome tokens.
- `pushUpdates(uint256[] ids)`: one retryable `KymaStreaks.update(Update[])` carrying `(streakId, updateNonce, status, currentLeg, legs results, px8s, shares8s, value6, banked6, outcomes, expiries)`.
- Admin: `pauseOpens(bool)`, `pauseAll(bool)` (pauseAll still allows settle/payout), `setUnderlying(i, bool)`, `setParams(Params)` within
  bounds (openFee ≤ 200 bps, slip ≤ 500, maxLegPx ≤ 0.95, minLegPx ≥ 0.01, window ≤ 180 min, slices ≤ 24), `setRetryableGas(gasLimit, maxFeePerGas)`,
  `withdrawFees(to, amount6)` (only from `feesAccrued6`, to `treasury`), `setTreasury`. **No function moves streak money anywhere else.**
- `initialize(address kymaStreaksOnElysium)` once; Inbox, GatewayRouter, USDC, CoreDepositWallet, CoreWriter are immutable constructor args.
- Gas tank: `receive()` accepts HYPE; retryables are paid from the contract balance.

### `StreakAccount` (EIP-1167 clone)

`initialize(vault)` once; every function `onlyVault`:
- `depositToCore(amount6)`: approve + `CoreDepositWallet.deposit(amount6, type(uint32).max)`.
- `buy(uint32 asset, uint64 limitPx8, uint64 sz8, uint128 cloid)`: action 1, `isBuy=true`, `reduceOnly=false`, tif 3. Asset must be ≥ 100_000_000 (outcomes only).
- `withdrawToEvm(uint64 amount8)`: action 6 to `0x2000…0000`, token 0.
- `sweepToVault()`: EVM USDC balance to vault only.
No other actions. Phase 2 (action 9 agent) is **not** in v1.

### `OutcomeRegistry`

`register(uint32 day, uint8 underlying, uint32 outcome, uint64 expiry)` by `registrar` only, inside `[06:00, 06:00+window)` UTC of the
market's creation day. Checks: expiry > last expiry for that underlying, expiry % 86400 == 6h, outcome unused, not frozen.
`freeze(bool)` by admin. `marketOf(day, underlying)`. `day = expiry / 86400`. Events for the indexer to cross-check with `outcomeMeta`.

### Libraries

`CoreWriterLib` (encoders, byte-exact tests), `HyperCoreRead` (gas-capped staticcalls with length checks), `StreakMath` (mirror of
`packages/core`), `ElysiumBridgeLib` (retryable + gateway helpers, `AddressAliasHelper`).

## Elysium (99901)

### `KymaStreaks` (ERC-721 "Kyma Streak", symbol "KYMA-S")

- `vaultAlias = applyL1ToL2Alias(kymaVault)`; `mint`, `update`, `settle` only from `vaultAlias`. Idempotent: mint once per id;
  update applies only if `nonce > stored`; settle once.
- Mirror per token: legs, results, px8, shares8, outcomes, expiries, value6, banked6, status, account, updateNonce, payout6, cumBridged6.
- `redeem(tokenId)`: holder only, status `Paid`, and `usdc.balanceOf(this) + totalRedeemed6 ≥ cumBridged6(token)` (all USDC bridged up to
  this payout has arrived); burns, transfers `payout6`. Otherwise revert `PayoutOnItsWay`.
- `tokenURI` -> `KymaArt.render(view)` (base64 JSON + SVG).
- `updateNonce(tokenId)` and `statusOf(tokenId)` views for `KymaMarket`.

### `KymaArt`

Five shapes from `packages/ui/src/brand/kyma-mark-parts-chain.svg` (≈2 KB of path data, viewBox 0 0 1000 1020.4). Rules (brief §4.2):
hit = filled `#0A0A0B`; current = water level (clipPath rect) by elapsed fraction of the leg's day; future = outline; unused legs (n<5) = 15% opacity;
busted leg = outline `#FF4D2E`. Background `#06EEF0`. Bottom mono line `KYMA · STREAK #{id} · {M}×` (M with 2 decimals).

### `KymaMarket`

`list(tokenId, price6, expiry)` (seller keeps the token; market needs approval), `buy(listingId, expectedUpdateNonce)`, `cancel(listingId)`.
Invalid if owner changed, update nonce changed, expired, or status `Busted`/`Redeemed`. Fee `marketFeeBps` from seller to treasury.

## Tests required (Foundry)

- Unit with mocks: MockCoreWriter (records actions), MockPrecompiles (programmable balances / BBO at the real addresses via `vm.etch`),
  MockCoreDepositWallet, MockInbox/MockGateway delivering retryables through the alias to the Elysium contracts in the same test.
- Full lifecycle: open -> leg 1 -> confirm -> settle (hit/miss/fractional) -> roll -> … -> payout -> mint/update/settle on Elysium -> redeem.
- Bank 0/25/50, partial fill, out-of-bounds price, `Closing`, `maxLegValue`.
- Invariants: USDC leaves only via allowed routes; payout only to token holder; admin cannot move streak money; retryable replay is harmless.
- Byte-exact CoreWriter encoding vs the docs layout.
- Vectors: read `packages/core/vectors/example-3-7.json` and `random.json` and match `StreakMath`.
- Fork tests (`--fork-url` HyperEVM / Elysium mainnet RPC) with system addresses etched; skipped when no RPC env is set.
- Deploy scripts default to simulation; never `--broadcast` without the owner's explicit yes.
