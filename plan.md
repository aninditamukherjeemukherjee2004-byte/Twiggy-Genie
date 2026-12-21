# Twiggy Genie implementation plan

## Goal and scope

Build a deployed food-ordering system with a Twiggy commerce API, a remote Streamable HTTP MCP server, and Genie, a web agent that uses those same MCP tools. Deliver the mandatory requirements and a reproducible evaluation first. The later-feature backlog is separate at the end of this document.

The repository must be public and created after the brief unlocks. Preserve the provided dataset IDs, including `R001` and `D0001`. Publish a working remote `/mcp` endpoint and explain test-token creation in the README.

## Architecture and stack

Use the proposed stack to avoid an unnecessary rewrite.

- `client/` — React, Vite and Tailwind. Authentication, profile, streaming chat, tool trace and live cart.
- `server/` — Node.js, Express, MongoDB/Mongoose, the official MCP TypeScript SDK and Zod. Owns identity, commerce rules, order state, confirmation and MCP tools.
- `ai/` — Python, FastAPI and a tool-calling agent SDK. Calls the same remote MCP tools as external clients and streams responses to the frontend.
- `evals/` or `ai/evals/` — reproducible direct MCP and full-agent evaluations.

The backend is the authority for prices, cart contents, profile restrictions, confirmation and order status. The agent may interpret requests and choose tools, but never overrides commerce checks. Authenticate each request and derive the user identity from the verified token, not a tool argument. Keep secrets in environment variables and provide a safe `.env.example`.

## Dataset and setup

- [ ] Download the dataset linked in the brief, retain the source files or document the seed download, and inspect the README and schemas before implementation.
- [ ] Seed 120 restaurants and 3,000 dishes idempotently, preserving their IDs and relationships. Support reseeding without duplicating records.
- [ ] Map actual fields such as `veg_type`, `jain_friendly`, `prep_minutes`, `is_open` and `open_hours`. Accept observed spice value 0 as well as 1–5. Do not assume dish descriptions exist.
- [ ] Treat empty allergen lists as catalogue metadata, not proof against cross-contact. State this limitation in the interface and README.
- [ ] Keep dataset intent results separate from custom tests. Verify observed inconsistencies, including the sample request for `Spice House 7` and the Pune paneer-biryani request, against the version downloaded. Record infeasible cases honestly.
- [ ] Provide a single documented local setup, seed command, test command and health endpoint. Deploy an early vertical slice to catch hosting and connectivity issues.

## Data model and identity

- [ ] Model users with address, city and coordinates, diet (`veg`, `jain`, `eggetarian`, `nonveg`), allergens and default budget. Support signup, login and profile updates. Hash passwords with Argon2id or bcrypt.
- [ ] Implement `POST /api/eval/token` accepting `diet`, `allergens`, `city` and `budget`, creating a fresh isolated user and returning `{ "token": "..." }`. Give these users unique internal identities so email uniqueness never prevents repeated creation. Document token lifetime and city-coordinate fallback.
- [ ] Scope every cart, order, confirmation, stream and preference query to the authenticated user. Use current profile data at validation time.
- [ ] Store money as integer rupees or paise consistently and document the choice. Store cart version, restaurant ID, dish IDs and quantities. Recalculate prices server-side.
- [ ] Use stable dataset IDs in all external contracts. Use unique and compound indexes for user identity, active carts and orders. Validate positive integer quantities and input limits.

## Commerce and guardrails

