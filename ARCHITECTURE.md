# Twiggy Genie architecture

## Request paths

```mermaid
flowchart LR
  Web[React app] -->|Cookie and REST| API[Express]
  Web -->|Chat POST and SSE| Genie[Genie controller]
  Genie -->|In-memory MCP| Tools[Typed tools]
  Inspector -->|Bearer and Streamable HTTP| Tools
  API --> Commerce[Commerce services]
  Tools --> Commerce
  Commerce --> DB[(MongoDB replica set)]
  Worker[Simulator] --> DB
  Genie -.-> AI[Optional Python worker]
  Tools -.-> Retrieval[Optional Qdrant and embeddings]
  API -.-> AI
```

Express hosts the chat controller and the remote MCP transport. Both transports register the same 15 tools with authenticated user context. A tool takes no caller-selected owner ID. The browser receives tool summaries and complete reply events on the turn stream. Saved events permit recovery after interrupted reads. The order panel polls active orders and stops when none are active.

## State and checkout

| Records | Responsibility |
| --- | --- |
| User, Session | Argon2id password hash, versioned preferences and destination, revocable browser sessions. Evaluation tokens identify isolated users. |
| Catalogue release, active head, restaurants and dishes | Immutable import revisions. Public IDs are resolved within the active revision. |
| Cart, SearchContext | Owner's draft, version, quantities, single restaurant and accumulated restrictions. Search context binds choices to a user and draft. |
| Conversation | Owner, turn sequence, saved SSE events and pending action. Milder choices are tied to the original item and cart version. |
| Confirmation, OperationReceipt | Expiring preview bound to owner, channel, profile, draft, prices and catalogue. Operation IDs support retry recovery. |
| Order | Item and price snapshot, status version, transition deadlines and history. |

The model proposes intents. Node resolves IDs, verifies eligibility and executes writes. For a milder replacement, Genie compares numeric spice levels on an eligible menu. A single match can be applied. Multiple choices trigger one question. The write rechecks both levels and the cart constraints in a transaction. Unknown levels cannot prove a reduction.

A browser confirmation button or a typed yes on the latest valid card sends the same structured acceptance with a fresh event ID, pending action ID and expected turn version. Voice transcripts and unbound approvals do not count. The server verifies the pending action before invoking checkout. REST and remote MCP callers must supply the confirmation ID from their own preview on the same channel. Above ₹2,000 the first approval creates a separate challenge. The order transaction rechecks current state, consumes the preview once, creates the order and rotates the cart. A worker and on-read reconciliation advance PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED. Cancellation ends at dispatch.

## Trade-offs

Transactions require a replica set. Status polling simplifies reconnection but adds reads and visible delay. The offline mode uses structured filters and lexical search, so paraphrases may miss dishes. Optional model output is checked against evidence IDs. Free-form summaries still need scrutiny for factual accuracy. Restaurant descriptions are excluded from evidence and retrieval text. See [local checks and measured limitations](README.md#measured-offline-evaluation).

## Catalogue eligibility and timing

The bearer middleware reloads the current user. Server-side queries restrict restaurants to the profile city and is_open=true. The active catalogue revision is pinned for each read. The dataset flag determines availability. open_hours is informational because the fixture contains no snapshot timestamp. Restaurant descriptions are excluded. Treat returned names as untrusted display data.

The shared eligibility predicate intersects the saved and requested diets. Jain requires veg and jain_friendly=true. Vegetarian allows veg, eggetarian allows veg or egg, and nonveg allows all three known classifications. Saved and request allergen exclusions are cumulative. Matching checks structured labels and explicit name terms, including peanut/groundnut, dairy/paneer, soy/soya and shellfish/prawn. Broad categories such as nuts exclude both peanuts and tree nuts. Conservative category matching can exclude extra dishes. Unknown ingredients, incomplete metadata and cross-contact remain possible.

ETA in minutes equals prep_minutes plus straight-line travel time. Haversine distance uses a 6,371 km Earth radius between restaurant and profile coordinates. The example policy uses a route factor of 1 and 25 km/h and rounds up to whole minutes. Estimates omit traffic, road detours and courier delays. The shared helper assumes concurrent preparation for multiple items and takes the longest preparation time. Search estimates each dish independently.

Search applies a per-unit budget ceiling. Cart and checkout operations independently reload and validate all items, availability, applicable restrictions and the full total.

## Catalogue publication

A trusted operator supplies a local approved ZIP and versioned source manifest. The importer checks integrity and bounds before decoding the selected tables. Unknown policy metadata remains explicit. The catalogue transaction commits the restaurant rows, related dish rows and release record together. A second transaction switches the active pointer with a generation check. Immutable rows make in-flight reads safe on the previous revision. A failed activation retains the previous pointer. Missing active data produces 503. The API continues to expose legacy rupee amounts at its boundary.
