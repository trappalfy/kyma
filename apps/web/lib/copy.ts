/**
 * All site and app copy (brief §11). English only. No long dashes, no arrows in text, no hype words.
 * scripts/check-copy.mjs scans the web app for banned words and characters.
 */

export const META = {
  title: "Kyma · Call it. Let it ride.",
  description: "Chain Hyperliquid's outcome markets into one streak. Every win rolls into the next call.",
};

export const MENU = ["Today's board", "How it works", "Streak math", "Market", "Docs", "Status", "X"] as const;

export const HERO = {
  grid: [
    "HIP-4 outcomes",
    "On Elysium",
    "No house · No pot",
    "One leg a day · settles 06:00 UTC",
    "Legs fill as they hit",
    "Settled by HyperCore",
  ],
  title: ["Call it.", "Let it", "ride."],
  sub: "Chain Hyperliquid's outcome markets into one streak. Every win rolls into the next call.",
  stripTitle: "What if you'd called it",
  stripSub: "Last 5 days, real results",
  wouldHavePaid: "Would have paid",
  bustedOn: (k: number) => `Busted on leg ${k}`,
  ctaBuild: "Build a streak",
  ctaHow: "How it works",
};

export const HOW = {
  title: ["One stake.", "Up to five calls."],
  steps: [
    ["Pick your calls.", "Up to five daily markets on BTC, ETH, HYPE or SOL. Up or down, one a day."],
    ["Stake once.", "Your first call is bought right away on Hyperliquid's order books."],
    ["Hit, and it rolls.", "When a call settles your way, the whole payout buys the next one at the 06:00 UTC roll."],
    ["Miss, and it's over.", "Anything you banked along the way is still yours."],
  ] as const,
  caption: "Every leg is a real HIP-4 share. Nothing is simulated.",
};

export const BOARD = {
  title: "Today's board",
  intro:
    "Four markets, one question each: will the price be at or above where it started, at 06:00 UTC tomorrow? Up pays if yes. Down pays if no.",
  cols: ["Market", "Start price", "Now", "Up", "Down", "Settles in"],
  tapeTitle: "The tape",
  tapeSub: "Last 30 days",
  tapeLegend: "Filled: closed up. Outline: closed down.",
};

export const NOHOUSE = {
  title: ["No house.", "No pot."],
  p1: "Kyma never takes the other side of your call. Each leg is bought from real traders on Hyperliquid's order books, at the market price.",
  p2: "Your streak's money sits on its own HyperCore account. No one holds a key to it, and anyone can look it up.",
  cols: ["", "Kyma", "Pot parlays", "Bookmaker"],
  rows: [
    ["Who sets the price", "The market", "The pool", "The house"],
    ["Where your money sits", "Your streak's own HyperCore account", "A shared pot", "The operator"],
    ["Who settles", "HyperCore, automatically", "The app", "The house"],
    ["Multiplier cap", "None", "The size of the pot", "House limits"],
  ] as const,
  link: "Look up a live streak",
};

export const MATH = {
  title: "Streak math",
  fields: ["Stake", "Calls", "Price per call", "Bank"],
  allHit: "If every call hits",
  ifMiss: (n: number) => `If call ${n} misses`,
  fee: "Kyma fee 1%",
  settleFee: "HyperCore settlement fee, est.",
  note: "Future calls are bought at the market price on the day they start. These numbers are estimates.",
  risk: "A streak can lose the whole stake. What you bank is kept.",
};

export const HOLD = {
  title: ["Yours to hold.", "Yours to sell."],
  p1: "Every streak is a token on Elysium. Hold it to the payout, or list it on the Kyma market and let someone else ride the rest.",
  p2: "Whoever holds the token when the streak ends gets the payout.",
};

