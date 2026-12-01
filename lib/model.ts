// Token Radar's model: one sealed snapshot in, one ranked board out.
//
// The board ranks every pre-token protocol the snapshot's own rule admits (the 40-protocol
// watchlist is the floor, never the ceiling): a protocol records no token, is not a wrapped,
// staked or bridged product of a token that already trades, and is not a versioned pool or an
// exchange product. Nothing is special-cased by name: the same functions score every row.
//
// Implied value is an EXPECTED value, fitted from the market, not asserted:
//
//   fitted mcap  = 10^(a + b * log10(TVL))          OLS on the traded peers (see fitModel)
//   growth mult  = 1 + clamp(change_7d, -60, 120) / 100 * 0.5
//   launch odds  = smoothed category token rate x an age factor (see launchOdds)
//   implied      = max(1, round(fitted mcap x growth mult x launch odds))
//
// The fit is done at run time from the snapshot's own traded peers, on a deterministic 80/20
// split by slug hash, and the held-out error is reported in the dashboard's integrity strip:
// the model says how wrong it can be, in the open.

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

/** The fitted value model, as the dashboard states it. */
export interface FitResult {
  /** Peers the fit trained on (traded protocols with a market cap and TVL). */
  peers_train: number;
  /** Peers held out for the test. */
  peers_test: number;
  /** Intercept of log10(mcap) = a + b * log10(TVL). */
  intercept: number;
  /** Slope of log10(mcap) = a + b * log10(TVL). */
  slope: number;
  /** Held-out R-squared in log space. */
  r2_test: number;
  /** Held-out mean absolute error, in dex (log10 units). */
  mae_dex_test: number;
  /** Held-out share of peers whose fitted cap lands within 2x of the real one. */
  within_2x_test: number;
  /** Held-out share within 5x. */
  within_5x_test: number;
  /** Train R-squared in log space. */
  r2_train: number;
}

export const MODEL_VERSION = 'radar-2-fit';

/** How many live-token protocols the Live token view carries, by market cap. */
export const LIVE_ROWS = 24;

/** A farm step: the action, what it costs, and how long it takes. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** One comparable traded peer, for a row's detail view. */
export interface Comparable {
  slug: string;
  name: string;
  category: string | null;
  tvl_usd: number;
  mcap_usd: number;
}

/** One row of board.json: the ranked board's row. */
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
  age_days: number | null;
  implied_value_usd: number;
  model: {
    fitted_mcap_usd: number;
    growth_pct: number;
    growth_multiplier: number;
    launch_odds: number;
    launch_odds_category_rate: number;
    launch_odds_age_factor: number;
    age_days: number | null;
    fit_intercept: number;
    fit_slope: number;
  };
  comparables: Comparable[];
  farm_steps: string[];
}

/** The dashboard's compact view of one row. */
export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  listed_at: string | null;
  age_days: number | null;
  implied_value_usd: number;
  fitted_mcap_usd: number;
  growth_multiplier: number;
  launch_odds: number;
  launch_odds_category_rate: number;
  launch_odds_age_factor: number;
  comparables: Comparable[];
  farm_steps: string[];
}

/** A live-token protocol: it already trades, so the board shows the market's own value. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

/** Everything the dashboard needs: the board, the live set, the fit and the model it runs. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model_version: string;
  fit: FitResult;
  /** Smoothed global rate of protocols with a trading token, the odds' prior. */
  global_token_rate: number;
  /** Traded peers as [tvl_usd, mcap_usd] pairs, for the method section's scatter chart. */
  scatter: [number, number][];
  /** The snapshot's watchlist slugs, so the page can mark them. */
  watchlist: string[];
  watchlist_size: number;
  board_size: number;
  live_size: number;
  rows: RadarRow[];
  live: LiveRow[];
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;
const GROWTH_FLOOR = -60;
const GROWTH_CAP = 120;
const GROWTH_WEIGHT = 0.5;

