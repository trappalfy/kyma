"use client";

/**
 * Elysium-side actions for holders (only when CONTRACTS_LIVE): list, cancel, buy, redeem, move a payout to HyperCore.
 * ABIs come from the compiled contracts (packages/sdk/src/abi). Every transaction is signed in the wallet.
 */
import { erc20Abi, type Address, type Hex } from "viem";
import { getAccount, readContract, sendTransaction, switchChain, waitForTransactionReceipt, writeContract } from "wagmi/actions";
import { SYSTEM, kymaMarketAbi, kymaStreaksAbi } from "@kyma/sdk";
import { wagmiConfig, ELYSIUM } from "./wagmi";
import { ENV } from "./env";

const STREAKS_ABI = kymaStreaksAbi;
const MARKET_ABI = kymaMarketAbi;

function need(addr: Address | undefined, what: string): Address {
  if (!addr) throw new Error(`${what} address is not set.`);
  return addr;
}

async function onElysium() {
  if (getAccount(wagmiConfig).chainId !== ELYSIUM.id) await switchChain(wagmiConfig, { chainId: ELYSIUM.id });
}

async function send(hash: Hex) {
  const r = await waitForTransactionReceipt(wagmiConfig, { chainId: ELYSIUM.id, hash });
  if (r.status !== "success") throw new Error("The transaction failed on Elysium.");
  return r;
}

export async function listStreak(tokenId: bigint, price6: bigint, expirySec: number) {
  const streaks = need(ENV.addresses.streaks, "Streaks");
  const market = need(ENV.addresses.market, "Market");
  await onElysium();
  const approved = await readContract(wagmiConfig, { chainId: ELYSIUM.id, address: streaks, abi: STREAKS_ABI, functionName: "getApproved", args: [tokenId] });
  if (approved.toLowerCase() !== market.toLowerCase()) {
    await send(await writeContract(wagmiConfig, { chainId: ELYSIUM.id, address: streaks, abi: STREAKS_ABI, functionName: "approve", args: [market, tokenId] }));
  }
  await send(
    await writeContract(wagmiConfig, { chainId: ELYSIUM.id, address: market, abi: MARKET_ABI, functionName: "list", args: [tokenId, price6, BigInt(expirySec)] }),
  );
}

export async function cancelListing(listingId: bigint) {
  const market = need(ENV.addresses.market, "Market");
  await onElysium();
  await send(await writeContract(wagmiConfig, { chainId: ELYSIUM.id, address: market, abi: MARKET_ABI, functionName: "cancel", args: [listingId] }));
}

/** Buy with the nonce the buyer saw: if the streak changed since, the contract refuses (brief §4.4). */
export async function buyListing(listingId: bigint, price6: bigint, expectedUpdateNonce: number) {
  const market = need(ENV.addresses.market, "Market");
  const owner = getAccount(wagmiConfig).address;
  if (!owner) throw new Error("Connect a wallet first.");
  await onElysium();
  const allowance = await readContract(wagmiConfig, {
    chainId: ELYSIUM.id,
    address: SYSTEM.elysium.usdc,
    abi: erc20Abi,
    functionName: "allowance",
    args: [owner, market],
  });
  if (allowance < price6) {
    await send(
      await writeContract(wagmiConfig, { chainId: ELYSIUM.id, address: SYSTEM.elysium.usdc, abi: erc20Abi, functionName: "approve", args: [market, price6] }),
    );
  }
  await send(
    await writeContract(wagmiConfig, {
      chainId: ELYSIUM.id,
      address: market,
      abi: MARKET_ABI,
      functionName: "buy",
      args: [listingId, BigInt(expectedUpdateNonce)],
    }),
  );
}

export async function isRedeemable(tokenId: bigint): Promise<boolean> {
  const streaks = need(ENV.addresses.streaks, "Streaks");
  return readContract(wagmiConfig, { chainId: ELYSIUM.id, address: streaks, abi: STREAKS_ABI, functionName: "redeemable", args: [tokenId] });
}

export async function redeemStreak(tokenId: bigint) {
  const streaks = need(ENV.addresses.streaks, "Streaks");
  await onElysium();
  await send(await writeContract(wagmiConfig, { chainId: ELYSIUM.id, address: streaks, abi: STREAKS_ABI, functionName: "redeem", args: [tokenId] }));
}

/** Move USDC from Elysium to the holder's HyperCore spot balance with Relay (destination chain 1337 = Hyperliquid). */
export async function moveToHyperCore(amount6: bigint) {
  const user = getAccount(wagmiConfig).address;
  if (!user) throw new Error("Connect a wallet first.");
  const res = await fetch(`${ENV.relayApi}/quote`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      user,
      recipient: user,
      originChainId: ELYSIUM.id,
      destinationChainId: 1337,
      originCurrency: SYSTEM.elysium.usdc,
      destinationCurrency: "0x00000000000000000000000000000000",
      amount: amount6.toString(),
      tradeType: "EXACT_INPUT",
    }),
  });
  const q = await res.json();
  if (!res.ok || !q?.steps) throw new Error("Relay can't take this payment right now. Try again later.");
  await onElysium();
  for (const step of q.steps as { kind: string; items: { data: { to: Address; data: Hex; value: string; chainId: number } }[] }[]) {
    if (step.kind !== "transaction") continue;
    for (const item of step.items) {
      const h = await sendTransaction(wagmiConfig, {
        chainId: ELYSIUM.id,
        to: item.data.to,
        data: item.data.data,
        value: BigInt(item.data.value || "0"),
      });
      await send(h);
    }
  }
}
