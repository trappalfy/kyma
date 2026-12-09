# Phase 0 report: mainnet checks and backtest

Date: 2026-12-09. All reads were made on mainnet: HyperEVM 999, Elysium 99901 and the Hyperliquid Info API. No transactions were sent and nothing was spent. Every fact below was checked by a read or a call. The contract-level details are pinned in `docs/contracts-spec.md` ("Verified mainnet facts").

## 1. HIP-4 daily markets

| Question | Answer | How it was checked |
|---|---|---|
| Which daily markets | One `Recurring` priceBinary market per day for BTC, ETH, HYPE and SOL. Description `class:priceBinary\|underlying:BTC\|expiry:YYYYMMDD-0600\|targetPrice:X\|period:1d`. | `outcomeMeta` |
| Settlement | 06:00 UTC, to Hyperliquid's mark price. `settledOutcome` returns `settleFraction` ("1.0" / "0.0") and `details` like `price:47544.7`. | `settledOutcome` for 161 past markets |
| When the next market appears | In `outcomeMeta` right after the old one settles. The indexer and keeper also listen to the WS channel `outcomeMetaUpdates`. | Live observation |
| Encoding | `encoding = 10 * outcome + side`; side 0 = Yes = Up, side 1 = No = Down. Coin `#<enc>`, token `+<enc>`, asset id `100_000_000 + enc`. | `l2Book`, precompiles |
| Books | Yes and No are separate books that mirror each other (No ask = 1 minus Yes bid). Prices have at most 5 significant figures. | `l2Book #647350` / `#647351` |
| Tick and lot | Every size and balance seen is a whole share, so lot = 1 share (`lot8 = 1e8`). It stays a parameter in case it differs. | Books, fills, balances |
| Fees | Buying is free. Settlement costs about 0.14% (2 × 0.07% spot taker) at the base tier, so the UI uses `SETTLE_FEE_EST_BPS = 14`. | `docs/trading/fees` |
| Spot-balance precompile index | `100_000_000 + enc`. It returned 699.00000000 shares for a real holder. | `eth_call 0x…0801` |
| BBO precompile for outcomes | Works with asset `100_000_000 + enc`; prices are × 1e8. | `eth_call 0x…080e` |
| Candles | `candleSnapshot` works for live outcome coins only. For settled coins it returns HTTP 500, so history can't be rebuilt from candles afterwards. | Info API |

## 2. HyperEVM and USDC path

- CoreWriter `0x3333…3333`: version byte `0x01`, 3-byte action id, then `abi.encode`. Action 1 (limit order, TIF 3 = IOC) and action 6 (spot send) are encoded in `packages/sdk/src/corewriter.ts` and in `CoreWriterLib.sol`.
- USDC to HyperCore goes through Circle's CoreDepositWallet `0x6b9e…0a24` (`deposit(uint256,uint32)`), the `evmContract` of USDC in `spotMeta`. USDC back to EVM is a spot send to the system address `0x2000…0000`, in multiples of 100 in 1e8 units.
- A new HyperCore account pays **1 USDC** activation on its first inbound transfer. It can't send CoreWriter actions in the same EVM block it is created, so the deposit and the first order must be separate transactions.
- The public RPC `rpc.hyperliquid.xyz/evm` rate-limits bursts of `eth_getLogs` (error -32005 after a few hundred range queries). The keeper scans in small spans with pauses, but production needs a dedicated RPC ([OWNER] item 6).

## 3. Elysium

- Arbitrum Orbit with ArbOS 116, gas paid in HYPE, parent chain HyperEVM. All bridge addresses from the Kinetiq page exist on chain (listed in `contracts-spec.md` and `.env.example`).
- `confirmPeriodBlocks = 86400`, about 24 h. The protocol never uses the Elysium to HyperEVM direction, so this doesn't affect payouts.
- Retryable ticket lifetime is 604800 s, which is 7 days.
- **Ticket id formula checked on mainnet.** `keccak256(0x69 || rlp(...))` computed from the HyperEVM `InboxMessageDelivered` and `MessageDelivered` events matched three real tickets. Each exists on Elysium as a type 0x69 transaction. One of them is a unit-test fixture (`apps/keeper/test/fixtures`).
- Elysium USDC `0xb47c…0B65` has 6 decimals and `l1Address` = HyperEVM USDC.
- The standard gateway rejects deposit hook data, so payouts use balance accounting on `KymaStreaks`.
- Safe 1.4.1 is deployed on both chains.
- EL1Read / ElysiumCoreWriter: no deployment found. v1 doesn't depend on it.