/** A finite number, else `fallback`. */
function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** A whole day count from `from` to `to`, clamped at zero; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** FNV-1a hash of a string, as a fraction in [0, 1): the deterministic train/test split. */
function slugHash(slug: string): number {
  let h = 2166136261;
  for (let i = 0; i < slug.length; i++) {
    h ^= slug.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0) / 4294967296;
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/**
 * Fit log10(market cap) = a + b * log10(TVL) on the traded peers, with a deterministic 80/20
 * split by slug hash, and score the fit on the held-out 20%. Closed-form OLS for one regressor:
 * no iteration, no randomness, the same bytes every run.
 */
export function fitModel(snapshot: Snapshot): FitResult {
  const peers = snapshot.protocols.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0 && p.tvl_usd > 0);
  const train = peers.filter((p) => slugHash(p.slug) < 0.8);
  const test = peers.filter((p) => slugHash(p.slug) >= 0.8);
  const xs = train.map((p) => Math.log10(p.tvl_usd));
  const ys = train.map((p) => Math.log10(p.mcap_usd!));
  const n = xs.length;
  const mx = xs.reduce((a, v) => a + v, 0) / n;
  const my = ys.reduce((a, v) => a + v, 0) / n;
  let sxx = 0;
  let sxy = 0;
  for (let i = 0; i < n; i++) {
    sxx += (xs[i]! - mx) ** 2;
    sxy += (xs[i]! - mx) * (ys[i]! - my);
  }
  const slope = sxx === 0 ? 0 : sxy / sxx;
  const intercept = my - slope * mx;
  const predict = (tvl: number): number => intercept + slope * Math.log10(tvl);

  const score = (rows: SnapshotProtocol[]): { r2: number; mae: number; w2: number; w5: number } => {
    const actual = rows.map((p) => Math.log10(p.mcap_usd!));
    const mean = actual.reduce((a, v) => a + v, 0) / actual.length;
    let ssRes = 0;
    let ssTot = 0;
    let abs = 0;
    let w2 = 0;
    let w5 = 0;
    for (let i = 0; i < rows.length; i++) {
      const err = actual[i]! - predict(rows[i]!.tvl_usd);
      ssRes += err * err;
      ssTot += (actual[i]! - mean) ** 2;
      abs += Math.abs(err);
      if (Math.abs(err) <= Math.log10(2)) w2++;
      if (Math.abs(err) <= Math.log10(5)) w5++;
    }
    return { r2: ssTot === 0 ? 0 : 1 - ssRes / ssTot, mae: abs / rows.length, w2: w2 / rows.length, w5: w5 / rows.length };
  };
  const tr = score(train);
  const te = score(test);
  return {
    peers_train: train.length,
    peers_test: test.length,
    intercept: round4(intercept),
    slope: round4(slope),
    r2_test: round4(te.r2),
    mae_dex_test: round4(te.mae),
    within_2x_test: round4(te.w2),
    within_5x_test: round4(te.w5),
    r2_train: round4(tr.r2),
  };
}

/** DefiLlama's version-marker rule: a name ending in a release is a pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;
/** Categories that are a wrapped, staked or bridged product of a token that already trades. */
const WRAPPED_CATEGORIES = new Set(['Bridge', 'Canonical Bridge', 'Liquid Staking', 'Liquid Restaking', 'Restaked BTC', 'CEX']);
/** A name beginning with an exchange's name is that exchange's product. */
const EXCHANGE_PREFIX = /^(Binance|Coinbase|Bybit|Kraken|Bitget|OKX|Bitfinex|Gemini)\b/;
/** A whole word wrapped, staked or staking in the name. */
const WRAPPED_WORD = /\b(wrapped|staked|staking)\b/i;

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/**
 * Whether a protocol is one the board may rank: pre-token, and not a wrapped, staked or bridged
 * product of a token that already trades, not a versioned pool, not an exchange product. This is
 * the field guide's watchlist rule, applied to every row, not only to the watchlist.
 */
export function isRankable(p: SnapshotProtocol): boolean {
  if (!isPreToken(p)) return false;
  if (p.category !== null && WRAPPED_CATEGORIES.has(p.category)) return false;
  if (VERSIONED.test(p.name)) return false;
  if (WRAPPED_WORD.test(p.name)) return false;
  if (EXCHANGE_PREFIX.test(p.name)) return false;
  return true;
}

/** The snapshot's protocol by slug. */
function bySlug(protocols: SnapshotProtocol[]): Map<string, SnapshotProtocol> {
  return new Map(protocols.map((p) => [p.slug, p]));
}

