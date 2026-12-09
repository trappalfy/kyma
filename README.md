# Kyma

Five-leg streaks on Hyperliquid's daily HIP-4 markets. Pick two to five days of BTC, ETH, HYPE or SOL Up or Down; the stake
rides from one daily market to the next while you keep calling it right. Contracts on HyperEVM and Elysium, site and
app at `kyma.fun`.

**Mainnet only.** There is no testnet configuration anywhere in this repository. Reading mainnet, local forks, tests and
dry runs are fine; **any mainnet transaction needs the owner's explicit yes for that specific transaction.**

## Layout

```
apps/
  web/        Next.js site (/, /docs, /learn, /status) and app (/app: Build, Streaks, Market, Feed), with the beginner tour
  indexer/    Fastify API + WS: daily markets, history, sample streaks, contract events (streaks, listings, feed), /status
  keeper/     Permissionless duties, registry writes, retryable watch, alerts. KEEPER_MODE=dry by default
packages/
  core/       Streak math (mirrored by the contracts), params, statuses, test vectors
  sdk/        Chains, addresses, Hyperliquid info client, CoreWriter encoding, Relay client, generated ABIs, API types
  ui/         Brand assets (the five-leg mark)
contracts/
  hyperevm/   KymaVault, StreakLogic, StreakAccount, OutcomeRegistry (Foundry)
  elysium/    KymaStreaks (ERC-721), KymaMarket, KymaArt (Foundry)
docs/         phase0-report, contracts-spec, security-review, runbook
scripts/      check-mainnet-only, check-copy, gen-abis
```

## Run it locally

Node 22+, pnpm 12, Foundry for the contracts.

```sh
pnpm install
cp .env.example .env                       # fill only what you need; secrets stay in .env, never in git

pnpm --filter @kyma/indexer start          # http://localhost:8787/status (reads Hyperliquid mainnet)
pnpm --filter @kyma/web dev                # http://localhost:3000
pnpm --filter @kyma/keeper start           # dry: plans and simulates, sends nothing
```

Until the contracts are deployed and their addresses are in `.env`, the app runs in preview: live markets and history are
real, every send button simulates, and streaks, listings and the feed are honestly empty.

First-time history for the hero and sample streaks: `pnpm --filter @kyma/indexer backfill`.

## Tests and checks

```sh
pnpm test                                  # core vectors, sdk, indexer, keeper (vitest)
pnpm typecheck
pnpm check:mainnet-only                    # no testnet chain ids, RPCs or variables
pnpm check:copy                            # site copy rules (no "audited", no unknown tickers, no long dashes...)
pnpm --filter @kyma/web build

cd contracts/hyperevm && forge test        # unit, lifecycle, vectors, CoreWriter bytes, invariants
cd contracts/elysium  && forge test
```

Contract setup, fork tests and deploy simulation: `contracts/README.md`. After changing a contract, run `forge build`
and `pnpm abis` to regenerate `packages/sdk/src/abi`.

## Docs

- `docs/phase0-report.md`: verified mainnet facts, backtest, parameter recommendations, open `[VERIFY]` and `[OWNER]` items.
- `docs/contracts-spec.md`: what the contracts do.
- `docs/security-review.md`: internal pre-mainnet checklist. Kyma has had no external audit.
- `docs/runbook.md`: alerts, incidents, the 3-day keeper dry run, and the deploy order.
- User-facing docs live in the site under `/docs`; the beginner course is `/learn`, and the app has a guided tour.

## Rules for contributors

- Keys (deployer, keeper) only in `.env` on the machine that uses them; never in the repo, logs or the web bundle.
- No `--broadcast`, no keeper `live` mode, no `NEXT_PUBLIC_APP_LIVE=true` without the owner.
- Elysium token addresses come from `packages/sdk` constants only. Elysium has look-alike USDC and WHYPE tokens.
- Copy: never "audited", "risk-free", "guaranteed"; tickers only BTC, ETH, HYPE, SOL.
