# Twiggy Genie

**[Open the live app](https://client-opal-one-38.vercel.app) · [API readiness](https://twiggy-genie-vdsi.onrender.com/health) · [Live Groq report](docs/evaluation/live-groq-detailed-report.md) · [Architecture and diagrams](ARCHITECTURE.md)**

Twiggy Genie is a food-ordering simulator. Ask for a meal in English or Hinglish, compare dishes that fit your profile, edit the cart by conversation and approve a priced order. The same commerce operations are available to an authenticated MCP client. No payment is collected and no courier is dispatched.

**At a glance** · 6 cities · 120 restaurants · 3,000 dishes · 15 MCP tools

| Full live Groq run | Reviewed results after targeted retests | Automated checks |
| --- | --- | --- |
| [31/40 tasks](docs/evaluation/groq-final/latest.md) · 1 violation | [35/40 tasks (87.5%)](docs/evaluation/live-groq-detailed-report.md) · 4 additional passes | [45 Vitest and 15 pytest tests passed](#verify-the-build) |

| Where to start | What to check |
| --- | --- |
| [Try the demo](#try-the-demo) | Tool activity, live cart, approval and order tracking |
| [Live Groq results](#live-groq-results) | All 40 supplied cases, failure analysis and separate retries |
| [Run locally](#run-locally) | Reproducible setup with the supplied v1 catalogue |
| [Verify the build](#verify-the-build) | Tests, sample API requests and MCP Inspector |
| [Deploy](#deploy) | Vercel routing, Render startup, MongoDB, health checks and recovery |

## Try the demo

Open [Twiggy Genie](https://client-opal-one-38.vercel.app) in a private window. Sign up with a test account, choose Bengaluru, vegetarian, no exclusions and a ₹1,800 budget. Use a sample delivery address. The simulator persists test accounts and orders.

| Send or do | Expected behavior |
| --- | --- |
| `menu R001` | Inspect the open restaurant’s menu, dish IDs, prices and prep and travel times. Expand the step indicator to see tool activity. |
| `add D0001` then `make it two` | The cart contains one line with quantity two. Compare its total with the dish price. |
| `swap the dosa for something less spicy` | Genie checks spice levels. If asked, choose one of the offered dish IDs. Verify the quantity is preserved. |
| `preview` | Review the cart, destination and ETA. No order exists until you approve. If prompted for an address, save it and request another preview. |
| Tap **Confirm** | Follow the order in chat or Orders. Acceptance takes five seconds. The full listed prep time and distance-based travel follow. Cancel before dispatch to test cancellation. |
| `What’s in my cart?` | Successful checkout starts an empty cart. |
| `Order the last dosa I ordered again` | On an account with a non-cancelled dosa order, Genie looks up the latest matching dish and adds it to the cart after validation. Checkout still requires approval. |

**Closed restaurant.** Send `Is Spice Junction 13 open?` in Bengaluru. The v1 flag is false. Genie should explain that the restaurant cannot take orders and leave the cart unchanged.

**Extra checks.** Start with an empty cart and a ₹3,000 budget. Send `add D0001 x6`, then `preview`. At the v1 price of ₹343 each, ₹2,058 triggers a second approval. Declining leaves the order unplaced. Try changing the cart after preview to check that the old approval cannot place a changed order.

**Voice.** Tap the microphone, speak, stop and review the transcript before sending. A voice transcript cannot approve checkout. Use **Play reply** or turn off autoplay. When speech services are unavailable, use text. Playback can fall back to a browser voice.

## Live Groq results

**[Read the detailed live Groq report](docs/evaluation/live-groq-detailed-report.md)** · [Full run JSON](docs/evaluation/groq-final/latest.json) · [Failure analysis](docs/evaluation/groq-failed-only/report.md) · [Latest individual retry](docs/evaluation/groq-failed-only/case36-retry/latest.md)

**Reviewed live Groq results improved from 31/40 (77.5%) to 35/40 (87.5%) after targeted retests.** On 26 December 2026, the full live run covered all 40 supplied cases. The second round revisited the nine failures. Cases 1, 10 and 17 passed together, and case 36 passed on a separate retry. The combined score carries forward the 31 original passes. The [reviewed retest](docs/evaluation/groq-failed-only/report.md) counts case 10 as a pass for soy-free alternatives, bringing the automated tally of 2/9 to 3/9.

| Run and scope | Success | Constraint violations | Mean tool calls | p50 / p95 latency (ms) | Groq interpretation | Provider cost |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| [Full live suite](docs/evaluation/groq-final/latest.md) | 31/40 (77.5%) | 1 | 1.98 | 1,797.31 / 2,783.55 | 39/40 | Unavailable |
| [Three-case check](docs/evaluation/groq-retest/latest.md) | 2/3 | 0 | 3.67 | 2,857.36 / 2,956.82 | 2/3 | Unavailable |
| [Nine-case retest, reviewed](docs/evaluation/groq-failed-only/latest.md) | 3/9 (33.3%) | 1 | 2.11 | 1,224.81 / 3,070.37 | 8/9 | Unavailable |
| [Case 36 retry](docs/evaluation/groq-failed-only/case36-retry/latest.json) | 1/1 | 0 | 4.00 | 1,459.34 / 1,459.34 | 1/1 | Unavailable |

**What failed.** Case 1 exceeded a ₹300 cap in the full run and passed the retest. Case 34 exceeded a strict dessert budget in the retest even though no order was placed. The scorer checks offered items too. Cases 5, 15, 20 and 29 have catalogue or scoring conflicts detailed in the report. These cases remain in the denominator.

**Method.** The [runner](ai/evals/run.py) creates isolated identities, sends chat turns, reads streamed tool summaries and checks persisted carts and orders. It can resolve a clarification, select an offered dish and approve a matching preview. The [oracle](ai/evals/oracle.py) distinguishes search, clarification, refusal and order outcomes. In the full live run 39 missing profile budgets received ₹1,000. Explicit request limits still apply. Latency and tool calls use the final attempt and exclude pacing and retry delays. Provider billing was unavailable.

## Run locally

Use Node.js 24 with npm and MongoDB with replica-set support. Python 3.13 and uv are needed for the AI worker, evaluator and Python tests. Run the PowerShell commands from the repository root. For live Groq evaluation, configure the private worker in step 4.

### 1. Install and configure

```powershell
npm ci
uv sync --directory ai --locked
foreach ($dir in 'client','server','ai') {
  if (!(Test-Path "$dir/.env")) { Copy-Item "$dir/.env.example" "$dir/.env" }
}
node -e "const fs=require('fs'),p='server/.env';fs.writeFileSync(p,fs.readFileSync(p,'utf8').replace(/^JWT_SECRET=$/m,'JWT_SECRET='+require('crypto').randomBytes(48).toString('hex')))"
(Resolve-Path config/operations.example.json).Path
```

In `server/.env` keep the generated `JWT_SECRET` and fill the remaining values below. Replace the example policy path with the absolute path printed above. Keep credentials in local environment files or deployment secrets.

```dotenv
PORT=3000
CLIENT_ORIGIN=http://localhost:5173
MONGODB_URI=mongodb://127.0.0.1:27017/?replicaSet=rs0
MONGODB_DB=twiggy_local_demo
OPERATIONS_FILE=D:/Twiggy-genie/config/operations.example.json
```

Set `VITE_PORT=5173` and `VITE_API_URL=http://localhost:3000` in `client/.env`. Use `localhost` consistently in the browser. The server expects an exact origin without a trailing slash. Use a dedicated database because walkthroughs and evaluations create records.

### 2. Start MongoDB and load the catalogue

For a local database, run `npm run db:local -w server` in its own terminal with port 27017 free. The helper starts `rs0`. Set `MONGOD_PATH` to the mongod executable if needed. Alternatively configure an existing transaction-capable replica set or Atlas in `MONGODB_URI`. The separate `MONGODB_DB` setting selects the database.

Download the supplied archive in a second terminal. The importer reads the ZIP directly. The tests and evaluation runner also use the extracted JSON.

```powershell
New-Item -ItemType Directory -Force server/data/raw | Out-Null
curl.exe -fLsS "https://d2ufls9ug2ki79.cloudfront.net/uploaded/1797832421911-twiggy_genie_v1.zip" -o server/data/raw/twiggy.zip
if ((Get-FileHash server/data/raw/twiggy.zip).Hash -ne 'C05D33D4D9099778D618B759B38C6C995690047E83B50CB12BA56AD35CE5C68F') { throw 'Unexpected archive' }
uv run --directory ai python -m zipfile -e ../server/data/raw/twiggy.zip ../server/data/raw
npm run seed -w server -- ../config/sources/twiggy.yaml data/raw/twiggy.zip --activate
```

The [v1 manifest](config/sources/twiggy.yaml) pins the checksum, units, mappings and counts. Expect 120 restaurants across six cities, 3,000 dishes and 40 supplied intents. Nine restaurants are closed. The catalogue uses `is_open` regardless of local time. An empty allergen list cannot guarantee absence of allergens or cross-contact.

### 3. Start the app

Run `npm start -w server` and `npm run client` in separate terminals. Open [local health](http://localhost:3000/health) and confirm `status` is `ok` and `database` is `connected`. Then open [the local app](http://localhost:5173) and follow the demo above.

### 4. Enable optional services

| Capability | Configuration |
| --- | --- |
| Live Groq and Hinglish | Set `GROQ_API_KEY` in `ai/.env`, retain the model and embedding settings from [the template](ai/.env.example), and run `npm run ai`. Set `AI_SERVICE_URL=http://127.0.0.1:8000` in `server/.env` and restart Node. |
| Voice | Add `SARVAM_API_KEY` to `ai/.env` and restart the worker. Use HTTPS or localhost for microphone access. |
| Vector retrieval | Configure `QDRANT_URL`, `QDRANT_COLLECTION_NAME` and any required `QDRANT_API_KEY` on Node. With the embedding worker running, run `npm run sync:qdrant` after catalogue activation. |

Without the optional services, explicit English commands and lexical search still work. Live evaluation needs successful Groq interpretation. A healthy database alone does not verify provider credentials or quota.

## Verify the build

Local checks on **27 December 2026** against application revision `e321bc4` passed **45 Vitest tests across 8 files** and **15 Python tests**. JavaScript checks, ESLint and the Vite production build also passed. These are engineering tests, separate from the 40 supplied evaluation scenarios.

| Evidence | Coverage |
| --- | --- |
| [Contract tests](tests/contracts.test.js) and [schemas](contracts) | Request and response shape, shared policy and invalid inputs |
| [Server unit tests](server/tests/unit) | Eligibility, discovery, memory, five-second acceptance and exact prep duration |
| [MongoDB integration suite](server/tests/integration/database.test.js) | Catalogue publication, identity isolation, cart writes, competing checkouts, rejection of stale approvals, cancellation, MCP and SSE |
| [Client tests](client/tests/turn.test.js) | Typed approval binding, interrupted turns and active-order polling |
| [Python tests](ai/tests) | AI contracts, voice and evaluation logic |

After installing dependencies and downloading **and extracting** the archive, run the following. The integration test starts a disposable replica set on a dynamic loopback port. It requires a local `mongod` executable even if the demo uses Atlas.

```powershell
# Only if mongod is missing from PATH, uncomment and adjust the path.
# $env:MONGOD_PATH = 'C:/Program Files/MongoDB/Server/8.0/bin/mongod.exe'
npm run check
npm run lint
node node_modules/vitest/vitest.mjs run server/tests client/tests tests/contracts.test.js --maxWorkers=2
uv run --directory ai --frozen python -m pytest -q
npm run build -w client
```

The integration suite advances stored deadlines to test the whole lifecycle without waiting for delivery. The older `local-walkthrough.js` script assumes a three-minute window and an independently visible accepted stage. Use the tests above for real-time scheduling.

### API and MCP smoke test

Use a local simulator. Each token request creates a separate evaluation identity. Keep the bearer token private and reuse it for every request in a scenario.

```powershell
$api = 'http://localhost:3000/api'
$body = '{"diet":"veg","allergens":[],"city":"Bengaluru","budget":1800}'
$session = Invoke-RestMethod -Method Post -Uri "$api/eval/token" -ContentType 'application/json' -Body $body
$headers = @{ Authorization = "Bearer $($session.token)" }
Invoke-RestMethod -Headers $headers -Uri "$api/profile"
Invoke-RestMethod -Headers $headers -Uri "$api/dishes?q=dosa&maxPrice=350&maxEta=45"
Invoke-RestMethod -Headers $headers -Uri "$api/restaurants/R001/menu"
Invoke-RestMethod -Headers $headers -Uri "$api/cart"
```

Connect an MCP client over **Streamable HTTP** to `http://127.0.0.1:3000/mcp` or `https://twiggy-genie-vdsi.onrender.com/mcp`. Mint the token on the same deployment. Send `Authorization: Bearer <token>` on each request. The [tool registry](server/src/mcp/tools.js) exposes 15 tools. To run the local [Inspector demo](server/scripts/inspect-demo.js) on a trusted machine, use the following commands. The CLI receives short-lived credentials as process arguments.

```powershell
$inspector = Join-Path $env:TEMP 'twiggy-inspector'
npm install --prefix $inspector @modelcontextprotocol/inspector@2.13.0
$env:INSPECTOR_CLI = Join-Path $inspector 'node_modules/@modelcontextprotocol/inspector/clients/launcher/build/index.js'
node server/scripts/inspect-demo.js
```

The second identity should see an empty cart. Its attempt to use the first identity’s confirmation should return `CONFIRMATION_NOT_FOUND`. The owner can place and track the order.

### Reproduce the evaluation

The [PowerShell evaluation script](scripts/run-evaluation.ps1) wraps the commands below. Use `./scripts/run-evaluation.ps1 -Mode Full`, `-Mode Retest` or `-Mode Case36` with the services running.

Start the seeded API and private Groq worker, then check both health endpoints. Live runs use provider quota and can incur charges. Save each run in a separate directory to preserve the original evidence.

```powershell
# Full live run
uv run --directory ai python -m evals.run --base-url http://127.0.0.1:3000 --live --limit 40 --interval 6.5 --out-dir ../evals/results/local/live

# Targeted retest of the nine original failures
uv run --directory ai python -m evals.run --base-url http://127.0.0.1:3000 --live --ids 1 5 10 15 17 20 29 34 36 --interval 6.5 --out-dir ../evals/results/local/retest

# Separate retry of case 36
uv run --directory ai python -m evals.run --base-url http://127.0.0.1:3000 --live --ids 36 --interval 6.5 --out-dir ../evals/results/local/retry-36
```

Inspect `latest.json` for the per-case evidence and `latest.md` for the summary. Preserve the full run before trying individual failures.

## Deploy

| Surface | Address | Verification on 27 December 2026 |
| --- | --- | --- |
| Vercel web app | [Open Twiggy Genie](https://client-opal-one-38.vercel.app) | Served the Twiggy Genie HTML shell |
| Render API | [Liveness](https://twiggy-genie-vdsi.onrender.com/live) · [Readiness](https://twiggy-genie-vdsi.onrender.com/health) | Returned `status=ok` and `database=connected` |
| MCP | `https://twiggy-genie-vdsi.onrender.com/mcp` | Direct authenticated endpoint on the API host |

These checks cover public reachability. They do not prove a hosted checkout, successful external inference or the deployed commit. Use the walkthrough after every release.

1. **Database.** Provision a transaction-capable MongoDB replica set. For Atlas, allow the application host and give the service account access to the selected database and indexes. Store its URI privately. Seed and activate v1 once using the same database settings as the API.
2. **Render API.** Use the repository root, Node 24, `npm ci` for build and `npm start -w server` for start. Supply `PORT` from the host, `MONGODB_URI`, `MONGODB_DB`, a random `JWT_SECRET` of at least 32 characters and `OPERATIONS_FILE` pointing to the reviewed policy. The server workspace resolves relative paths from `server/`. Set `CLIENT_ORIGIN=https://client-opal-one-38.vercel.app` or the exact replacement origin. Use `/health` as the readiness probe.
3. **Private AI.** For live mode, use the locked Python environment and provider settings above. The bundled launcher binds to loopback. On a separate private host, run `uv run --directory ai uvicorn app.main:create_app --factory --host 0.0.0.0 --port 8000` behind private network access and point Node’s `AI_SERVICE_URL` at that service. Never put provider credentials in the browser bundle.
4. **Vercel client.** Build the `client` project with `npm run build` and publish `dist`. Leave `VITE_API_URL` empty to use the same-origin `/api` proxy in [vercel.json](client/vercel.json). Update the rewrite destination when moving the API. The catch-all serves the SPA. MCP and health routes use the API host directly.
5. **Smoke test and recovery.** Open a private window, check login, a streamed turn, a cart edit and a preview. Verify the intended catalogue and order status. Roll back a bad application release to the previous client and server builds. To restore a previously staged catalogue, run `npm run seed -w server -- --restore <revision> <expected-active-generation>` with the recorded values. Recheck readiness.

| Symptom | First check |
| --- | --- |
| `/live` works but `/health` reports 503 | Confirm database access, selected database and active catalogue. A staged release still needs activation. |
| Transaction or index error | Check replica-set membership, database permissions and startup logs. |
| Login works locally but the browser loses its session | Check the exact client origin, HTTPS, cookies and the Vercel API rewrite. Rebuild after changing Vite variables. |
| Live request falls back | Check worker health, model credentials, response validation and quota. Examine the interpreter source in the trace. |
| A preview expires or the cart changes | Refresh the cart, review a new preview and approve again. After an interrupted write, read the order history before retrying. |

## Code and AI usage

The [architecture guide](ARCHITECTURE.md) explains request paths, storage, approval boundaries, failure recovery and timing. The [competition policy](config/competition.yaml) and [operations example](config/operations.example.json) separate scoring rules from deployment settings. [The original design contract](docs/contract.md) records the project requirements.

Codex assisted with implementation, debugging, tests, evaluation analysis and documentation. At runtime, Groq can interpret requests and generate grounded text, Sarvam handles optional voice, and Qdrant supports retrieval. Node enforces eligibility, prices, approvals and writes. Model output can still misinterpret language. Review the actual cart and checkout card before confirming.
