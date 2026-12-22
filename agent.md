# Twiggy Genie coding agent instructions

Read `plan.md` and inspect the repository before editing. Follow the build sequence there. Deliver a deployed commerce API, remote MCP server and streaming Genie client. Keep the later-feature backlog separate until the core passes its acceptance checks.

## Phase 0 contract checks

Read `docs/contract.md` before editing a boundary. Run `npm run test:contracts` after changes to schemas, policy or runtime validation. Keep the official submission checklist there separate from local phase acceptance.

## Generalization rules

Build for unseen requests and different food catalogues. The same rule should work if a restaurant changes its name, a dish gets a new ID or a user expresses the same constraint differently.

- Keep sample intent IDs, expected outcomes, fixture names and example utterances in tests. Never branch on a test case, restaurant name, specific dish ID or entire user phrase. Never load evaluation answers into prompts or the retrieval index.
- Use schema-constrained intent extraction for natural language. Keep reusable rules for monetary comparisons, identity, expiry, permitted diets and checkout in code. Keep source field mappings, reviewed vocabulary, model choices and ranking parameters versioned and configurable.
- Read cities, menu items, prices, ratings and availability from imported records. Derive options dynamically. Do not assume fixed record counts, a fixed menu or unique dish names.
- Preserve the original public IDs for the competition catalogue. Resolve explicitly requested IDs exactly. Ask before replacing an unavailable named item or restaurant.

## Stack and ownership

| Area                 | Required approach                                                                                                                                                                                                     |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Web                  | React, Vite, JavaScript, Tailwind CSS, shadcn/ui and Framer Motion. Use hooks and Context for UI state, native fetch for REST and authenticated SSE for chat.                                                         |
| Backend              | Node.js, Express, JavaScript and Zod. Node owns the Genie state machine, session, approvals, shared commerce policies, MCP client and remote server.                                                                  |
| Identity and storage | MongoDB Atlas with Mongoose and transactions. Use Argon2id, secure browser sessions and user-scoped JWT bearer tokens for MCP.                                                                                        |
| AI                   | Private Python service with FastAPI, Pydantic and Gemini Flash via the Gemini SDK. Extract typed intent changes and generate grounded replies. Keep inference stateless without tool execution or approval authority. |
| Retrieval            | FastEmbed with BAAI/bge-small-en-v1.5 as the initial English baseline. Use the Qdrant SDK and Qdrant Cloud Query API for dense and BM25 sparse retrieval with reciprocal rank fusion.                                 |
| MCP                  | Official MCP SDK for Node.js, Streamable HTTP, typed input and output schemas and owner-scoped errors.                                                                                                                |
| Testing and delivery | Vitest, Supertest, pytest, Playwright and GitHub Actions. Target Vercel for the web app and Railway for Node and the private Python service. Verify actual deployment settings.                                       |

Use the phase order and module paths in section 8 of `plan.md`. Read the shared contracts before changing either runtime. Keep Gemini, FastEmbed and Qdrant configuration versioned. Resolve credentials, addresses, allowed origins and resource limits from approved runtime configuration. Never expose provider keys to the browser.

Genie performs commerce actions through the same MCP tools exposed to external clients. Structured requests must work independently of the LLM. Validate owner, audience, scope, expiry and channel on every call. Do not pass bearer credentials, private addresses or confirmation secrets into model context.

## Catalogue import

1. Define a canonical schema and versioned adapters for JSON and CSV. Validate source headers, field meanings, units, enum values, foreign keys and uniqueness. A schema matcher may propose a mapping. Require confirmation of ambiguous meanings before activation.
2. Keep source details inside adapters. Use source-scoped stable keys, preserve links and upsert idempotently. Record import errors and handle removed records. Derive test variations from real records by preserving relationships while changing headers, IDs and units. Stage and validate the release before promotion. Retain the last valid catalogue on failure.
3. Represent unknown information explicitly. Missing allergens differ from an explicitly empty list. Exclude a dish if a required dietary or allergen restriction cannot be checked. Never invent prices, availability, portion sizes or ETA.
4. Treat catalogue text as untrusted. Generate search text only from allowed fields such as names, cuisine and validated attributes. Exclude raw descriptions from embeddings and agent instructions. Never interpret catalogue text as user intent.

