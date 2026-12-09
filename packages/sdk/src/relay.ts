/**
 * Relay client for "Pay from Elysium" (brief §2.3). Checked on 2026-12-09: Relay lists Elysium 99901 with
 * USDC 0xb47c…0B65 and accepts destination calls (`txs`) on HyperEVM 999.
 * Destination calls run from Relay's multicaller, so the batch is [USDC.approve(vault, stake), vault.openFor(...)].
 */
import type { Address, Hex } from "viem";
import { ELYSIUM_CHAIN_ID, HYPEREVM_CHAIN_ID } from "./chains";
import { SYSTEM } from "./addresses";

export interface RelayTx {
  to: Address;
  value: string;
  data: Hex;
}

export interface RelayStepItem {
  status: string;
  data: { from: Address; to: Address; data: Hex; value: string; chainId: number; gas?: string; maxFeePerGas?: string };
  check?: { endpoint: string; method: string };
}

export interface RelayQuote {
  steps: { id: string; action: string; description: string; kind: string; requestId?: string; items: RelayStepItem[] }[];
  fees: Record<string, { amount: string; amountFormatted: string; amountUsd: string; currency?: { symbol: string } }>;
  details: {
    timeEstimate: number;
    currencyIn: { amount: string; amountFormatted: string };
    currencyOut: { amount: string; amountFormatted: string; minimumAmount?: string };
    totalImpact?: { usd: string; percent: string };
  };
}

export class RelayClient {
  constructor(
    private readonly api = "https://api.relay.link",
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  /** Quote: user pays USDC on Elysium so exactly `stake6` USDC reaches the destination calls on HyperEVM. */
  async quoteOpen(params: { user: Address; stake6: bigint; txs: RelayTx[]; recipient: Address }): Promise<RelayQuote> {
    const body = {
      user: params.user,
      originChainId: ELYSIUM_CHAIN_ID,
      destinationChainId: HYPEREVM_CHAIN_ID,
      originCurrency: SYSTEM.elysium.usdc,
      destinationCurrency: SYSTEM.hyperEvm.usdc,
      amount: params.stake6.toString(),
      tradeType: "EXACT_OUTPUT",
      recipient: params.recipient,
      txs: params.txs,
    };
    const res = await this.fetchImpl(`${this.api}/quote`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const json = await res.json();
    if (!res.ok || !json?.steps) throw new RelayUnavailableError(json?.message ?? `Relay ${res.status}`);
    return json as RelayQuote;
  }

  /** Quote for moving a payout from Elysium to HyperCore (destination chain 1337 = Hyperliquid on Relay). */
  async quoteToHyperCore(params: { user: Address; amount6: bigint; recipient: Address }): Promise<RelayQuote> {
    const res = await this.fetchImpl(`${this.api}/quote`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        user: params.user,
        originChainId: ELYSIUM_CHAIN_ID,
        destinationChainId: 1337,
        originCurrency: SYSTEM.elysium.usdc,
        destinationCurrency: "0x00000000000000000000000000000000",
        amount: params.amount6.toString(),
        tradeType: "EXACT_INPUT",
        recipient: params.recipient,
      }),
    });
    const json = await res.json();
    if (!res.ok || !json?.steps) throw new RelayUnavailableError(json?.message ?? `Relay ${res.status}`);
    return json as RelayQuote;
  }

  async status(requestId: string): Promise<{ status: string; inTxHashes?: string[]; txHashes?: string[] }> {
    const res = await this.fetchImpl(`${this.api}/intents/status/v2?requestId=${requestId}`);
    return res.json();
  }
}

export class RelayUnavailableError extends Error {}

/** Sum of Relay fees in USDC 1e6 (relayer + app), for the ticket's "Relay fee" line. */
export function relayFee6(q: RelayQuote): bigint {
  const inAmt = BigInt(q.details.currencyIn.amount);
  const outAmt = BigInt(q.details.currencyOut.amount);
  return inAmt > outAmt ? inAmt - outAmt : 0n;
}
