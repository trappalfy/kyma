/**
 * Plain-word definitions for the terms a new trader meets in the app. Shown in <Term> tooltips,
 * on /learn and in the docs glossary. Keep every entry one or two short sentences.
 */
export const GLOSSARY = {
  streak: "A chain of two to five calls, one per day. Each win pays for the next call. One miss ends it.",
  leg: "One call in a streak: one asset, Up or Down, for one day.",
  up: "Wins if the price at 06:00 UTC tomorrow is at or above where it started today.",
  down: "Wins if the price at 06:00 UTC tomorrow is below where it started today.",
  price: "What one share costs, from 0 to 1 USDC. A winning share pays 1 USDC. The price is roughly the market's guess of the chance.",
  multiple: "How much your money grows if a call hits: 1 divided by the price. A price of 0.50 is 2.00×.",
  stake: "The USDC you put into the streak, once, when you open it.",
  bank: "Keep part of every win aside as USDC. Banked money no longer rides and is paid to you even if a later leg misses.",
  est: "An estimate. Later legs are bought at the market price on their own day, so their price is not known yet.",
  settle: "At 06:00 UTC each daily market closes and HyperCore pays winning shares 1 USDC each.",
  roll: "Right after 06:00 UTC a fresh set of daily markets opens. A live streak buys its next leg there during the first hour.",
  hypercore: "Hyperliquid's own trading layer, where the order books are. Every streak has its own account there.",
  hyperevm: "Hyperliquid's smart contract chain. Kyma's contracts that run the streaks live here.",
  elysium: "A fast chain built for Hyperliquid. Your streak token lives here, and you can trade it on the Kyma market.",
  relay: "A bridge service. It moves your USDC from Elysium to HyperEVM in seconds for a small fee.",
  implied: "What a buyer gets if every remaining leg hits, compared with the listing price.",
  value: "What the streak is worth now if its shares were valued at current market prices.",
  token: "Your streak is a token in your wallet. Whoever holds it when the streak ends gets the payout.",
} as const;

export type GlossaryKey = keyof typeof GLOSSARY;
