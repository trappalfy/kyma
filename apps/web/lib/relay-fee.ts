"use client";

import { useQuery } from "@tanstack/react-query";
import type { Address } from "viem";
import { SYSTEM } from "@kyma/sdk";
import { ENV } from "./env";
import { ELYSIUM, HYPEREVM } from "./wagmi";

/**
 * Relay fee for moving `stake6` USDC from Elysium to HyperEVM (EXACT_OUTPUT), read from Relay's own quote.
 * Read only: a quote sends nothing. Fee = what the user pays on Elysium minus what arrives on HyperEVM.
 */
export function useRelayFee(user: Address | undefined, stake6: bigint | null, enabled: boolean) {
  return useQuery({
    queryKey: ["relay-fee", user, stake6?.toString()],
    enabled: enabled && !!user && !!stake6 && stake6 > 0n,
    staleTime: 30_000,
    retry: 1,
    queryFn: async () => {
      const res = await fetch(`${ENV.relayApi}/quote`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          user,
          recipient: user,
          originChainId: ELYSIUM.id,
          destinationChainId: HYPEREVM.id,
          originCurrency: SYSTEM.elysium.usdc,
          destinationCurrency: SYSTEM.hyperEvm.usdc,
          amount: stake6!.toString(),
          tradeType: "EXACT_OUTPUT",
        }),
      });
      const j = await res.json();
      if (!res.ok || !j?.details?.currencyIn?.amount) throw new Error("relay-down");
      const in6 = BigInt(j.details.currencyIn.amount);
      return { fee6: in6 > stake6! ? in6 - stake6! : 0n, seconds: Number(j.details.timeEstimate ?? 0) };
    },
  });
}
