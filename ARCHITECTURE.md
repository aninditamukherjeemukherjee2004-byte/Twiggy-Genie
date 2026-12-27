# Twiggy Genie architecture

[Live app](https://client-opal-one-38.vercel.app) · [Setup and deployment](README.md#run-locally) · [Live Groq report](docs/evaluation/live-groq-detailed-report.md) · [Verification](README.md#verify-the-build)

**Express owns every commerce decision.** A browser, an MCP client and the chat controller can request the same operations. The server resolves the authenticated account, checks the active catalogue and prices the cart before accepting a write. MongoDB holds the durable state. Python supplies optional inference and speech.

## System boundaries

```mermaid
flowchart LR
  subgraph Public["Client entry points"]
    Web["React app on Vercel"]
    Client["Remote MCP client"]
    Eval["Evaluation runner"]
  end
  subgraph Node["Express service on Render"]
    API["REST and session middleware"]
    Chat["Genie controller"]
    Remote["Authenticated Streamable HTTP"]
    Tools["15 MCP tools"]
    Domain["Commerce and retrieval"]
    Worker["Order worker"]
  end
  Web -->|"Same-origin /api rewrite"| API
  Eval -->|"Bearer token and SSE"| API
  API -->|"Chat turn"| Chat
  Chat -->|"Progress and results"| Web
  Client -->|"POST /mcp"| Remote
  Remote --> Tools
  Chat -->|"In-memory MCP"| Tools
  API --> Domain
  Tools --> Domain
  Domain --> DB[("MongoDB replica set")]
  Worker --> DB
  Chat -->|"Order memory"| DB
  Chat -.->|"Interpret and summarize"| AI["Private FastAPI worker"]
  API -.->|"Voice"| AI
  Domain -.->|"Embed"| AI
  Domain -.->|"Rank candidates"| Q[("Qdrant")]
  AI -.-> Groq["Groq"]
  AI -.-> Sarvam["Sarvam"]
```

Solid lines show the core request paths. Dotted lines show optional services. The return stream to the browser uses the same HTTP request through [the Vercel rewrite](client/vercel.json). MCP clients connect directly to the Node host. The diagram describes the supported topology. The public health probe does not identify which optional providers are responding.

| Component | Responsibility | Start reading |
| --- | --- | --- |
| React and Vite | Profile, chat, speech review, approval cards, cart and receipt updates | [State](client/src/state.jsx), [turn handling](client/src/features/chat/turn.js), [chat UI](client/src/components/ChatPanel.jsx) |
| Express | Authentication, validation, streaming and route orchestration | [App](server/src/app.js), [routes](server/src/routes), [controller](server/src/chat/controller.js) |
| MCP | Request-scoped registry shared by remote clients and Genie | [Transport](server/src/mcp/transport.js), [registry](server/src/mcp/tools.js), [schemas](server/src/mcp/schemas) |
| Commerce | Eligibility, pricing, preview, checkout and status | [Commerce services](server/src/services/commerce), [contracts](contracts/commerce.schema.json) |
| Retrieval | Eligible candidate pool, ranking, restricted evidence and fallback | [Retrieval](server/src/services/search/retrieve.js), [evidence](server/src/services/search/evidence.js) |
| Python | Interpretation, generation, embedding, transcription and speech | [FastAPI](ai/app/main.py), [voice](ai/app/voice.py), [evaluation](ai/evals/run.py) |
| Persistence | Document validation, indexes and transaction boundaries | [Models](server/src/models), [database](server/src/db) |

## From a chat turn to a cart

1. React sends `POST /api/chat/stream` with a turn ID, expected turn version and either a message or a structured decision. [The route](server/src/routes/chat.js) scopes conversations to the authenticated owner and handles duplicate IDs and version conflicts.
2. [The controller](server/src/chat/controller.js) handles known memory requests and explicit commands, resolves follow-ups against conversation and cart state, and can request a structured interpretation from Python. A provider failure can fall back to local parsing. Ambiguous selections may require another turn.
3. The controller creates an in-memory MCP client bound to the current user. The external MCP endpoint uses the same registry over Streamable HTTP. Neither path needs an owner ID supplied by the model.
4. Search returns eligible catalogue rows. A write uses a resolved dish ID, quantity and operation ID. Cart validation runs inside a transaction. A replacement must satisfy the original restrictions and the new dish’s eligibility. A request for a milder dish requires a known, lower spice level.
5. The browser consumes SSE progress, tool summaries, snapshots, decisions and replies. After an interrupted stream it can read `GET /api/conversations/:id/turns/:turnId`. A saved turn is evidence for recovery. Check persisted orders before attempting another write if the outcome is unclear.

### Worked example · “Order the last dosa I ordered again”

[Memory](server/src/chat/memory.js) queries the signed-in user’s latest 50 non-cancelled orders, newest first. The lookup skips newer meals without dosa. It matches normalized dish names and optionally narrows by restaurant. A unique match keeps the original dish ID, venue and quantity. The active menu must still match the recorded dish. Multiple matching lines require clarification. Missing history leaves the cart unchanged.

The normal `add_to_cart` path rechecks the current price, availability, restrictions, quantity and restaurant. It can reject a historical choice. A successful reorder adds to the draft and still needs fresh approval. A usual is ranked by repeated dish and restaurant occurrences across orders. Buying several portions once does not establish a preference. The stored cart answers cart questions directly.

### External interfaces

| Surface | Operations |
| --- | --- |
| Identity | `POST /api/auth/signup`, `/api/auth/login`, `/api/auth/logout`, `/api/eval/token` and `GET/PUT /api/profile` |
| Catalogue | `GET /api/restaurants`, `/api/dishes` and `/api/restaurants/:id/menu` |
| Cart | `GET/DELETE /api/cart`, `POST /api/cart/items`, `PATCH/DELETE /api/cart/items/:dishId` and `POST /api/cart/replace` |
| Orders | `POST /api/orders/preview`, `POST/GET /api/orders`, `GET /api/orders/:orderId` and `POST /api/orders/:orderId/cancel` |
| Audio | Authenticated `POST /api/voice/transcribe` and `POST /api/voice/speak` proxy to the private worker |
| Operations | `GET /live` for process health, `GET /health` for database and active catalogue readiness |

The [tool schemas](server/src/mcp/schemas/outputs.js) expose the following groups. Each tool uses the current identity and returns structured content or a typed error with recovery information.

| Group | Tool names |
| --- | --- |
| Discovery | `search_restaurants`, `get_menu` |
| Cart | `add_to_cart`, `view_cart`, `update_cart_item`, `remove_from_cart`, `replace_cart_item`, `clear_cart` |
| Restrictions | `set_order_constraints`, `resolve_context` |
| Orders | `preview_order`, `place_order`, `track_order`, `cancel_order` |
| Reconciliation | `get_operation` |

## Persistence and ownership

This is a logical ER diagram of MongoDB documents. Lines represent application relationships. MongoDB does not enforce foreign keys. Item snapshots and lifecycle entries are embedded so historical orders retain the values used at purchase.

```mermaid
erDiagram
  USER ||--o{ SESSION : authenticates
  USER ||--o| CART : owns
  USER ||--o{ CONVERSATION : starts
  USER ||--o{ SEARCH_CONTEXT : receives
  USER ||--o{ CONFIRMATION : reviews
  USER ||--o{ ORDER : places
  USER ||--o{ OPERATION_RECEIPT : records
  CONFIRMATION ||--o| ORDER : authorizes
  RELEASE ||--o{ RESTAURANT : contains
  RESTAURANT ||--o{ DISH : lists
  USER {
    ObjectId _id PK
    int profileVersion
    int budgetPaise
    string diet
  }
  CART {
    ObjectId userId UK
    string draftId
    string restaurantId
    int version
    int activePreviewGeneration
    array items
  }
  CONVERSATION {
    string conversationId
    ObjectId userId
    int turnVersion
    array turns
  }
  SEARCH_CONTEXT {
    ObjectId userId
    string draftId
    string status
  }
  CONFIRMATION {
    string confirmationId UK
    string draftId
    int cartVersion
    int profileVersion
    string catalogueRevision
    string channel
    date expiresAt
  }
  ORDER {
    string orderId UK
    string confirmationId UK
    ObjectId userId
    string status
    int statusVersion
    date nextTransitionAt
    array deadlines
    array history
  }
  OPERATION_RECEIPT {
    ObjectId userId
    string operationType
    string operationId
    string fingerprint
    date expiresAt
  }
  RELEASE {
    string revision
  }
  RESTAURANT {
    string revision
    string id
    boolean is_open
  }
  DISH {
    string revision
    string id
    string restaurant_id
    int price_paise
    number prep_minutes
  }
```

| Invariant | Enforcement |
| --- | --- |
| One current cart per account | [Unique user index and optimistic version](server/src/models/cart.js). Items belong to one restaurant. Checkout rotates the draft. |
| Context belongs to a draft | [Search contexts](server/src/models/searchContext.js) bind restrictions and status to user and draft. |
| Conversation isolation | [Compound user and conversation index](server/src/models/conversation.js) and expected turn version. |
| Retry safety | [Operation receipts](server/src/models/receipt.js) use a unique user, operation type and operation ID tuple. The fingerprint detects conflicting reuse. Receipts expire, so reconciliation has a bounded window. |
| One order per confirmation | [Unique confirmation ID](server/src/models/order.js) plus transactional consumption. Owner and creation-time index supports history. Status and next-transition index supports worker scans. |
| Stable dish identity | Resolve public IDs within a catalogue revision. Orders retain item names, prices, quantities, address and revision as snapshots. |

## Catalogue, search and pricing

[Import](server/scripts/import.js) verifies the [source manifest](config/sources/twiggy.yaml), archive checksum, extraction limits, field mappings and expected counts. The importer converts rupees to integer paise. [Publication](server/src/services/catalogue/publish.js) stages immutable release data transactionally and switches the active head in a separate generation-checked transaction. Concurrent activation requires review. A failed switch leaves the previous head usable.

- **Availability.** Search starts with the user’s city and `is_open=true`. The flag is authoritative. `open_hours` is display metadata. A direct request for a closed venue gets an explanation. Cart evaluation, preview and placement enforce availability again.
- **Diet and allergens.** The effective diet is the stricter of the saved and requested choices. Jain requires vegetarian classification plus the Jain flag. Exclusions accumulate. [Rules](server/src/services/commerce/rules.js) use structured labels and aliases. Unknown coverage can exclude candidates. A recorded label cannot guarantee ingredient safety.
- **Retrieval.** MongoDB supplies eligible IDs. Lexical search and optional Qdrant ranking operate against that pool. Descriptions are untrusted and excluded from evidence and retrieval text. The controller validates generated summaries against evidence IDs and can use a catalogue-based reply.
- **Alternatives.** [Fallback ranking](server/src/services/search/retrieve.js) preserves the venue, quantity, cart context and ETA. A same-cuisine alternative can relax price. Broadening cuisine keeps price limits. Check the returned relaxation labels. Case 34 in the [live report](docs/evaluation/live-groq-detailed-report.md) illustrates why checking only completed orders misses bad suggestions.
- **Pricing.** The server multiplies current unit prices by quantities, sums in paise and exposes INR amounts at the boundary. The [competition policy](config/competition.yaml) uses dish-only pricing. The full draft is checked against the profile budget and applicable unit, person and order limits.

## Checkout and concurrent requests

```mermaid
sequenceDiagram
  participant U as Customer
  participant G as Genie
  participant C as Commerce
  participant D as MongoDB
  U->>G: Review my order
  G->>C: preview_order
  C->>D: Read owner, draft and active catalogue
  C->>D: Save expiring confirmation and snapshot
  C-->>U: Items, total, destination and ETA
  U->>G: Approve current card
  G->>C: place_order with confirmation
  alt Total exceeds INR 2000
    C-->>U: Separate high-value challenge
    U->>G: Approve again
    G->>C: Resubmit with challenge response
  end
  C->>D: Recheck current state inside transaction
  alt Stale, expired, consumed or ineligible
    C-->>U: Reject and explain recovery
  else Valid approval
    C->>D: Consume confirmation, insert order and rotate draft
    D-->>C: Commit
    C-->>U: Order ID and delivery schedule
  end
```

[Preview](server/src/services/commerce/preview.js) records the owner, channel, draft, generation, profile version, cart version, restrictions, catalogue revision, digest, prices and timing. The [example policy](config/operations.example.json) gives a preview five minutes. A newer preview invalidates the earlier generation.

The UI maps a typed approval to a structured decision only for a valid current card. Voice drafts cannot approve. [Decision handling](server/src/chat/decisions.js) checks the pending action. [Checkout](server/src/services/commerce/checkout.js) verifies the owner, channel and expiry and re-evaluates the cart. Exactly ₹2,000 follows the normal flow. A total above ₹2,000 requires a separate challenge. Two competing placement requests cannot create two orders from one confirmation.

## Delivery timing and recovery

[Travel calculation](server/src/services/commerce/rules.js) uses Haversine distance between the restaurant and delivery coordinates with a 6,371 km Earth radius. The [example policy](config/operations.example.json) uses a route factor of 1 and speed of 25 km/h. For testing, the user's delivery location is assumed to be the median latitude and longitude of the restaurants in their city.

```text
prep       = max(prep_minutes of each dish in the cart)
travel     = ceil(distance_km × route_factor × 60 / speed_kmh)
shown ETA  = ceil(prep + travel) minutes
acceptance = placement + 5 seconds
dispatch   = acceptance + exact prep duration
delivery   = dispatch + travel duration
```

Preparation is concurrent. The five-second acceptance delay is separate from the displayed food and travel estimate. Dispatch preserves fractional prep minutes. A 16-minute dish with 12 minutes of travel is due 28 minutes and 5 seconds after placement.

```mermaid
stateDiagram-v2
  [*] --> PLACED
  PLACED --> ACCEPTED : after 5 seconds
  ACCEPTED --> PREPARING : immediately
  PREPARING --> OUT_FOR_DELIVERY : full prep elapsed
  OUT_FOR_DELIVERY --> DELIVERED : travel elapsed
  PLACED --> CANCELLED
  ACCEPTED --> CANCELLED
  PREPARING --> CANCELLED
  DELIVERED --> [*]
  CANCELLED --> [*]
```

The [worker](server/src/services/workers/orders.js) sweeps due orders every two seconds by default. [Lifecycle reads](server/src/services/commerce/lifecycle.js) also advance overdue transitions in order using conditional status-version updates. A restart can delay visible progress, but the original deadlines survive. Acceptance and preparation share a timestamp. A poll may show Preparing immediately with Accepted already complete. Cancellation closes at dispatch.

## Operational boundaries and trade-offs

| Decision | Benefit | Consequence and mitigation |
| --- | --- | --- |
| Server-side sessions and separate evaluation identities | Browser sessions are revocable. Evaluation users are isolated. | [Sessions](server/src/services/auth/session.js) use a hashed opaque token, HttpOnly cookie, SameSite Lax and Secure on HTTPS. Keep the browser proxy and exact allowed origin aligned. Passwords use Argon2id. |
| Transactional MongoDB | Prevents partial checkout and supports conflict detection. | A standalone MongoDB process cannot provide the required transaction semantics. Configure a replica set and check indexes on startup. |
| SSE for chat and polling for status | Chat can show tool progress while the order panel reconnects independently. | Polls add reads and visible delay. The client retries transient polling failures and stops when no active orders remain. |
| Optional inference and vector search | Local commands and lexical search remain usable during outages. | Fallback can miss paraphrases. Monitor interpreter source and provider failures separately from database readiness. |
| Stored order history for memory | Reorders can be explained using a specific past item. | The 50-order window can miss older choices. A changed menu may prevent an exact reorder. |

For setup, rollback, service probes and test commands, see the [deployment guide](README.md#deploy) and [verification guide](README.md#verify-the-build). The [MongoDB integration suite](server/tests/integration/database.test.js) exercises the real persistence and HTTP boundaries. The [Groq report](docs/evaluation/live-groq-detailed-report.md) measures a different question, whether a user’s supplied task succeeded.
