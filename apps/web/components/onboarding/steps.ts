/**
 * Tour copy. Written for someone who has never traded: one idea per step, plain words, real mechanics.
 * No promises, no hype; the risk is stated where the money goes in.
 */
export interface TourStep {
  target?: string; // data-tour attribute; none = centered card
  title: string;
  body: string[];
  link?: { href: string; label: string };
}

export const TOURS: Record<"build" | "streaks" | "market" | "feed", TourStep[]> = {
  build: [
    {
      title: "Welcome to Kyma",
      body: [
        "Kyma lets you make a few simple calls on crypto prices and chain them into one bet, called a streak.",
        "This short tour shows what each part of the screen does. You can open it again any time with Guide.",
      ],
    },
    {
      target: "board",
      title: "Today's board",
      body: [
        "Each row is one market for today. It asks one question: will the price of BTC, ETH, HYPE or SOL be at or above where it started, at 06:00 UTC tomorrow?",
        "Up wins if yes. Down wins if no. That is the whole bet.",
      ],
    },
    {
      target: "board-price",
      title: "Price and multiple",
      body: [
        "A price of 0.50 means one share costs 50 cents and pays 1 USDC if you are right. The multiple next to it, 2.00×, is how much your money grows if that call hits.",
        "Cheap calls pay more because the market thinks they are less likely. Tap a price to put that call into your streak.",
      ],
    },
    {
      target: "slots",
      title: "Your legs",
      body: [
        "A streak has 2 to 5 calls, one per day. Each call is a leg.",
        "Leg 1 is bought right away at today's price. Late in the day, when today's market is nearly decided, leg 1 waits for the next 06:00 UTC roll instead; the ticket tells you which.",
        "Later legs are bought at 06:00 UTC on their day, so their price is marked est. for estimate.",
      ],
    },
    {
      target: "slot-1",
      title: "Pick a market and a side",
      body: ["For every leg choose an asset and Up or Down. Use Remove to drop a leg, or Add a leg for a longer streak."],
    },
    {
      target: "mark",
      title: "Five shapes, five legs",
      body: ["The Kyma mark has five shapes, one per leg. They fill with black as legs hit, so you can read a streak at a glance."],
    },
    {
      target: "stake",
      title: "Stake",
      body: ["The USDC you put in, once. If every leg hits, all of it rolls forward. If one leg misses, you lose it, except what you banked.", "Start small."],
    },
    {
      target: "bank",
      title: "Bank",
      body: [
        "Let it ride rolls every win into the next leg. Bank 25% or Bank half keeps part of each win aside.",
        "Banked money is safe from later legs and is paid to you even if the streak ends early. The trade off: a smaller top payout.",
      ],
    },
    {
      target: "payfrom",
      title: "Pay from",
      body: [
        "Elysium (via Relay) is the usual way: you pay with USDC on Elysium and Relay moves it for you in seconds.",
        "HyperEVM is a direct backup if you already hold USDC there.",
      ],
    },
    {
      target: "estimate",
      title: "What you could get",
      body: [
        "If every leg hits, est. is your payout when all calls are right. Banked if a leg misses is what you keep when one is wrong.",
        "Fees are listed below: 1% to Kyma when you open, a small HyperCore fee when a leg settles, and network fees.",
      ],
    },
    {
      target: "open",
      title: "Open the streak",
      body: [
        "Check the numbers and press Open streak (on a phone, tap Review first to see the whole ticket). From then on it runs by itself: every win buys the next leg at 06:00 UTC.",
        "Your streak arrives as a token in your wallet on Elysium.",
      ],
    },
    {
      target: "tabs",
      title: "After you open",
      body: [
        "My streaks shows each streak, its legs and what it is worth. Market lets you sell a streak before it ends, or buy someone else's. Feed shows what is happening across Kyma.",
      ],
    },
    {
      title: "Want the longer version?",
      body: [
        "Start here walks through one streak step by step, with real numbers from the last few days, and a three question check at the end.",
      ],
      link: { href: "/learn", label: "Open the beginner guide" },
    },
  ],
  streaks: [
    {
      title: "My streaks",
      body: ["Every streak you hold is listed here. The picture shows its legs: filled shapes hit, the shape with water is the live leg, outlines are still ahead."],
    },
    {
      target: "streak-card",
      title: "A streak card",
      body: [
        "Value, est. is what the streak is worth now at market prices. Banked is the part already kept aside.",
        "Open a card to see every leg, its price and result, and the streak's own account on HyperCore that anyone can check.",
      ],
    },
    {
      target: "streak-actions",
      title: "What you can do",
      body: [
        "List for sale puts the streak on the Kyma market at your price. Redeem collects the payout when a streak has ended. Move to HyperCore sends a payout on with Relay.",
      ],
    },
  ],
  market: [
    {
      title: "The market",
      body: ["People sell streaks here before they end. Whoever holds the token at the end gets the payout."],
    },
    {
      target: "market-filters",
      title: "Find a streak",
      body: ["Filter by the asset of the live leg and by how many legs are left. Sort by price or by implied multiplier."],
    },
    {
      target: "market-grid",
      title: "Reading a listing",
      body: [
        "Implied multiplier is what you get if every remaining leg hits, compared with the price. A listing closes by itself if the streak changes, so you never buy an old state.",
      ],
    },
  ],
  feed: [
    {
      title: "Feed",
      body: ["Real events across Kyma: streaks opened, legs that hit or missed, payouts and sales. Nothing here is made up; when it is quiet, it is empty."],
    },
  ],
};
