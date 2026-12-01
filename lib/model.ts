// Token Radar model: one sealed snapshot in, one ranked board out.
//
// The board ranks every rankable pre-token protocol in the snapshot: the whole watchlist (the
// house's floor, always covered) plus every other protocol that records no token and is not an
// exchange product, a versioned pool or a wrapped/staked namesake of a token that already trades.
// Protocols whose token already trades are never ranked; the dashboard shows the largest of them
// apart, at the market's own values.
//
// Implied value is calibrated from the snapshot itself, never from a list of names:
//
//   multiple   = the median market-cap / TVL ratio of the snapshot's own live-token protocols in
//                the same category (the global median when a category has fewer than 4 live
//                samples), clamped to [0.04, 2.5]
//   base       = tvl_usd x multiple
//   growth     = 1 + (clamp(change_7d, -50, 100) / 100) x 0.6     (unreported change counts as 0)
//   track      = 0.70 + 0.30 x min(age_days, 1460) / 1460          (age from listed_at to as_of;
//                an unreported listing day counts as 365)
//   breadth    = 1 + 0.02 x min(chains - 1, 5)
//   implied    = clamp(round(base x growth x track x breadth), 1, 1e14)
//
// The reading: a pre-token protocol is worth what the market already pays, per dollar of TVL, for
// trading protocols doing the same kind of work, adjusted for whether its TVL is growing, how
// long it has run without a token, and how many chains it has reached. Every figure a row carries
// is one of the snapshot's ten fields or derived from them by the formulas above.

/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** The model's version label, stated on the dashboard and in every data file. */
export const MODEL_VERSION = 'calibrated-1';

/** The model's constants, stated on the dashboard so a reader can re-derive any row. */
export const MODEL = {
  multiple_floor: 0.04,
  multiple_cap: 2.5,
  category_min_samples: 4,
  growth_weight: 0.6,
  growth_floor: -50,
  growth_cap: 100,
  track_floor: 0.7,
  track_range: 0.3,
  track_days: 1460,
  unknown_age_days: 365,
  breadth_step: 0.02,
  breadth_max_extra_chains: 5,
  value_cap: 100_000_000_000_000,
} as const;

/** How many live-token protocols the dashboard's Already trading view carries, by market cap. */
export const LIVE_ROWS = 30;

/** Categories that are a product of a token that already trades, or an exchange's own venue. */
const EXCLUDED_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);
/** DefiLlama's version-marker rule: a name ending in a release is a pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
/** Whole words that mark a wrapped or staked product of another token. */
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;
/** Names that begin with an exchange's name are that exchange's products. */
const EXCHANGE_PREFIXES = ['Binance', 'Coinbase', 'Bybit', 'Kraken', 'Bitget', 'OKX', 'Bitfinex', 'Gemini'];

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/** Whether the board may rank a protocol: pre-token and not a product of a token that trades. */
export function isRankable(p: SnapshotProtocol): boolean {
  if (!isPreToken(p)) return false;
  if (p.category !== null && EXCLUDED_CATEGORIES.has(p.category)) return false;
  if (VERSIONED.test(p.name)) return false;
  if (WRAPPED_WORD.test(p.name)) return false;
  if (EXCHANGE_PREFIXES.some((e) => p.name.startsWith(e))) return false;
  return true;
}

const DAY_MS = 86_400_000;

/** A whole day count from `listedAt` to `asOf`, clamped at zero; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** The median of a non-empty list of numbers, on a sorted copy so the caller's order never matters. */
function median(values: number[]): number {
  const sorted = [...values].sort((x, y) => x - y);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

const clamp = (n: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, n));
const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/** The multiple one category trades at, and how it was derived. */
export interface MultipleInfo {
  multiple: number;
  basis: string;
  samples: number;
}

/**
 * The calibration table: for every category, the median market-cap / TVL of the snapshot's own
 * live-token protocols in it. Categories with too few live samples fall back to the global median.
 */