## 4. Relay

- Elysium 99901 to HyperEVM 999 USDC works, including destination calls (`txs`).
- Quote for 20 USDC: fee about 0.06 USDC (about 0.3%), time estimate about 2 s.
- Relay chain 1337 (Hyperliquid) is reachable for "Move to HyperCore".
- Destination calls run from Relay's multicaller, so `openFor` pulls USDC with `transferFrom` after an `approve` in the same `txs`.

## 5. Backtest

**Data.**
- 161 real settled daily markets, from the 06:00 UTC roll on 2026-10-30 to the one on 2026-12-09. That is 40 full days × 4 assets, plus BTC on 2026-10-30. Past market ids are found by scanning `settledOutcome` around ids collected from traders' fills.
- The brief asked for the whole history since 2026-05-02. That needs a longer id scan; the indexer's gap filler extends it forward from here.
- Entry prices: candles of settled markets are gone (section 1). So the entry price is the VWAP of **real fills in the first hour** after the roll.
  - The fills come from 25 active traders found through `recentTrades` and are deduplicated by trade id.
  - 132 of 161 market-days have at least one fill. SOL coverage is thin: 12 of 40 days.
  - This is a sample, not the whole tape, so volumes below are a **lower bound**.
- From now on the indexer records each market's first-hour VWAP from candles while the market is still live.

### 5.1 Entry price and first-hour activity

| Asset | Days | Up won | Down won | Days with entry px | Up entry px, median | min..max | \|px − 0.50\|, median | First-hour shares (sample), median | First-hour notional USDC (sample), median |
|---|---|---|---|---|---|---|---|---|---|
| BTC | 41 | 15 | 26 | 40 | 0.497 | 0.427..0.708 | 0.019 | 2212 | 1204 |
| ETH | 40 | 15 | 25 | 40 | 0.503 | 0.407..0.609 | 0.016 | 1103 | 545 |
| HYPE | 40 | 16 | 24 | 40 | 0.498 | 0.440..0.601 | 0.011 | 261 | 129 |
| SOL | 40 | 14 | 26 | 12 | 0.498 | 0.461..0.588 | 0.024 | 80 | 40 |

- At the roll a leg costs close to 0.50: the median distance is 1 to 2 cents and the worst was 0.71.
- Live observation on 2026-12-09: in the first 5 minutes after the roll, BTC traded at 0.485 to 0.50 with only 71 shares. **Books are thin at the very start of the window (R1).**
- Late in the day the markets are close to decided. At 22:12 UTC every side was above 0.95 or below 0.06, so the leg-1 bounds of 0.10 to 0.85 block opening a streak until the next roll. This is correct behavior, but it shapes the product. See recommendation 5.

### 5.2 Capacity: stake against the first-hour notional (sample, lower bound)

| Stake | Days where the stake is ≤ 25% of the sampled first-hour notional |
|---|---|
| 20 USDC | 104 of 132 |
| 200 USDC | 48 of 132 |
| 2,000 USDC | 2 of 132 |
| 20,000 USDC | 0 of 132 |

- Order books add resting depth on top of traded volume. At 22:12 UTC the BTC Up book showed about 92k shares within its levels, and HYPE about 46k. But depth near 0.50 at 06:00 is what matters, and the keeper's dry run measures exactly that (`apps/keeper/plans/*.json`, `planEntry` against the live book).
- The canary limits (50 USDC stake, 1,000 USDC TVL) are well inside what fills.

### 5.3 How often streaks would have hit (40 days, consecutive daily markets)

| Asset | Side | 2 in a row | 3 in a row | 4 in a row | 5 in a row |
|---|---|---|---|---|---|
| BTC | Up | 5/40 | 0/39 | 0/38 | 0/37 |
| BTC | Down | 16/40 | 9/39 | 6/38 | 3/37 |
| ETH | Up | 7/39 | 1/38 | 0/37 | 0/36 |
| ETH | Down | 17/39 | 11/38 | 8/37 | 5/36 |
| HYPE | Up | 7/39 | 2/38 | 0/37 | 0/36 |
| HYPE | Down | 14/39 | 7/38 | 4/37 | 1/36 |
| SOL | Up | 7/39 | 1/38 | 0/37 | 0/36 |
| SOL | Down | 18/39 | 11/38 | 7/37 | 4/36 |

