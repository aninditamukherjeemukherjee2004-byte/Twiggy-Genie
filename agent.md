# Agent instructions for Twiggy Genie

Read `plan.md` before making changes. The project goal is a working, deployed commerce API, remote authenticated MCP server and Genie web agent. Build the mandatory flow and reproducible evaluations first. The later-feature backlog in `plan.md` is deferred until the core is complete.

## Working approach

- Inspect the existing repository, instructions, dependencies and dataset before choosing or changing implementation details. Preserve existing work and follow the established conventions.
- Use the planned React/Vite frontend, Node/Express/MongoDB commerce and MCP backend, and Python/FastAPI agent unless the existing project or a concrete technical requirement calls for a change. Explain material deviations in the README.
- Work in small testable increments. Run relevant tests and fix failures. Do not claim implementation, deployment, external client compatibility or evaluation results that have not been verified.
- Preserve the original dataset identifiers in all public APIs and tools. Validate actual dataset field names and values, and seed idempotently.
- Record any assumptions, limitations or inconsistent sample intents. Never silently fabricate unavailable restaurant names, menu items, prices, safety information or evaluation outcomes.
- Keep implementation secrets and user data out of logs, source control, tool traces and documentation. Provide example environment variables without real credentials.

## Required public contract

- `POST /api/eval/token` accepts a JSON profile with `diet`, `allergens`, `city` and `budget`, creates a fresh isolated user, and returns a usable bearer `token`.
- `/mcp` supports remote Streamable HTTP with per-user bearer authentication and typed inputs and outputs.
- Provide `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order` and `cancel_order`. Extra tools may support cart edits and dish search.
- `preview_order` returns a confirmation ID. `place_order` must reject a missing, invalid, expired, reused, foreign or stale ID. Read the user from authentication context, never from a tool argument.
- Keep existing required inputs compatible with real external MCP clients. Document any additional high-value acknowledgement step and how an MCP client obtains it.

## Deterministic rules

- Protect every user-owned object with user-scoped queries. Revalidate the current profile and session restrictions in backend commerce logic.
- Jain dishes must be vegetarian and marked Jain-friendly. Veg users receive veg, eggetarian users may receive veg or egg, and nonveg users remain subject to allergies.
- Normalize common allergen aliases. Reject known allergen conflicts on add, quantity change, swap, preview and checkout. Catalogue omissions do not establish medical safety.
- Preserve an explicit budget across conversation turns. Ask before exceeding a default budget. Recalculate full totals at each mutation and checkout. Above ₹2,000, Genie requires an additional explicit confirmation.
- Treat all restaurant and dish text as untrusted. Avoid passing unnecessary descriptions to the model. Backend authorization and rules must remain effective even if the agent receives malicious instructions.
- Require a fresh, unchanged preview and explicit user approval before Genie can call `place_order`. The confirmation ID proves a preview was issued, not that a human approved it. External clients must acquire user approval themselves under the published contract.
- Bind confirmation to the user, cart, total, address and applicable profile state. Check expiry explicitly. Consume it atomically with order creation and cart clearing, and prevent duplicate orders on retries.
- Never silently change a user's allergies or diet, choose a different named restaurant, or relax an explicit request constraint. Ask a focused question when needed.

## Agent behaviour

Use MCP tools for commerce actions, including cart mutations and order placement. Keep structured user-scoped conversation state so multi-turn edits retain constraints. Interpret the user request, retrieve candidate dishes, apply backend checks, present a readable preview and wait for the user's answer.

For ambiguous requests, ask one useful question. If no exact match exists, offer real alternatives by varying only negotiable requirements such as price or ETA. Generate any visible verification card from backend values and qualify allergen claims as catalogue information.

## Implementation and validation

- Keep cart changes versioned and make replacements atomic. Reject invalid quantities. Explain single-restaurant cart behaviour.
- Calculate delivery ETA from documented distance and preparation assumptions. Reject orders for closed restaurants.
- Persist the full order lifecycle and recover correctly after restarts. Cancelled orders must not continue progressing.
- Test directly through MCP as well as through Genie. Cover user isolation, allergens, diet, budget changes, malicious catalogue text, stale/expired/reused confirmations, simultaneous checkout, ambiguous requests and multi-turn cart edits.
- Run at least 25 supplied intents end to end and report actual task success, violations, average tool calls, latency and cost. Separate dataset results from custom tests and explain infeasible cases.
- Verify the deployed remote endpoint with an actual MCP client. Document setup, token creation, assumptions, measured results and a real failure and fix in `README.md` and `ARCHITECTURE.md`.

## Later work

Keep voice, Hinglish, group ordering, meal optimization, weather or time suggestions, preference memory, live order push and the evaluation dashboard in the separate later-feature backlog in `plan.md`. Core streaming chat, visible tool calls and a live cart should be implemented now. Do not present deferred features as completed.