export function calibrateMultiples(snapshot: Snapshot): { byCategory: Map<string, MultipleInfo>; global: MultipleInfo } {
  const ratios = new Map<string, number[]>();
  const all: number[] = [];
  for (const p of snapshot.protocols) {
    if (p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0) {
      const ratio = p.mcap_usd / p.tvl_usd;
      all.push(ratio);
      const key = p.category ?? '';
      const list = ratios.get(key);
      if (list === undefined) ratios.set(key, [ratio]);
      else list.push(ratio);
    }
  }
  const globalMultiple = clamp(median(all), MODEL.multiple_floor, MODEL.multiple_cap);
  const global: MultipleInfo = { multiple: globalMultiple, basis: 'global median of the snapshot\'s live-token protocols', samples: all.length };
  const byCategory = new Map<string, MultipleInfo>();
  for (const [category, list] of ratios) {
    if (list.length >= MODEL.category_min_samples) {
      byCategory.set(category, {
        multiple: clamp(median(list), MODEL.multiple_floor, MODEL.multiple_cap),
        basis: `median of ${list.length} live-token protocols in this category`,
        samples: list.length,
      });
    }
  }
  return { byCategory, global };
}

/** The multiple a protocol is scored with: its category's when calibrated, else the global one. */
function multipleFor(p: SnapshotProtocol, table: { byCategory: Map<string, MultipleInfo>; global: MultipleInfo }): MultipleInfo {
  if (p.category !== null) {
    const own = table.byCategory.get(p.category);
    if (own !== undefined) return own;
  }
  return table.global;
}

/** The model's working for one protocol: every factor that makes its implied value. */
export interface ScoreParts {
  implied: number;
  multiple: number;
  multiple_basis: string;
  growth_pct: number;
  growth_multiplier: number;
  track_multiplier: number;
  breadth_multiplier: number;
  age_days: number | null;
}

/** Score one protocol under the calibrated table. Pure arithmetic on the snapshot's fields. */
export function impliedValue(p: SnapshotProtocol, asOf: string, table: { byCategory: Map<string, MultipleInfo>; global: MultipleInfo }): ScoreParts {
  const info = multipleFor(p, table);
  const age = ageDays(asOf, p.listed_at);
  const growthPct = clamp(p.change_7d ?? 0, MODEL.growth_floor, MODEL.growth_cap);
  const growthMult = 1 + (growthPct / 100) * MODEL.growth_weight;
  const ageForModel = age ?? MODEL.unknown_age_days;
  const trackMult = MODEL.track_floor + (Math.min(Math.max(ageForModel, 0), MODEL.track_days) / MODEL.track_days) * MODEL.track_range;
  const breadthMult = 1 + MODEL.breadth_step * Math.min(Math.max(p.chains.length - 1, 0), MODEL.breadth_max_extra_chains);
  const raw = p.tvl_usd * info.multiple * growthMult * trackMult * breadthMult;
  const implied = clamp(Math.round(raw), 1, MODEL.value_cap);
  return {
    implied,
    multiple: info.multiple,
    multiple_basis: info.basis,
    growth_pct: growthPct,
    growth_multiplier: growthMult,
    track_multiplier: trackMult,
    breadth_multiplier: breadthMult,
    age_days: age,
  };
}

// ------------------------------------------------------------------ farm plans

/** Working capital for one farm position, from the protocol's own TVL tier. */
function capitalFor(tvl: number): number {
  if (tvl >= 1_000_000_000) return 500;
  if (tvl >= 250_000_000) return 250;
  if (tvl >= 50_000_000) return 150;
  if (tvl >= 10_000_000) return 100;
  return 50;
}

/** Gas phrases per chain: Ethereum mainnet is dear, most other chains are not. */
function gasFor(chain: string): { once: string; weekly: string } {
  if (chain === 'Ethereum') return { once: 'about $12 of gas', weekly: 'about $6 of gas a week' };
  if (chain === 'Solana') return { once: 'well under $1 of gas', weekly: 'under $1 of gas a week' };
  if (chain === 'Bitcoin') return { once: 'about $2 of network fees', weekly: 'about $2 of network fees a week' };
  return { once: 'about $1 of gas', weekly: 'about $1 of gas a week' };
}

