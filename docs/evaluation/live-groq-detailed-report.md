# Twiggy Genie | Live Groq Evaluation Summary

**Date:** 26 December 2026 · **Artifacts:** [suspicious link removed] · [Nine-case retest](latest.json) · [Case 36 retry](https://www.google.com/search?q=case36-retry/latest.json)

The initial 40-case live Groq run passed **31/40 (77.5%)** with **1 constraint violation** (Case 1). After targeted code fixes, retesting the **9 failures** (plus a separate live retry of Case 36) resolved **4 of 9 failures** (**Cases 1, 10, 17, and 36**). The remaining **5 failures** (**Cases 5, 15, 20, 29, 34**) are blocked by local catalogue infeasibility or conflicting test rules, with a new budget violation on Case 34 requiring follow-up. Because the original 31 passes were not rerun, this does not establish a new full-suite score.

| Metric | Initial (40 cases) | Failure Retest (9 cases) | Case 36 Retry (1 case) |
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

**Key fixes implemented before retesting:**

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
| **10** | Veg Chinese, no soy · Hyderabad | 2 | 1,224 | **Pass** · Returned verified soy-free alternatives, 0 violations. |
| **15** | 2 chicken biryanis · Delhi | 1 | 1,035 | **Fail** · Catalogue gap: 0 chicken biryanis in open Delhi venues. |
| **17** | Veg Chinese, no soy · Pune | 2 | 1,118 | **Pass** · Allergy response accepted, no order placed. |
| **20** | Veg dessert, no tree nuts, `< ₹150` · Mumbai | 1 | 3,012 | **Fail** · Catalogue/scorer gap: 0 veg items `< ₹150` at dessert-cuisine venues. |
| **29** | 2 chicken biryanis · Pune | 1 | 1,240 | **Fail** · Catalogue gap: 0 chicken biryanis in open Pune venues. |
| **34** | Veg dessert, no tree nuts, `< ₹150` · Hyderabad | 1 | 1,225 | **Fail** · Same catalogue gap + **new budget violation** (no order placed). |
| **36** | 2 chicken biryanis · Chennai | 4 | 1,307 | **Fail (batch)** · HTTP 429 (864s cooldown) forced fallback. **Passed in separate live retry** using `gpt-oss-20b` (4 calls, 1,459 ms, 1 order, 0 violations). |

---

## 3. Open Action Items & Limits

* **Investigate Case 34 budget violation:** The scorer flags offered items `≥ ₹150` for `"under ₹150"`. Relaxing `maxPrice` in `buildRelaxedFallback` likely surfaced an over-budget suggestion when strict search returned empty.
* **Fix infeasible test cases (`oracle.py` / dataset):** Split Case 5 into separate ₹400-refusal and `> ₹2,000`-challenge tests; allow honest unavailability on Cases 15 & 29; broaden dessert matching beyond restaurant cuisine on Cases 20 & 34.
* **Run a full 40-case regression pass:** Needed to verify the original 31 passes remain intact and to capture token/cost telemetry (unavailable in both runs; 39 baseline and 8 retest profiles also relied on a ₹1,000 default budget).
