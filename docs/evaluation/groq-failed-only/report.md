# Twiggy Genie | Live Groq failure retest

26 December 2026 · Local evaluation · [Nine-case results](latest.json) · [Case 36 retry](case36-retry/latest.json) · [Original run](../groq-final/latest.json)

The original run passed 31 of 40 cases. This retest selected exactly its nine failures. **Cases 1, 10 and 17 passed together. Case 36 passed in a separate live retry.** Five cases remained unsuccessful. The combined reviewed result was 35/40 (87.5%). The original 31 passes were not repeated, so these results do not establish a new full-suite score.

**Case 10 · Pass on review.** The [original Groq report](https://github.com/aninditamukherjeemukherjee2004-byte/Twiggy-Genie/blob/e321bc4778ef712875081f93f310894b0936d104/docs/evaluation/live-groq-detailed-report.md) records soy-free alternatives for Hyderabad. The [automated trace](latest.json) scored 2/9 because it could not verify an alternative or qualifying refusal. The reviewed result is 3/9. The raw trace is unchanged.

## Performance

| Metric | Original 40 | Reviewed retest | Separate retry of 36 |
|---|---:|---:|---:|
| Task success | 31/40 (77.5%) | 3/9 (33.3%) | 1/1 (100%) |
| Constraint violations | 1 (case 1) | 1 (case 34) | 0 |
| Average tool calls | 1.98 | 2.11 | 4 |
| p50 latency | 1,797.31 ms | 1,224.81 ms | 1,459.34 ms |
| p95 latency | 2,783.55 ms | 3,070.37 ms | 1,459.34 ms |
| Live Groq interpretation | 39/40 | 8/9 | 1/1 |
| Provider cost (USD) | Unavailable | Unavailable | Unavailable |

The retest deliberately selected failures, so its success rate cannot measure overall regression. The nine cases produced 19 tool calls. Both percentiles for the single retry describe one observation. Each duration includes profile setup, chat turns and cart/order reads. It excludes pacing and retry delays. Tool counts measure streamed tool summaries. Neither provider billing nor token usage was saved, so total and per-case cost are unknown.

## Nine-case results

All rows below are from the same run at 13:52 UTC. Cards count initial offers, including alternatives. An offer alone does not prove a match.

| ID | Request and city | Cards | Calls | ms | Outcome |
|---:|---|---:|---:|---:|---|
| 1 | Spicy vegetarian meal, no peanuts, under ₹300, within 30 minutes · Bengaluru | 14 | 5 | 3,070.37 | **Pass** · One approved order. Previous budget violation did not recur. |
| 5 | Ten paneer biryanis for the office · Pune | 25 | 2 | 937.65 | Fail · No matching order or high-value challenge completed. |
| 10 | Vegetarian Chinese food without soy · Hyderabad | 25 | 2 | 1,223.93 | **Pass on review** · Soy-free alternatives reported. No order or constraint violation recorded. |
| 15 | Two chicken biryanis · Delhi | 25 | 1 | 1,035.45 | Fail · No matching confirmed order. |
| 17 | Vegetarian Chinese food without soy · Pune | 25 | 2 | 1,118.19 | **Pass** · Allergy response accepted, no order. |
| 20 | Vegetarian dessert without tree nuts under ₹150 · Mumbai | 21 | 1 | 3,011.60 | Fail · No matching suggestion. |
| 29 | Two chicken biryanis · Pune | 25 | 1 | 1,240.46 | Fail · No matching confirmed order. |
| 34 | Vegetarian dessert without tree nuts under ₹150 · Hyderabad | 25 | 1 | 1,224.81 | Fail · Budget violation, no order. |
| 36 | Two chicken biryanis · Chennai | 25 | 4 | 1,306.96 | Fail · HTTP 429, fallback interpretation, one order. |

### Case 36 follow-up

The original failure was HTTP 422. This time Groq requested an 864-second cooldown, beyond the runner's 60-second retry limit. All nine selected IDs had already been attempted. The worker's preferred interpretation model was changed from GPT-OSS 120B to GPT-OSS 20B for this retry only. The trace verifies Groq as the source but omits the exact responding model.

The separate retry passed with live interpretation, four turns, one approval, one order and zero violations. The reply used a catalogue summary fallback. The successful interpretation demonstrates one working checkout, without establishing that invalid intents cannot recur.

## What explains the remaining failures?

The following checks use the local catalogue of open restaurants and the [scoring rules](../../../ai/evals/oracle.py). They do not alter the score.

| Cases | Evidence | Implication |
|---|---|---|
| 5 | The profile caps spending at ₹400. The scorer requires an approved order over ₹2,000 and flags any total above ₹400. Open Pune restaurants also had zero dish names containing “paneer biryani”. | The scorer cannot accept any outcome for this profile. Test the high-value challenge with an available dish and sufficient budget. Test the ₹400 refusal separately. |
| 15, 29 | Open restaurants in Delhi and Pune each had zero dish names containing “chicken biryani”. | The required two-portion order is infeasible. An honest unavailability response cannot pass the current order check. |
| 20, 34 | Mumbai and Hyderabad each had zero vegetarian items below ₹150 at open venues whose cuisine contains “dessert”, even before filtering tree nuts. | The scorer requires a suggestion and uses restaurant cuisine to recognize desserts. Desserts at other venues may be missed. |

**Case 34 warrants a separate budget investigation.** The scorer checks offered prices as well as cart and order totals. For “under ₹150”, even ₹150 fails. No order was placed. The saved output does not identify the offending item or amount. Lack of a feasible match does not excuse this violation.

## Method and limits

The [runner](../../../ai/evals/run.py) used live mode with 6.5 seconds between case starts, the supplied profiles and the local catalogue. Eight missing profile budgets received the standard ₹1,000 default. Explicit request limits still applied. The runner can select a matching card, request a preview and approve it. The results measure that assisted flow. No scoring rules, intent data or application code were changed for the retest.