/** How long to hold, from the protocol's age: younger protocols get a longer qualifying window. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  if (age < 1095) return 30;
  return 21;
}

/** The farm actions one category calls for: the core action, a second action, the weekly one, the exit. */
interface CategoryActions {
  act: string;
  second: string;
  weekly: string;
  exit: string;
}

function actionsFor(p: SnapshotProtocol, cap: number, chain: string): CategoryActions {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('bridge')) return {
    act: `Bridge $${cap} of USDC to ${chain} through ${name} and put the bridged funds to work in an app on the far side.`,
    second: `A week later, bridge about a third of the amount back the other way, so the wallet shows crossings in both directions.`,
    weekly: `Make one crossing every week or two, alternating direction, and keep every bridge receipt.`,
    exit: `bridge the remaining funds back to the chain you started from and keep the final receipt.`,
  };
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral') || c.includes('synthetic')) return {
    act: `Supply $${cap} of USDC, or the main stablecoin on ${chain}, to ${name} and leave the deposit open.`,
    second: `Borrow a small amount, about 20% of the deposit, against the position and repay it a week later, so the wallet has used both sides of the market.`,
    weekly: `Top the deposit up slightly or shift part of it between ${name}'s markets once a week, and keep the health factor comfortable.`,
    exit: `repay any open borrow in full, then withdraw the deposit; both are single transactions.`,
  };
  if (c.includes('dex')) return {
    act: `Provide $${cap} of liquidity to ${name}'s busiest pool on ${chain}, split evenly between the pair's two assets.`,
    second: `Route five or six ordinary swaps through ${name} over the first week, the way a normal user of the exchange would.`,
    weekly: `Collect the accrued fees and re-centre the liquidity position once a week so it keeps earning.`,
    exit: `remove the liquidity and swap the proceeds back to a stablecoin in the same session.`,
  };
  if (c.includes('deriv') || c.includes('option')) return {
    act: `Deposit $${cap} of USDC as margin on ${name} and open one small long and one small short, so the account stays roughly delta-neutral.`,
    second: `Place a few limit orders away from the market price and let two of them fill, so the wallet registers as a maker as well as a taker.`,
    weekly: `Trade a modest amount each week, about the size of the first deposit, and never chase volume with leverage.`,
    exit: `close both legs, cancel every open order and withdraw the margin back to the wallet.`,
  };
  if (c.includes('stak') || c.includes('restak')) return {
    act: `Stake $${cap} worth of the chain's staking asset through ${name} on ${chain} and keep the staking receipt in the wallet.`,
    second: `Choose an operator or vault inside ${name} rather than taking the default, and write the one you picked in the farm log.`,
    weekly: `Claim the staking rewards once a week and restake them into the same position.`,
    exit: `start the unstake early: unlocking can take days, so begin the exit well before the funds are needed.`,
  };
  if (c.includes('rwa')) return {
    act: `Subscribe $${cap} to ${name}'s yield asset on ${chain}; some real-world-asset issuers ask for a one-time identity check before the first mint.`,
    second: `Hold the asset in the farming wallet, and if ${name} lists a secondary pool for it, make one small trade there.`,
    weekly: `Check the reported yield and the redemption window once a week; these positions move slowly by design.`,
    exit: `redeem through ${name}'s own redemption window, and expect settlement to take longer than a DeFi withdrawal.`,
  };
  if (c.includes('curator') || c.includes('allocator')) return {
    act: `Deposit $${cap} of USDC into one of ${name}'s curated vaults on ${chain} and keep the vault shares.`,
    second: `Put a second, smaller deposit into a different ${name} vault, so the wallet uses more than one of its strategies.`,
    weekly: `Review the vault's allocation once a week and move the position only if the curator changes it materially.`,
    exit: `withdraw from each vault; curated vaults normally settle in a single transaction.`,
  };
  if (c.includes('basis') || c.includes('stable') || c.includes('algo')) return {
    act: `Mint or deposit $${cap} of the stable asset through ${name} on ${chain} and hold it in the farming wallet.`,
    second: `Provide a small amount of liquidity for the stable asset in ${name}'s main pool, so the wallet also earns swap fees.`,
    weekly: `Check the peg and the collateral report once a week, and rebalance the pool position if it drifts.`,
    exit: `redeem or burn the stable asset through ${name}, or sell it in the pool you farmed.`,
  };
  if (c.includes('launchpad')) return {
    act: `Create an account on ${name}, complete its verification, and enter one open campaign with about $${cap}.`,
    second: `Do the campaign's public tasks as well (a testnet action, a form, a community task) rather than only depositing.`,
    weekly: `Check for new campaigns once a week; launchpads reward early, repeated participation more than one large entry.`,
    exit: `withdraw any unspent funds once the campaign settles and record the outcome in the farm log.`,
  };
  if (c.includes('prediction')) return {
    act: `Fund ${name} with $${cap} and take small positions in three or four of its most liquid markets.`,
    second: `Place one limit order as a maker in a busy market instead of only taking the prices on offer.`,
    weekly: `Settle finished markets each week and roll the proceeds into one or two new positions.`,
    exit: `let open positions settle or sell them back, then withdraw the balance.`,
  };
  if (c.includes('insurance')) return {
    act: `Buy about $${cap} of cover from ${name} on ${chain} for a position you actually hold, and keep the policy in the wallet.`,
    second: `Or supply the same amount to ${name}'s underwriting pool instead, if you prefer the supply side of the market.`,
    weekly: `Check the cover period once a week and renew it before it lapses while the underlying position is still open.`,
    exit: `let the policy run to expiry, or withdraw underwriting capital once its lock-up ends.`,
  };
  if (c === 'chain') return {
    act: `Move $${cap} of working capital onto ${chain} by its canonical route and hold the chain's gas token.`,
    second: `Use two or three of the chain's native apps (a swap, a lend, a stake) so the wallet reads as a resident, not a passer-by.`,
    weekly: `Make a handful of ordinary transactions every week: swaps, transfers and one contract interaction.`,
    exit: `bridge the funds back out by the canonical route and keep the exit transaction in the log.`,
  };
  if (c.includes('index')) return {
    act: `Mint about $${cap} of ${name}'s index or basket token on ${chain} and hold it in the farming wallet.`,
    second: `Make one more small mint a week later, so the wallet shows repeat use rather than a single touch.`,
    weekly: `Check the basket's composition once a week; the index rebalances on its own schedule, not yours.`,
    exit: `redeem the basket token for its components, or sell it in its main pool.`,
  };
  if (c.includes('payment') || c.includes('card')) return {
    act: `Open a ${name} account where it is offered and route about $${cap} of ordinary spending through it in the first month.`,
    second: `Make at least ten small, real transactions rather than one large staged one.`,
    weekly: `Keep using it for small everyday payments, a few each week.`,
    exit: `spend down or withdraw the remaining balance and keep the statements for the farm log.`,
  };
  if (c.includes('yield') || c.includes('farm') || c.includes('liquidity')) return {
    act: `Deposit $${cap} of USDC into ${name}'s main vault on ${chain} and keep the vault shares in the wallet.`,
    second: `If ${name} offers a second vault or a staking contract for its shares, move a quarter of the position there.`,
    weekly: `Harvest or compound the yield once a week instead of letting it sit idle.`,
    exit: `redeem the vault shares; most vaults settle the withdrawal in one transaction.`,
  };
  return {
    act: `Deposit $${cap} of USDC into ${name}'s main product on ${chain} and keep the position open.`,
    second: `Make one more, smaller deposit a week later, so the wallet shows repeat use rather than a single touch.`,
    weekly: `Repeat one qualifying action a week: a deposit, a claim, a vote or a rebalance.`,
    exit: `withdraw the position through ${name}'s own interface and record the final balance.`,
  };
}