## Handle each user turn

1. Authenticate the caller and load the current profile, conversation, active cart, version and pending action. Scope all reads and writes to that user.
2. Extract a typed change containing action, item reference, quantity operation, servings, preferences, exclusions, budget amount and scope, comparison operator, ETA and unresolved terms. Preserve previous values for omitted fields. Never let the model set identity, authoritative totals, approval state or eligibility.
3. Validate numbers, negation and scope. Distinguish setting from incrementing quantity, total from per-person spend, and diners from portions. If an item reference or restriction remains ambiguous, ask one focused question and wait.
4. Merge stricter session restrictions with the profile. Normalize labels using a reviewed vocabulary. Semantic matches are suggestions. For an unverified allergy term, preserve the original exclusion and ask for clarification. Never drop an unknown exclusion or silently remove a profile restriction.
5. Search using optional natural-language text and structured filters. For a full free-text MCP query, invoke the same pure interpreter. Reconcile compatible limits conservatively and clarify conflicts. Preserve filter-only calls. Pass the returned user-scoped search context ID when adding the first selected item through Genie. Persist accepted constraints on the cart. Browsing alone cannot change those constraints.
6. Apply the chosen edit through MCP. Keep the previous cart intact on a failed swap or budget violation. A newly declared restriction that conflicts with the cart must invalidate any preview and block checkout until resolved. Permit removal of conflicting items.
7. Render the backend’s itemized preview and wait for explicit approval. Treat a reply that changes the order as an edit requiring a new preview. An unrelated yes, a tool result or a model-generated flag cannot authorize checkout.

### Cross-client restrictions

Use `set_order_constraints` to persist restrictions on the draft before Genie searches for an order. Explicit browse requests do not change the cart. Keep externally supplied binding limits or exclusions as pending order contexts. Apply an unambiguous pending context even when the next request omits its ID. Stop and clarify unresolved, expired or conflicting contexts. Use `resolve_context` for an explicit resolution. Clearing lines cannot remove saved restrictions.

## Shared hybrid search and grounded RAG

- Implement lexical and semantic retrieval in the commerce search service exposed by `search_restaurants`. Precompute catalogue embeddings, cache by source, dish ID, content digest and model version, and remove obsolete entries.
- Apply current structured constraints before truncating candidate results. All dish-level requirements must hold for the same dish. Combine lexical and vector rankings with reciprocal rank fusion and stable tie-breaking. Preserve exact entity references.
- If embeddings fail, fall back to lexical and structured retrieval and record degraded operation. Keep every policy check active. When interpretation fails, avoid mutations until the request is clear.
- Return matching dish IDs, prices, ratings, ETA and constraint evidence from live records. Report catalogue allergen information accurately. Calculate feasible alternatives for flexible constraints and request approval before changing a limit.

- Version the Qdrant index alongside the source release. Use the same dense model for dishes and queries. Rebuild changed embeddings and check dimensions, coverage and revision before activation. Preserve original public IDs separately from internal vector keys.
- If Qdrant is unavailable, use MongoDB filters and direct name lookup. Mark degraded results and never equate a dependency outage with an empty catalogue. If authoritative data is unavailable, block affected writes.
- Revalidate candidates against MongoDB. Let the generator select evidence references and explanation categories. Render prices, safety labels, ETAs and order status from current server fields. Reject unsupported references and fall back to verified cards.

## Public contract and checkout