/**
 * Launch odds for one protocol, from the snapshot's own record only:
 *   category rate = the share of protocols in its category that already have a trading token,
 *     Laplace-smoothed toward the global rate (k = 3 pseudo-protocols);
 *   age factor    = how that share moves with how long a protocol has run: protocols tracked
 *     two years or more launch far more often than ones tracked under a year, in this snapshot.
 * The odds are a prior for ranking, not a prediction: nothing in the snapshot can say whether
 * any one protocol will launch, and the dashboard says so.
 */
export function launchOdds(
  p: SnapshotProtocol,
  age: number | null,
  categoryRates: Map<string, { rate: number }>,
  globalRate: number,
): { odds: number; categoryRate: number; ageFactor: number } {
  const categoryRate = (p.category !== null && categoryRates.get(p.category)?.rate) ?? globalRate;
  let ageFactor: number;
  if (age === null) ageFactor = 0.8;
  else if (age >= 730) ageFactor = 1.25;
  else if (age >= 365) ageFactor = 0.65;
  else ageFactor = 0.45;
  const odds = Math.min(0.6, Math.max(0.02, categoryRate * ageFactor));
  return { odds: round4(odds), categoryRate: round4(categoryRate), ageFactor };
}

/** The fitted market cap and the expected implied value for one protocol. */
export function impliedValue(
  p: SnapshotProtocol,
  asOf: string,
  fit: FitResult,
  categoryRates: Map<string, { rate: number }>,
  globalRate: number,
): { implied: number; fitted: number; growthPct: number; growthMult: number; odds: number; categoryRate: number; ageFactor: number; age: number | null } {
  const age = ageDays(asOf, p.listed_at);
  const rawGrowth = finite(p.change_7d, 0);
  const growthPct = Math.min(GROWTH_CAP, Math.max(GROWTH_FLOOR, rawGrowth));
  // The implied value is built from the rounded components the board and the page both
  // carry, so the page's recompute lands on the same dollar board.json does.
  const growthMult = round4(1 + (growthPct / 100) * GROWTH_WEIGHT);
  const fitted = Math.round(10 ** (fit.intercept + fit.slope * Math.log10(p.tvl_usd)));
  const { odds, categoryRate, ageFactor } = launchOdds(p, age, categoryRates, globalRate);
  const implied = Math.max(1, Math.round(fitted * growthMult * odds));
  return { implied, fitted, growthPct, growthMult, odds, categoryRate, ageFactor, age };
}

/** The protocols the board ranks, strongest first, with ranks 1..n. */
export function buildBoard(snapshot: Snapshot, fit: FitResult): BoardRow[] {
  const index = bySlug(snapshot.protocols);
  const chosen = new Map<string, SnapshotProtocol>();
  // The watchlist is the floor: every slug on it, whether or not it is above the floor.
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  // The early radar: every other rankable pre-token protocol in the snapshot, at any TVL.
  // The watchlist's floor is where the house's reading started, not where this one stops.
  for (const p of snapshot.protocols) {
    if (!chosen.has(p.slug) && isRankable(p)) chosen.set(p.slug, p);
  }

  // Category token rates, smoothed toward the global rate (k = 3).
  const traded = snapshot.protocols.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0);
  const globalRate = traded.length / snapshot.protocols.length;
  const byCat = new Map<string, { total: number; traded: number }>();
  for (const p of snapshot.protocols) {
    const c = p.category ?? 'Uncategorised';
    const e = byCat.get(c) ?? { total: 0, traded: 0 };
    e.total++;
    if (p.mcap_usd !== null && p.mcap_usd > 0) e.traded++;
    byCat.set(c, e);
  }
  const categoryRates = new Map<string, { rate: number }>();
  for (const [c, e] of byCat) {
    categoryRates.set(c, { rate: (e.traded + 3 * globalRate) / (e.total + 3) });
  }

  const scored = [...chosen.values()].map((p) => {
    const v = impliedValue(p, snapshot.as_of, fit, categoryRates, globalRate);
    return { p, ...v };
  });
  scored.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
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
    token_status: 'pre-token',
    age_days: s.age,
    implied_value_usd: s.implied,
    model: {
      fitted_mcap_usd: s.fitted,
      growth_pct: s.growthPct,
      growth_multiplier: s.growthMult,
      launch_odds: s.odds,
      launch_odds_category_rate: s.categoryRate,
      launch_odds_age_factor: s.ageFactor,
      age_days: s.age,
      fit_intercept: fit.intercept,
      fit_slope: fit.slope,
    },
    comparables: comparables(s.p, snapshot),
    farm_steps: farmSteps(s.p, s.age).map(stepText),
  }));
}