/** One step as one string: the action, then its cost and its time, inside the gate's 20..600 characters. */
function stepText(text: string, cost: string, time: string): string {
  let s = `${text} Cost: ${cost}. Time: ${time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and re-check the protocol's own page each week.`;
  return s;
}

/**
 * A protocol's farm plan: seven steps built from its own record (category, chains, TVL tier, age),
 * never from a hand-written list of names. Each step states the action, what it costs and how long
 * it takes.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null): string[] {
  const chain = p.chains.length > 0 ? p.chains[0]! : 'its main chain';
  const gas = gasFor(chain);
  const cap = capitalFor(p.tvl_usd);
  const hold = holdDaysFor(age);
  const a = actionsFor(p, cap, chain);
  const multi = p.chains.length > 1
    ? ` ${p.name} also counts TVL on ${p.chains.length - 1} other chain${p.chains.length === 2 ? '' : 's'}; keep this farm on ${chain}.`
    : '';
  return [
    stepText(
      `Start with a fresh wallet used only for this farm, and keep its seed phrase offline. Fund it on ${chain} with the gas token plus the working capital the next steps use.${multi}`,
      'the gas token you load, enough for the first few transactions',
      '10 minutes',
    ),
    stepText(a.act, `$${cap} of capital and ${gas.once}`, '15 minutes to set up'),
    stepText(a.second, gas.once, '10 minutes'),
    stepText(
      `Hold the position for at least ${hold} days. A launch snapshot can be taken at any time, and wallets that arrive and leave inside one week are the first ones filtered out.`,
      `the $${cap} stays committed for the ${hold} days`,
      `${hold} days`,
    ),
    stepText(a.weekly, gas.weekly, '10 minutes a week'),
    stepText(
      `Check ${p.name}'s own site and channels for a points or rewards page once a fortnight, and follow only links the protocol itself publishes. Never pay a fee to claim an airdrop: a claim fee is a scam.`,
      'nothing to check, and never a fee to claim',
      '5 minutes a fortnight',
    ),
    stepText(
      `Log the wallet, the dates and the transaction hashes for every step above, then exit cleanly: ${a.exit}`,
      `${gas.once} to unwind`,
      '15 minutes, plus any unlock period',
    ),
  ];
}

// ------------------------------------------------------------------ board and data

/** One row of board.json. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'pre-token';
  watchlist: boolean;
  age_days: number | null;
  implied_value_usd: number;
  model: {
    category_multiple: number;
    multiple_basis: string;
    growth_pct: number;
    growth_multiplier: number;
    track_multiplier: number;
    breadth_multiplier: number;
  };
  farm_steps: string[];
}

/** The dashboard's view of one board row, farm plan included. */
export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  age_days: number | null;
  listed_at: string | null;
  watchlist: boolean;
  implied_value_usd: number;
  multiple: number;
  growth_multiplier: number;
  track_multiplier: number;
  breadth_multiplier: number;
  farm_steps: string[];
}