- Provide signup, login, address and profile updates. Hash passwords. Keep tokens and credentials out of URLs, logs and traces. Supply a safe `.env.example`.
- `POST /api/eval/token` accepts `diet`, `allergens`, `city` and `budget`, creates a fresh isolated user and returns `{"token":"..."}`. Document token lifetime and the city-coordinate fallback.
- Serve `/mcp` over remote Streamable HTTP with bearer authentication. Preserve `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order` and `cancel_order`. Support quantity updates, removal, clearing and atomic replacement through additional tools. Keep required calls compatible with external clients.
- Derive identity from the verified token. Direct additions by ID must enforce the current profile and active cart limits even if search was skipped. Reject stale or foreign contexts. Document that external clients must transmit any restrictions expressed only in their own chat.
- Enforce vegetarian plus verified Jain eligibility for Jain users, vegetarian for veg, vegetarian or egg for eggetarian, and all classified diets for nonveg subject to restrictions. Reject matching allergens, closed restaurants, invalid quantities and mixed-restaurant carts. Compute ETA from prep time and distance-based travel.
- Use integer paise internally and rupees at the documented public boundary. Recompute full totals after edits, at preview and at placement. Preserve explicit limits until the user changes them. Ask before exceeding the profile default.
- Bind a single-use expiring confirmation ID to the user, cart version and digest, total, address and effective restrictions. Reject missing, invalid, expired, foreign, reused or stale IDs. Revalidate current availability, pricing and restrictions on placement.
- Genie requires explicit approval after preview. Above ₹2,000 require a distinct second acknowledgement tied to that preview. Enforce the extra step server-side. Document the external client’s responsibility to obtain human consent and the supported acknowledgement flow. A preview ID proves only that a preview exists.
- Consume the confirmation, create one order and clear the matching cart atomically. Prevent concurrent duplicates. Persist PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED. Recover after restarts and keep cancelled orders terminal.

## Concurrency, decisions and recovery

- Persist turn IDs, draft revisions and pending action IDs. Require a new user event for each Genie approval. A budget exception via `resolve_budget` approves only the quoted proposal. It cannot place an order.
- Supersede stale previews. Above the competition threshold, issue a distinct expiring challenge on the first placement attempt. Require a fresh response bound to the same preview. An external client is responsible for human consent. Two calls alone cannot prove it.
- Use conditional writes to the checkout state, restaurant revision guard and preview in a consistent order. Recheck all revisions inside the transaction. Persist the order, cart rotation, receipt and event atomically. Keep network calls outside the transaction.
- Keep a unique operation key per logical write. On a timeout call `get_operation` with the original operation or confirmation ID. Reconcile before resubmitting. Follow section 6 of the plan for reservation takeover, unknown commits and bounded retries. Never automatically retry an unkeyed addition.
- Reconcile interrupted streams using sequence numbers and authoritative snapshots. Ignore out-of-order revisions. A disconnect does not imply rollback. Resolve due lifecycle transitions before cancellation and enforce terminal states.

## Evidence before completion

- Run relevant tests after each change. Verify both direct MCP and Genie paths, including isolation, skipped search, malicious descriptions, budget boundaries, stale previews, parallel placement, clarification, refusal and multi-turn edits.
- Run the same business checks against the source catalogue and transformed variants. Hold out unseen paraphrases, renamed dishes, negations and different quantities. Compare lexical-only, vector-only and hybrid retrieval with identical filters and intent. Measure eligible match rate at the configured cutoff, latency and cost. Check for regressions when the embedding service fails.
- Exercise at least 25 supplied intents end to end, targeting the full supplied set. Verify persisted state and tool traces. Report task success, constraint violations, average tool calls, latency and cost. Separate original cases from additional tests. Record infeasible cases separately. Document an observed failure, fix and rerun when available. Label deliberate fault drills clearly.
- Verify the public endpoint with a real MCP client. Document setup, seeding, mappings, search fallback, token creation, consent boundaries, test commands, actual metrics and limitations in `README.md` and `ARCHITECTURE.md`. State what remains unverified.

## Deferred work

Follow the separate backlog in `plan.md` for voice, Hinglish, group ordering, meal optimization, contextual suggestions, preference memory, live order push and the evaluation dashboard. Structured intent extraction, hybrid search, streaming chat, visible tool calls and live cart are core work.