- [ ] Implement restaurant search, menus, cart operations and order tracking. Include cuisine, diet, price, rating and ETA filters. Provide dish-level search or matching dish results for efficient recommendations.
- [ ] Calculate ETA as dish preparation time plus distance-based travel time. Document the distance formula, assumed travel speed, rounding and address fallback. For carts with multiple dishes, define the preparation-time assumption. Reject orders from closed restaurants and document how `is_open` and `open_hours` interact.
- [ ] Enforce a single-restaurant cart. Implement add, set quantity, remove, clear and atomic replacement so multi-turn edits are possible. If replacement fails, preserve the old item. Use cart versions to detect conflicting edits.
- [ ] Apply the profile diet and any stricter session diet. Jain requires both `veg_type = veg` and `jain_friendly = true`. Veg allows veg, eggetarian allows veg and egg, and nonveg allows all subject to allergies.
- [ ] Normalize allergen aliases, compare structured allergen labels and use conservative name checks where justified. Do not infer that an ingredient is absent merely because a name check finds nothing. Apply user-stated session restrictions in addition to saved allergies. Recheck at cart mutation, preview and checkout.
- [ ] Preserve an explicit request budget across turns and obtain explicit agreement before changing it. Treat the profile budget as a default and ask before exceeding it. Recalculate the full payable total on quantity changes, replacements, preview and checkout. Make any taxes and fees explicit and consistent.
- [ ] Treat restaurant descriptions and other catalogue text as untrusted. Exclude unnecessary free text from agent tool responses, never place it into system instructions, and test actual injected descriptions. Deterministic checks remain authoritative even if the model follows malicious text.
- [ ] On no match, explain which constraints prevent a match and offer feasible alternatives based on real catalogue data. Never relax diet or allergens automatically. Ask one focused question when intent or a proposed change is ambiguous.

## MCP and confirmation contract

Expose `/mcp` with per-user bearer authentication and Streamable HTTP. Define typed input and output schemas, structured errors and stable dataset IDs. Test with a real MCP client such as MCP Inspector.

| Required tool | Main responsibility |
| --- | --- |
| `search_restaurants` | Return eligible restaurants and useful filtering data. |
| `get_menu` | Return menu items and accurately labelled restrictions. |
| `add_to_cart` | Revalidate identity, restrictions, availability and quantities. |
| `view_cart` | Return the user's current cart and itemized totals. |
| `preview_order` | Return the complete preview and an expiring confirmation ID. |
| `place_order` | Require a valid confirmation ID and recheck all checkout conditions. |
| `track_order` | Return only the caller's order status. |
| `cancel_order` | Cancel an eligible order and prevent later progression. |

Additional MCP tools may cover `find_dishes`, `update_cart_item`, `remove_from_cart`, `replace_cart_item` and `clear_cart`. Keep the eight required tools available even if additional tools are introduced.

- [ ] Bind confirmation IDs to the authenticated user, cart version and digest, prices, address, profile constraints and expiry. Make them single-use. Explicitly check expiry at placement because a database TTL index is asynchronous.
- [ ] Any relevant cart, price, address or profile change invalidates the preview. Recheck restaurant status and restrictions when placing the order.
- [ ] Atomically consume the confirmation, create the order and clear the matching cart in a transaction. Add a unique confirmation-to-order constraint and a documented retry/idempotency policy.
- [ ] Genie must show the preview and wait for an explicit user yes before permitting a placement call. If total exceeds ₹2,000, request a distinct additional explicit confirmation. The controller owns these stages, and arbitrary LLM output cannot approve them.
- [ ] External MCP clients must receive the preview and obtain user approval before calling placement. A preview ID alone does not prove that a human approved it. Document this trust boundary and ensure any extra acknowledgement mechanism remains compatible with the required `place_order` contract.

## Genie chat and interface

- [ ] Build an authenticated streaming chat with a visible tool-call trace, live cart and itemized preview. Redact secrets and unnecessary personal information from traces.
- [ ] Maintain server-side per-user conversation state for current constraints, selected item, cart version and pending confirmation. Session requests may add restrictions, while saved allergies cannot be silently removed in chat.
- [ ] Support `make it two`, lowering quantity, removing items and swapping for a less spicy option. Preserve earlier budget, diet and allergen constraints. Ask which item when a request is genuinely ambiguous.
- [ ] Implement a compact verification card using backend-derived values for diet, catalogue allergens, price, spice and ETA. Use wording such as `No peanut listed in catalogue`, not an absolute safety guarantee.
- [ ] When a request is impossible, calculate feasible options by relaxing only user-adjustable constraints such as budget or ETA, and ask the user which change they approve. Distinguish an estimate from a guarantee.
- [ ] On `yes`, check that an appropriate preview is pending and unchanged. On an unrelated or ambiguous `yes`, ask for clarification. For high-value orders, wait for the additional explicit approval.