/** A protocol whose token already trades: shown apart, at the market's own value. */
export interface LiveRow {
  slug: string;
  name: string;
  symbol: string | null;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

/** Everything the dashboard renders, derived from the snapshot by the model above. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model_version: string;
  protocols_scanned: number;
  watchlist_size: number;
  board_size: number;
  live_size: number;
  global_multiple: number;
  rows: RadarRow[];
  live: LiveRow[];
}

/** The board: every rankable pre-token protocol, scored, strongest first, ranks 1..n. */
export function buildBoard(snapshot: Snapshot): BoardRow[] {
  const table = calibrateMultiples(snapshot);
  const watch = new Set(snapshot.watchlist);
  const scored = snapshot.protocols
    .filter(isRankable)
    .map((p) => ({ p, score: impliedValue(p, snapshot.as_of, table) }));
  scored.sort((a, b) => b.score.implied - a.score.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  return scored.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    mcap_usd: s.p.mcap_usd,
    listed_at: s.p.listed_at,
    gecko_id: s.p.gecko_id,
    symbol: s.p.symbol,
    token_status: 'pre-token' as const,
    watchlist: watch.has(s.p.slug),
    age_days: s.score.age_days,
    implied_value_usd: s.score.implied,
    model: {
      category_multiple: round4(s.score.multiple),
      multiple_basis: s.score.multiple_basis,
      growth_pct: s.score.growth_pct,
      growth_multiplier: round4(s.score.growth_multiplier),
      track_multiplier: round4(s.score.track_multiplier),
      breadth_multiplier: round4(s.score.breadth_multiplier),
    },
    farm_steps: farmSteps(s.p, s.score.age_days),
  }));
}

