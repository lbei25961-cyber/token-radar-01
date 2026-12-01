# GATE_CHECK — token-radar-01 local verification

Verified 2026-12-01 against the kit's development snapshot
(`kit/token-radar-01-kit/input/snapshot.json`: 758 protocols, 40 watchlist, floor $50,000,000,
as_of 2026-11-14). Environment: Node v24.22.1 (≥ 22.18 required; the grader's 22.23.4 runs the
same erasable-syntax TypeScript). There is no local grade for this competition — the server
grades every entry — so this file records a self-check that implements the seven gate rows of
RULES.txt verbatim (`check-gate.mjs`, in this directory), run as:

```
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../../hidden_files/kit/token-radar-01-kit/input/snapshot.json
node check-gate.mjs out ../../hidden_files/kit/token-radar-01-kit/input/snapshot.json
```

## Determinism

main.ts was run twice into separate output directories; `diff -r` reported no differences —
board.json, data.js, dashboard/, screenshots/ and dossier.json are byte-identical across runs.
A third run with the prescribed command above reproduced the same bytes again. The model uses
fixed sort orders with slug tie-breaks and medians on sorted copies; `main.ts` and
`lib/model.ts` contain no `Date.now` or `Math.random` (checked).

## The seven gate rows

| Gate row | Result | Detail |
|---|---|---|
| dashboard_files | PASS | 3 files (index.html, radar.css, radar.js), 23,861 bytes total; no http/https address in any HTML attribute value, CSS file or JS import specifier |
| board_file | PASS | 198 rows, board.json 417,705 bytes (≤ 8 MiB); every slug is one of the snapshot's 758 protocols; names non-empty; ranks positive integers; implied values positive integers ≤ 1e14 |
| sorted_by_value | PASS | ranks are exactly 1..198 once each; implied value never rises as rank ascends; values are not all equal (top $518,732,157) |
| coverage | PASS | all 40 watchlist slugs appear among the rows (the board ranks every rankable pre-token protocol, so coverage is structural, not a top-up) |
| farm_steps | PASS | every row holds exactly 7 steps; trimmed step lengths run 114..346 characters, inside 20..600 |
| screenshots | PASS | 3 PNGs, each 1280×960 (long side ≤ 1440, short side ≥ 800): 1-board.png 179,620 B; 2-detail.png 228,931 B; 3-filtered.png 183,631 B — all ≤ 512 KiB |
| dossier_matches | PASS | dossier.json is 814,836 bytes (≤ 1.5 MiB); rebuilding with `buildDossier(out, {text_max_bytes: 65536})` — with the text cap alone and with the gate's file caps — both reproduce it byte for byte |

## Extra hygiene checks

| Check | Result | Detail |
|---|---|---|
| dashboard source size | PASS | 23,861 bytes against the 65,536-byte dossier text cap, so the judge reads every source file whole |
| standard library only | PASS | imports are node:fs, node:path, node:url plus the local lib/model.ts and vendor/makefun-board.ts; zero dependencies, no package.json |
| screenshots are real renders | PASS | taken with a headless Chromium (Puppeteer, installed as local tooling in /tmp, not part of the entry) against the program's own out/ output: board overview, the rank-1 protocol's detail drawer, and a chain=Base filtered view (39 of 198 rows) |

## The entry at a glance

- Model `calibrated-1`: implied = TVL × category multiple × growth × track record × breadth,
  the multiple being the median market-cap/TVL of the snapshot's own live-token protocols in
  the same category (global median 0.2138× where a category has fewer than 4 live samples),
  clamped to [0.04, 2.5]. Full statement in MODEL.md and on the dashboard itself.
- Board: 198 rows — every rankable pre-token protocol (watchlist 40 included), each with a
  7-step farm plan assembled from its category, primary chain, TVL tier and age.
- Dashboard: sortable columns, chain/category filters, watchlist toggle, search, a detail
  drawer per protocol with its model factors and farm plan, and an Already trading tab that
  keeps the 30 largest live-token protocols apart at market values.