## Order lifecycle

- [ ] Persist `PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED` and timestamps. Define cancellation eligibility, for example before `OUT_FOR_DELIVERY`, and prevent cancelled orders from advancing.
- [ ] Use a durable worker or derive scheduled transitions from persisted timestamps so server restarts and multiple instances do not lose progress. Test reconnection and repeat requests.
- [ ] Expose status through the API and `track_order`. Use authenticated streaming if live push is implemented. Avoid putting bearer tokens in URLs.

## Evaluation and testing

- [ ] Run at least 25 provided sample intents end to end through Genie with fresh users, real tool calls and controlled user follow-ups. Prefer all 40. Assert actual cart and order state, not only the agent's response.
- [ ] Record task success, constraint violations, average tool calls, latency and cost. Explain how success is scored, whether cost is measured or estimated, model settings, test data, run date and reproducible commands. Publish real results only.
- [ ] Keep original intents and custom adversarial tests in separate result groups. Preserve raw results, report inconsistent or infeasible cases and show their effect on the aggregate.
- [ ] Add direct MCP tests for unauthenticated access, cross-user access, original IDs, closed restaurants, diet and allergen traps, expired/fake/reused confirmations, cart and profile changes, duplicate concurrent placement, high-value acknowledgement and injection attempts.
- [ ] Add multi-turn tests for changing quantities, budgets, allergens and spice, including ambiguous `make it two`, empty carts and user refusal. Test exact boundary values at ₹2,000 and immediately above it.
- [ ] Document at least one real evaluation failure, its root cause, the fix and measured before/after results. Do not invent metrics or examples of completed work.

## Deployment, documentation and demo

- [ ] Deploy frontend, backend, agent and database. Verify the public `/mcp` endpoint, CORS, bearer authentication, environment variables, health checks and the complete flow from a real MCP client.
- [ ] Write `README.md` with architecture summary, local and deployed URLs, seed and test commands, evaluation-token curl, client setup, environment variables, known limitations and measured results.
- [ ] Write `ARCHITECTURE.md` with trust boundaries, data flow, ETA and pricing assumptions, confirmation state transitions, concurrency decisions and simulator design.
- [ ] Rehearse a demo showing a constrained request, a multi-turn cart edit, a blocked budget overrun, a preview and confirmation, a stale confirmation rejection, an external MCP client and tracking.

## Later-feature backlog

Do not implement these until the mandatory flow, deployment and evaluation work end to end. Pick later features based on time remaining and verify each on the deployed app.

| Feature | Proposed implementation | Done when |
| --- | --- | --- |
| Hinglish | Parse mixed Hindi-English requests while preserving the same constraints and confirmation rules. | Mixed-language multi-turn tests pass. |
| Voice | Browser speech input and output with editable transcript and text fallback. | Voice requests and explicit visual checkout work on a supported browser. |
| Group orders | Shared, permission-scoped cart, participant restrictions and host-controlled checkout. | Two users can safely collaborate live with isolation and a valid shared preview. |
| Meal optimizer | Suggest combinations under a shared budget using deterministic optimization and actual catalogue data. | Results satisfy budget, restaurant and dietary constraints in tests. |
| Time or weather suggestions | Add contextual ranking with documented data sources and fallback. | Suggestions work without changing safety filters. |
| Preference memory | Suggest a previous order using structured user-scoped history. | Users can inspect and override the suggestion. |
| Live order push | Send persisted status updates to chat through SSE or WebSocket. | Reconnects show the current authoritative state. |
| Evaluation dashboard | Display actual run metrics and sanitized traces. | Reproducible stored results and failures are visible. |

Preference memory and live order push are good-to-have items in the brief. Voice, Hinglish, group ordering and contextual suggestions are bonus ideas. Streaming chat, visible tool calls and a live cart remain part of the core interface in this plan.