/** The live-token protocols for the Already trading view, by market cap. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX' && p.mcap_usd !== null && p.mcap_usd > 0)
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0))
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      symbol: p.symbol,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
    }));
}

/** The board and the dashboard's data, from the snapshot. */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const board = buildBoard(snapshot);
  const live = liveRows(snapshot);
  const table = calibrateMultiples(snapshot);
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_version: MODEL_VERSION,
    protocols_scanned: snapshot.protocols.length,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    live_size: live.length,
    global_multiple: round4(table.global.multiple),
    rows: board.map((r) => ({
      rank: r.rank,
      slug: r.slug,
      name: r.name,
      category: r.category,
      chains: r.chains,
      tvl_usd: r.tvl_usd,
      change_7d: r.change_7d,
      age_days: r.age_days,
      listed_at: r.listed_at,
      watchlist: r.watchlist,
      implied_value_usd: r.implied_value_usd,
      multiple: r.model.category_multiple,
      growth_multiplier: r.model.growth_multiplier,
      track_multiplier: r.model.track_multiplier,
      breadth_multiplier: r.model.breadth_multiplier,
      farm_steps: r.farm_steps,
    })),
    live,
  };
  return { board, radar };
}

/** Why a board is not one the gate will take, or null. Mirrors the gate's board rows. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  if (board.length < 100 || board.length > 4000) return `the board holds ${board.length} rows, outside 100..4000`;
  const slugs = new Set(board.map((r) => r.slug));
  if (slugs.size !== board.length) return 'a slug appears on the board twice';
  const known = new Set(snapshot.protocols.map((p) => p.slug));
  for (const r of board) if (!known.has(r.slug)) return `${r.slug} is not one of the snapshot's protocols`;
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slugs: ${missing.slice(0, 5).join(', ')}`;
  const byRank = [...board].sort((a, b) => a.rank - b.rank);
  for (let i = 0; i < byRank.length; i++) if (byRank[i]!.rank !== i + 1) return `rank ${i + 1} is ${byRank[i]!.rank}`;
  for (let i = 1; i < byRank.length; i++) {
    if (byRank[i]!.implied_value_usd > byRank[i - 1]!.implied_value_usd) return `rank ${byRank[i]!.rank} outvalues rank ${byRank[i - 1]!.rank}`;
  }
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) return 'every row carries the same implied value';
  for (const r of board) {
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0 || r.implied_value_usd > MODEL.value_cap) return `${r.slug} has implied value ${r.implied_value_usd}`;
    if (r.farm_steps.length < 3 || r.farm_steps.length > 12) return `${r.slug} has ${r.farm_steps.length} farm steps`;
    for (const s of r.farm_steps) {
      const t = s.trim();
      if (t.length < 20 || t.length > 600) return `${r.slug} has a farm step of ${t.length} characters`;
    }
  }
  return null;
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return { as_of: o.as_of, source: o.source, floor_usd: o.floor_usd, protocols, watchlist: o.watchlist as string[] };
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
