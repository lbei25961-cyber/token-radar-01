# Token Radar — the model (calibrated-1)

The board ranks every rankable pre-token protocol in the sealed snapshot: all 40 watchlist
protocols (the house's floor, always covered) plus every other protocol that records no token
(no market cap, no CoinGecko id, no symbol in its record) and is not an exchange product, a
versioned pool, or a wrapped/staked namesake of a token that already trades. Protocols whose
token already trades are never ranked; the dashboard's Already trading tab shows the largest
30 of them at the market's own values.

## Implied value

Calibrated from the snapshot itself — no external data, no hand-kept list of names:

- **multiple** — for the protocol's category, the median market-cap / TVL ratio of the
  snapshot's own live-token protocols in that category (128 live samples across all
  categories; a category needs at least 4 samples to earn its own median, otherwise the
  global median applies). Clamped to [0.04, 2.5].
- **base** = `tvl_usd × multiple`
- **growth** = `1 + (clamp(change_7d, -50, 100) / 100) × 0.6` — an unreported 7-day change
  counts as 0.
- **track** = `0.70 + 0.30 × min(age_days, 1460) / 1460`, where age runs from `listed_at` to
  the snapshot's `as_of`; an unreported listing day counts as 365 days.
- **breadth** = `1 + 0.02 × min(chains − 1, 5)`
- **implied_value_usd** = `clamp(round(base × growth × track × breadth), 1, 1e14)`

The reading: a pre-token protocol is worth what the market already pays, per dollar of TVL,
for trading protocols doing the same kind of work — adjusted for whether its TVL is growing,
how long it has run with no token, and how many chains it has reached. Each row of board.json
carries its own factors (`model.category_multiple`, `growth_multiplier`, `track_multiplier`,
`breadth_multiplier`), so any row can be re-derived from the snapshot's ten fields alone.

## Farm plans

Seven steps per protocol, assembled from its own record: a fresh-wallet setup on its primary
chain, a core action and a second action chosen by its category (supply/borrow for lending,
liquidity/swaps for a DEX, stake/operator choice for staking, crossings for a bridge, margin
trades for derivatives, vault deposits for curators and yield, and so on), a hold window sized
by its age (21–60 days), a weekly cadence action, a points-page check with a never-pay-to-claim
warning, and a log-plus-exit step. Working capital is tiered by the protocol's TVL
($50–$500) and gas is priced by its primary chain (Ethereum dear, most other chains ~$1,
Solana under $1). Every step states its cost and its time, and lands inside the gate's
20–600 characters.

## Determinism

Outputs are pure functions of the snapshot and the repository files: fixed sort orders with
slug tie-breaks, medians on sorted copies, no clock, no randomness. Two runs of main.ts write
byte-identical board.json, data.js and dossier.json.