The period was falling: Down won about 63% of days. This is one regime, **not a forecast**. For an unbiased coin, 2, 3, 4 and 5 hits in a row happen about 25%, 12.5%, 6.3% and 3.1% of the time.

### 5.4 Realized payout per 1 USDC, real entry prices, 1% open fee and 0.14% settlement fee

Up legs use the sampled Yes VWAP. Down legs use 1 minus that VWAP, which ignores the spread and so slightly flatters Down.

| Asset | Side | Legs | Streaks | All hit | Mean payout per 1 USDC |
|---|---|---|---|---|---|
| BTC | Up | 2 | 39 | 5 | 0.48 |
| BTC | Down | 2 | 39 | 15 | 1.60 |
| BTC | Down | 3 | 38 | 9 | 2.11 |
| ETH | Up | 2 | 39 | 7 | 0.70 |
| ETH | Down | 3 | 38 | 11 | 2.34 |
| HYPE | Down | 3 | 38 | 7 | 1.47 |

The median payout is 0 in every row: most streaks lose the stake. The public site doesn't show these averages; they depend on the regime.

## 6. Recommendations

1. **`SLIP_BPS = 150`.** Entry prices sit 1 to 2 cents from 0.50 and spreads at the roll are about 2 cents, so 1.5% over the best ask buys through the top of the book without chasing. The hard bound is 500.
2. **`ROLL_WINDOW_MIN = 60`, `ROLL_SLICES = 6`.** The first minutes are thin (71 shares in 5 minutes on BTC), and liquidity builds over the hour. Slices spaced over 60 minutes avoid paying for the empty start. Revisit once `planEntry` dry runs at 06:00 show the fill curve.
3. **`MAX_LEG_VALUE_USDC = 250` during the canary**, instead of the code default of 25,000. With the sample, 200 USDC per leg is already a quarter of the first-hour notional on most days. Raise it with real fill data.
4. **`MAX_LEG_PRICE = 0.85`, `MIN_LEG_PRICE = 0.10`.** No roll-window entry was outside 0.41 to 0.71, so the bounds only bind late in the day.
5. **Product [OWNER]:** in the evening every first leg is out of bounds. Option: "Leg 1 starts at the next roll", where the streak waits in Pending and buys leg 1 in the next roll window like every other leg. Today a Pending streak targets the current day's market, and `markOutOfBounds` closes it if nothing can be bought. The option therefore needs a contract change: leg 1 must target the next day when the streak opens after a cutoff. Decide before the contracts are frozen.
6. **Dedicated RPC for the keeper and indexer** (public HyperEVM RPC rate-limits log scans).

## 7. Still to verify before deploy [VERIFY]

- CoreDepositWallet `destinationDex` value for the spot dex (`type(uint32).max` assumed). Read Circle's docs or make one owner-approved small deposit.
- The exact settlement fee charged on outcome shares at Kyma's fee tier. Check the first real settlement against `SETTLE_FEE_EST_BPS = 14`.
- Elysium explorer URL formats for `/address/` and `/token/…/instance/…`. The explorer returns 429 to automated reads; check by hand.
- Hyperliquid explorer address URL (`app.hyperliquid.xyz/explorer/address/<addr>` assumed).
- Relay limits: the largest Elysium to HyperEVM amount per quote.
- Lot size if Hyperliquid ever allows fractional outcome shares (it stays a parameter).

## 8. Owner decisions [OWNER]

These come from brief §14 and are still open:
1. Fees and treasury address.
2. Safe signers and threshold on both chains.
3. Who holds the deployer and keeper keys, and where the keeper runs.
4. Starting gas tank.
5. Limits after the canary.
6. RPC provider.
7. Confirm immutable contracts without proxies.
8. Token role, ticker and CA.
9. X handle, terms, privacy, geoblocking, bug bounty.
10. Original vector of the mark.

New from this phase:
- Recommendation 5 (leg 1 at the next roll).
- Who tops up the activation budget (`fundActivation`).
- The alert webhook (Telegram or Discord).
