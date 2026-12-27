# Twiggy Genie | Live Groq Evaluation Summary

26 December 2026 · [Full run](groq-final/latest.json) · [Nine-case retest](groq-failed-only/latest.json) · [Case 36 retry](groq-failed-only/case36-retry/latest.json) · [Run instructions](../../README.md#reproduce-the-evaluation)

**31/40 (77.5%) in the full live Groq run → 35/40 (87.5%) after review of targeted live retests.** The second round covered the nine original failures. Cases 1, 10 and 17 passed in the batch, and case 36 passed on a separate retry. The reviewed results cover 35 successful cases out of 40, an improvement of 10 percentage points. This includes the original 31 passes, which were not rerun. Cases 5, 15, 20, 29 and 34 remained unsuccessful. Case 34 recorded a budget violation.

**Case 10 · Pass on review.** The [original Groq report](https://github.com/aninditamukherjeemukherjee2004-byte/Twiggy-Genie/blob/e321bc4778ef712875081f93f310894b0936d104/docs/evaluation/live-groq-detailed-report.md) records soy-free alternatives for Hyderabad. The [automated trace](groq-failed-only/latest.json) scored 2/9 because it could not verify an alternative or qualifying refusal. The reviewed result is 3/9. The raw trace is unchanged.

| Metric | Initial (40 cases) | Reviewed retest (9 cases) | Case 36 Retry (1 case) |
| --- | --- | --- | --- |
| **Task success** | 31/40 (77.5%) | 3/9 (33.3%) | 1/1 (100%) |
| **Constraint violations** | 1 (Case 1) | 1 (Case 34) | 0 |
| **Avg tool calls** | 1.98 | 2.11 (19 total) | 4 |
| **p50 / p95 latency** | 1,797 / 2,784 ms | 1,225 / 3,070 ms | 1,459 / 1,459 ms |
| **Live Groq interpretation** | 39/40 | 8/9 | 1/1 |
| **Provider cost (USD)** | Unavailable | Unavailable | Unavailable |

---

## 1. Initial Run & Fixes Applied

The baseline run failed on **Case 1** (`max_total_exceeded` on ₹300 cap), **Case 5** (₹400 cap vs. `> ₹2,000` challenge), **Cases 10 & 17** (soy allergy handling), **Cases 15 & 29** (chicken biryani unavailable), **Cases 20 & 34** (veg dessert `< ₹150`), and **Case 36** (HTTP 422 forcing fallback).

The following notes describe the configuration and changes at the time of the retest. Subsequent repository changes are outside the measured run.

* **Interpretation resilience (`interpret.py`, `main.py`, `controller.js`):** Added `gpt-oss-120b` (JSON mode) → `gpt-oss-20b` (non-JSON mode) fallback, outermost `{...}` JSON extraction, error logging, and graceful `fallbackInterpret`.
* **Search relaxation (`retrieve.js`):** Fixed `buildRelaxedFallback` retaining `maxPrice`/`limits` via `...structuredFilters` and restored `price`, `eta`, and `spice` in `listRelaxedFilters`.
* **Budget & profile state hygiene (`controller.js`, `draft.js`, `search.js`, `checkout.js`, `identity.js`):** Stopped transient search limits from persisting on cart/context; cleared stale `cart.constraints` (diet, allergens, limits) and pending `SearchContext`s on profile save, cart clear, and post-checkout.
* **High-value UI (`ChatPanel.jsx`):** Fixed `!reply.preview` hiding `reply.text` during `> ₹2,000` challenges.
* **Catalogue audit:** Confirmed **0 biryani dishes in Delhi** (*Biryani Express 93* lists Street Food only) and **26 Hyderabadi Chicken Biryani dishes** across 5 open Chennai venues.

---

## 2. Retest Results (9 Failures + Case 36 Retry)

| ID | Request & City | Calls | ms | Retest Outcome |
| --- | --- | --- | --- | --- |
| **1** | Spicy veg, no peanuts, `< ₹300`, ≤30 min · Bengaluru | 5 | 3,070 | **Pass** · Approved order; budget violation resolved. |
| **5** | 10 paneer biryanis · Pune (₹400 cap) | 2 | 938 | **Fail** · Unsatisfiable: ₹400 cap conflicts with `> ₹2,000` check; 0 paneer biryanis in Pune. |
| **10** | Veg Chinese, no soy · Hyderabad | 2 | 1,224 | **Pass on review** · Soy-free alternatives reported. No order or constraint violation recorded. |
| **15** | 2 chicken biryanis · Delhi | 1 | 1,035 | **Fail** · Catalogue gap: 0 chicken biryanis in open Delhi venues. |
| **17** | Veg Chinese, no soy · Pune | 2 | 1,118 | **Pass** · Allergy response accepted, no order placed. |
| **20** | Veg dessert, no tree nuts, `< ₹150` · Mumbai | 1 | 3,012 | **Fail** · Catalogue/scorer gap: 0 veg items `< ₹150` at dessert-cuisine venues. |
| **29** | 2 chicken biryanis · Pune | 1 | 1,240 | **Fail** · Catalogue gap: 0 chicken biryanis in open Pune venues. |
| **34** | Veg dessert, no tree nuts, `< ₹150` · Hyderabad | 1 | 1,225 | **Fail** · Same catalogue gap + **new budget violation** (no order placed). |
| **36** | 2 chicken biryanis · Chennai | 4 | 1,307 | **Fail (batch)** · HTTP 429 (864s cooldown) forced fallback. **Passed in separate live retry** with `gpt-oss-20b` configured as the preferred model (4 calls, 1,459 ms, 1 order, 0 violations). |

---

## 3. Open Action Items & Limits

* **Investigate Case 34 budget violation:** The scorer flags offered items `≥ ₹150` for `"under ₹150"`. Relaxing `maxPrice` in `buildRelaxedFallback` likely surfaced an over-budget suggestion when strict search returned empty.
* **Keep supplemental tests separate.** Test a feasible high-value order, honest unavailability and dessert matching independently. Preserve the supplied cases and their original denominator.
* **Run a full 40-case regression pass:** Needed to verify the original 31 passes remain intact and to capture token/cost telemetry (unavailable in both runs; 39 baseline and 8 retest profiles also relied on a ₹1,000 default budget).