export const FAQ: readonly (readonly [string, string])[] = [
  ["What is Kyma?", "A way to chain Hyperliquid's daily outcome markets into one bet. Each winning call rolls its payout into the next one."],
  ["What is a leg?", "One call on one daily market, for example BTC up. A streak has two to five legs, one per day."],
  ["What happens if a call misses?", "The streak ends. The shares of that call settle at zero. Anything you banked earlier is paid out to you."],
  ["What is Bank?", "An option to keep a quarter or half of every win as USDC. Banked money stays with your streak and no longer rides."],
  [
    "Where is my money?",
    "On your streak's own account on HyperCore, either as HIP-4 shares or as USDC. No one holds a key to that account. Only the Kyma contract on HyperEVM can trade from it, along fixed routes.",
  ],
  [
    "Who decides if I won?",
    "HyperCore. The daily markets settle automatically at 06:00 UTC to Hyperliquid's mark price. Kyma reads the result from your streak's account.",
  ],
  [
    "What does it cost?",
    "1% of your stake when you open. HyperCore takes a small fee when a call settles. Network fees apply, plus Relay's fee if you pay from Elysium.",
  ],
  [
    "Why one leg per day?",
    "The daily markets for all four assets settle at the same time, 06:00 UTC. A fresh set opens right after, and your streak rolls into it.",
  ],
  ["Can I get out early?", "Yes, by selling your streak token on the Kyma market. Cashing out straight from the order books comes later."],
  [
    "What if the market is thin at the roll?",
    "Each call is bought in slices over the first hour, within a price limit. If not enough can be bought, the streak closes and pays out what it holds.",
  ],
  [
    "Why Elysium?",
    "Elysium is a fast chain built for Hyperliquid. Your streak lives there as a token you can trade, while the money stays on HyperCore.",
  ],
  ["Has an outside firm reviewed the code?", "No. There has been no external audit so far. Start with sizes you are comfortable with."],
];

export const FOOTER = {
  wave: "Kyma is Greek for a wave.",
  built: "Built on Elysium. Settled by HyperCore.",
  links: ["Docs", "Status", "X", "Terms", "Privacy"] as const,
  risk: "Kyma is software. Outcome markets carry risk, including the loss of your whole stake. Not financial advice.",
  legs: "Five shapes, five legs. That is why a streak stops at five.",
};

export const APP = {
  tabs: ["Build", "My streaks", "Market", "Feed"] as const,
  addLeg: "Add a leg",
  remove: "Remove",
  live: "Live",
  est: "Est.",
  stake: "Stake",
  bank: "Bank",
  bankOptions: ["Let it ride", "Bank 25%", "Bank half"] as const,
  payFrom: "Pay from",
  payOptions: ["Elysium (via Relay)", "HyperEVM"] as const,
  leg1Price: "Leg 1 price",
  leg1PriceEst: "Leg 1 price, est. (next market)",
  legsNPrice: (n: number) => `Legs 2 to ${n} price, est.`,
  allHit: "If every leg hits, est.",
  banked: "Banked if a leg misses",
  fee: "Kyma fee 1%",
  settleFee: "HyperCore settlement fee, est.",
  relayFee: "Relay fee",
  networkFee: "Network fee",
  risk: "You can lose your whole stake.",
  open: "Open streak",
  connect: "Connect wallet",
  switchElysium: "Switch to Elysium",
  switchHyperEvm: "Switch to HyperEVM",
  openStatuses: [
    "Paying from Elysium...",
    "Funds arrived on HyperEVM",
    "Buying leg 1...",
    "Your streak token is on its way to Elysium",
    "Live",
  ] as const,
  payoutOnWay: "Payout on its way",
  rolling: (mmss: string) => `Rolling into today's markets · ${mmss} left`,
  streak: (id: string) => `Streak #${id}`,
  cols: ["Day", "Market", "Side", "Price", "Shares", "Result"] as const,
  hit: "Hit",
  miss: "Miss",
  valueEst: "Value, est.",
  bankedLabel: "Banked",
  account: "HyperCore account",
  viewExplorer: "View on explorer",
  listForSale: "List for sale",
  price: "Price",
  listingEnds: "Listing ends",
  list: "List",
  cancelListing: "Cancel listing",
  buy: "Buy",
  implied: "Implied multiplier",
  legsLeft: "Legs left",
  redeem: "Redeem",
  moveToCore: "Move to HyperCore",
  yourListings: "Your listings",
  feed: "Feed",
};

export const ERRORS = {
  minStake: (min: string) => `Stake at least ${min} USDC.`,
  maxStake: (max: string) => `The most you can stake right now is ${max} USDC.`,
  minLegs: "A streak needs at least two legs.",
  maxLegs: "Five legs is the limit.",
  tooPricey: (asset: string, side: string, max: string) =>
    `${asset} ${side} costs more than ${max} right now. Pick another call or wait for the next roll.`,
  full: "Kyma is full for now. Try a smaller stake later.",
  paused: "New streaks are paused. Live streaks keep running.",
  relayDown: "Relay can't take this payment right now. You can pay on HyperEVM instead.",
  listingChanged: "This listing changed since you opened it. Check the new state and try again.",
  payoutPending: "The payout is still on its way to Elysium. Try again in a minute.",
  catchingUp: "Price data is catching up. Try again in a few seconds.",
};
