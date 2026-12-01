# Token Radar — which pre-token protocol is worth farming next

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/Sanderbondd/token-radar-01/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/Sanderbondd/token-radar-01/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![make.fun bounty](https://img.shields.io/badge/make.fun-bounty-0f766e)](https://make.fun/bounty/token-radar-01)

A program (`main.ts`, Node 22, standard library only) that reads a sealed snapshot of
every protocol DefiLlama tracks and writes a web dashboard ranking the protocols that
record no token by their **expected implied value** — each with the steps to farm it.

Enter the bounty: https://make.fun/bounty/token-radar-01

## What it does

`main.ts` reads `/input/snapshot.json`, scores every pre-token protocol, and writes:

- `board.json` — 198 ranked rows (the whole 40-protocol watchlist, plus every other
  pre-token protocol the snapshot's own rule admits, at any TVL), each with an implied
  value, a fitted-value breakdown, three traded comparables, and a six-step farm plan.
- `data.js` — the same board for the dashboard, beside the page.
- `dashboard/` — a static page that renders with no network: sortable board, search and
  category/chain filters, a detail view for every protocol, a live-token table, and the
  method in the open.
- `screenshots/` — three renders of the dashboard (board, detail, filtered).
- `dossier.json` — built with `buildDossier` from `vendor/makefun-board.ts`.

## The model (fitted, not asserted)

```
implied value = 10^(a + b · log10 TVL) × growth multiplier × launch odds
```

- **Fitted market cap.** Log-log OLS of market cap on TVL, fitted at run time on the
  snapshot's traded peers (104 train / 24 held out, split by a hash of the slug):
  log10(mcap) = 3.5287 + 0.4591 · log10(TVL). Held out: R² 0.34, mean error 0.64 dex,
  42% of held-out caps within 2× of the real one. The dashboard shows the error — it
  does not hide it.
- **Growth multiplier.** The 7-day TVL change, clamped to −60%…+120%, moves the fitted
  cap by half its size.
- **Launch odds.** The share of protocols in the same category that already have a
  trading token, smoothed toward the global rate (16.9%), times an age factor
  (2+ years: 1.25, 1–2 years: 0.65, under a year: 0.45, unknown: 0.80), clamped to
  2–60%. A prior for ranking, not a prediction: nothing in the snapshot can say
  whether any one protocol will launch a token.

A protocol counts as pre-token when the snapshot records no market cap, no CoinGecko id
and no symbol for it — and it is not a wrapped, staked or bridged product of a token
that already trades, not a versioned pool, and not an exchange product. That is the
field guide's watchlist rule, applied to every row. Wrapped, staked and bridged
products, and every protocol that already has a trading token, sit in the Live token
table instead, at the market's own value.

Implied values are this entry's own claims, never make.fun's. Nothing here is
financial advice, and nothing predicts whether or when any protocol issues a token.

## Run it

```sh
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input <kit>/input/snapshot.json
```

The program runs twice and writes the same bytes: the fit is closed-form, the split is
a hash of the slug, and every tie breaks on the slug. No name is ever special-cased.

## Layout

- `main.ts` — the entry program.
- `lib/model.ts` — the snapshot parser, the fit, the odds, the board, the farm plans.
- `vendor/makefun-board.ts` — make.fun's dossier library, copied from the kit unchanged.
- `dashboard/` — `index.html`, `app.css`, `app.js` (no network, no framework).
- `screenshots/` — the three dashboard renders.
- `LICENSE` — MIT.

## License

MIT. See `LICENSE`.

---

<sub>Entered on [make.fun](https://make.fun/?ref=z8psr1yx&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