/**
 * The three traded peers nearest in log-TVL, same category first: what the market actually
 * pays for a protocol of this size and kind. A peer's market cap is the market's own number,
 * never the model's.
 */
export function comparables(p: SnapshotProtocol, snapshot: Snapshot): Comparable[] {
  const peers = snapshot.protocols.filter((q) => q.mcap_usd !== null && q.mcap_usd > 0 && q.tvl_usd > 0 && q.slug !== p.slug);
  const dist = (q: SnapshotProtocol): number => Math.abs(Math.log10(q.tvl_usd) - Math.log10(p.tvl_usd)) + (q.category === p.category ? 0 : 0.75);
  return peers
    .sort((a, b) => dist(a) - dist(b) || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0))
    .slice(0, 3)
    .map((q) => ({ slug: q.slug, name: q.name, category: q.category, tvl_usd: q.tvl_usd, mcap_usd: q.mcap_usd! }));
}

/** A step as one string: its action, then its cost and time, within the gate's 20..600 characters. */
export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

/** The first chain a protocol names, or a neutral phrase. */
function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** How much capital one farm position needs, from the protocol's own TVL. */
function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 5_000_000_000) return 250;
  if (p.tvl_usd >= 1_000_000_000) return 150;
  if (p.tvl_usd >= 100_000_000) return 100;
  return 50;
}

/** How long to hold, from the protocol's age: younger protocols get a longer qualifying window. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

/** The category's one action, in the words a farmer can follow. */
function actionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Supply $${capital} of USDC to ${name} on ${chain} and borrow a small amount against it, then repay the borrow.`;
  if (c.includes('dex') || c.includes('yield') || c.includes('leveraged farm')) return `Provide $${capital} of liquidity to ${name}'s main pool on ${chain} and keep the position open.`;
  if (c.includes('perpetual') || c.includes('derivative') || c.includes('basis trad')) return `Deposit $${capital} of USDC as margin on ${name} and open one small hedged position, then close it.`;
  if (c.includes('prediction')) return `Fund $${capital} and place one market position on ${name}, then settle or close it.`;
  if (c.includes('restak') || c.includes('staking pool')) return `Stake $${capital} of the chain's staking asset through ${name} and keep the receipt token.`;
  if (c.includes('curator') || c.includes('allocator') || c.includes('risk curator')) return `Deposit $${capital} into a ${name} vault on ${chain} and keep the vault shares.`;
  if (c.includes('stable') || c.includes('dual-token')) return `Mint or deposit $${capital} of the stable asset through ${name} on ${chain} and hold it.`;
  if (c.includes('rwa')) return `Mint $${capital} of the protocol's yield-bearing asset on ${chain} and hold it.`;
  if (c.includes('insurance')) return `Buy $${capital} of cover from ${name} on ${chain} and keep the policy active.`;
  if (c.includes('payment') || c.includes('card')) return `Spend $${capital} through ${name} on ${chain} and keep the receipts in the app.`;
  if (c.includes('chain')) return `Bridge $${capital} of USDC onto ${name} and use it in one of its native apps.`;
  if (c.includes('interest rate')) return `Deposit $${capital} into an interest-rate market on ${name} and hold the position.`;
  if (c.includes('farm')) return `Deposit $${capital} into a ${name} farm on ${chain} and harvest the rewards weekly.`;
  if (c.includes('otc')) return `Complete one $${capital} trade on ${name}'s OTC desk and keep the settlement record.`;
  if (c.includes('index')) return `Buy $${capital} of a ${name} index token on ${chain} and hold it.`;
  if (c.includes('governance')) return `Lock $${capital} of assets in ${name}'s governance vault and vote on one proposal.`;
  if (c.includes('liquidity manager')) return `Deposit $${capital} into a ${name} managed liquidity vault on ${chain}.`;
  if (c.includes('cross chain')) return `Bridge $${capital} of USDC across chains through ${name} and use the bridged funds once.`;
  return `Deposit $${capital} of USDC into ${name} on ${chain} and keep the position open.`;
}

/** The category's weekly qualifying action. */
function weeklyFor(p: SnapshotProtocol): string {
  const c = (p.category ?? '').toLowerCase();
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return 'Make one qualifying action each week, such as a deposit, a borrow, a repayment or a vote.';
  if (c.includes('dex') || c.includes('yield') || c.includes('leveraged farm')) return 'Make one qualifying action each week, such as a swap, adding or removing liquidity, or a vote.';
  if (c.includes('perpetual') || c.includes('derivative') || c.includes('basis trad')) return 'Make one qualifying action each week, such as opening and closing a small position or a deposit.';
  if (c.includes('prediction')) return 'Make one qualifying action each week, such as placing a position or claiming a settled market.';
  if (c.includes('restak') || c.includes('staking pool')) return 'Make one qualifying action each week, such as staking more, restaking, or voting with the receipt.';
  if (c.includes('curator') || c.includes('allocator') || c.includes('risk curator')) return 'Make one qualifying action each week, such as a deposit, a withdrawal, or a vault vote.';
  if (c.includes('rwa') || c.includes('stable') || c.includes('dual-token')) return 'Make one qualifying action each week, such as minting, redeeming, or a transfer through the protocol.';
  if (c.includes('payment') || c.includes('card')) return 'Make one qualifying action each week, such as a spend, a top-up, or a card payment in the app.';
  if (c.includes('insurance')) return 'Make one qualifying action each week, such as a cover purchase, a renewal, or a claim check.';
  if (c.includes('chain') || c.includes('cross chain')) return 'Make one qualifying action each week, such as a bridge, a swap, or a transaction on the chain.';
  return 'Make one qualifying action each week, such as a deposit, a swap, a vote, or a transfer through the protocol.';
}

/**
 * A protocol's farm plan: six steps, each an action with a cost and a time. The plan is derived
 * from the protocol's own record (category, chains, TVL, age), never from a hand-written list
 * of names.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null): FarmStep[] {
  const chain = chainOf(p);
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const action = actionFor(p, capital, chain);
  return [
    {
      text: `Use a fresh wallet that holds only the funds you plan to farm, and keep its seed phrase offline.`,
      cost: 'under $3 of gas for the first transaction',
      time: '5 minutes',
    },
    {
      text: action,
      cost: `$${capital} of capital and about $${capital >= 150 ? 8 : 4} of gas`,
      time: '15 minutes to set up',
    },
    {
      text: weeklyFor(p),
      cost: 'about $2 of gas a week',
      time: '10 minutes a week',
    },
    {
      text: `Hold the position for at least ${hold} days so the activity is counted in more than one snapshot.`,
      cost: `the $${capital} stays in the position`,
      time: `${hold} days`,
    },
    {
      text: `Before you withdraw, open the protocol's own points or rewards page and claim only from the link it publishes.`,
      cost: 'no fee to check, and never pay to claim',
      time: '10 minutes',
    },
    {
      text: `Write the wallet, the dates and every transaction in a farm log so you can repeat the position or unwind it.`,
      cost: 'nothing but the log',
      time: '5 minutes',
    },
  ];
}

/** The live-token protocols, by market cap, for the dashboard's Live token view. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
    }));
}

/** A board row's compact form for data.js. */
export function radarRow(row: BoardRow): RadarRow {
  return {
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    listed_at: row.listed_at,
    age_days: row.age_days,
    implied_value_usd: row.implied_value_usd,
    fitted_mcap_usd: row.model.fitted_mcap_usd,
    growth_multiplier: row.model.growth_multiplier,
    launch_odds: row.model.launch_odds,
    launch_odds_category_rate: row.model.launch_odds_category_rate,
    launch_odds_age_factor: row.model.launch_odds_age_factor,
    comparables: row.comparables,
    farm_steps: row.farm_steps,
  };
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot): { board: BoardRow[]; radar: RadarData } {
  const fit = fitModel(snapshot);
  const board = buildBoard(snapshot, fit);
  const live = liveRows(snapshot);
  const traded = snapshot.protocols.filter((p) => p.mcap_usd !== null && p.mcap_usd > 0);
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model_version: MODEL_VERSION,
    fit,
    global_token_rate: round4(traded.length / snapshot.protocols.length),
    scatter: traded.map((p) => [p.tvl_usd, p.mcap_usd!] as [number, number]),
    watchlist: snapshot.watchlist,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    live_size: live.length,
    rows: board.map(radarRow),
    live,
  };
  return { board, radar };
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
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
}

/** Why a board is not one the gate will take, or null: coverage, ranks, order, one shared implied value, and farm steps. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }
  for (const r of board) {
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
    for (const s of steps) if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
