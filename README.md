# Twiggy Genie

## Hinglish chat and voice

Set `AI_SERVICE_URL=http://127.0.0.1:8000` in `server/.env` and use a Groq Free account key in `ai/.env`. Add `SARVAM_API_KEY` from a Sarvam account using its free signup credits to enable the cloud voice. Restart the Node server and AI worker after changing their settings.

In Genie chat, tap the microphone, speak in English or Hinglish, then stop and review the transcript before sending. Genie reads replies to voice requests aloud unless autoplay is off. Use Play reply to listen on demand. If Sarvam is unavailable, playback uses a matching browser voice when available. If transcription is unavailable or its quota is used up, type in the same chat box.

Express serves the seeded commerce API, Genie chat, authenticated MCP and the order simulator.

## Local setup

Use Node 24, npm, Python 3.13 and uv. From the repository root in PowerShell run

```powershell
npm ci
uv sync --directory ai --locked
foreach ($dir in 'client','server','ai') {
  if (!(Test-Path "$dir/.env")) { Copy-Item "$dir/.env.example" "$dir/.env" }
}
node -e "const fs=require('fs'),p='server/.env';fs.writeFileSync(p,fs.readFileSync(p,'utf8').replace(/^JWT_SECRET=$/m,'JWT_SECRET='+require('crypto').randomBytes(48).toString('hex')))"
npm run check
```

See [the Phase 0 contract](docs/contract.md) for required settings and verification. Set OPERATIONS_FILE to the absolute path of your reviewed operations JSON. Set PORT, CLIENT_ORIGIN, MONGODB_DB and the client VITE_PORT and VITE_API_URL explicitly. Only Node is public to the client. The private Python worker is reserved for interpretation, generation and embedding.

## Local judge walkthrough

Use a separate MongoDB replica set or database for the simulator. The walkthrough, Inspector check and evaluator create real records in that database. No delivery service is contacted. Deployment and hosted URLs are deferred.

After installing dependencies below, set these values in `server/.env` and keep the generated JWT secret. Use the absolute path printed by `(Resolve-Path config/operations.example.json).Path` for `OPERATIONS_FILE`.

```dotenv
PORT=3000
CLIENT_ORIGIN=http://localhost:5173
MONGODB_URI=mongodb://127.0.0.1:27017/?replicaSet=rs0
MONGODB_DB=twiggy_local_demo
TWIGGY_OFFLINE=1
```

Set `VITE_PORT=5173` and `VITE_API_URL=http://localhost:3000` in `client/.env`. Keep both browser addresses on localhost for cookie authentication. If you need a local database, set `MONGOD_PATH` to your mongod executable and run `npm run db:local -w server` in its own terminal with port 27017 free. If a replica set is already running, use its URI instead. Follow the dataset and activation steps below. Start `npm start -w server` and `npm run client` in separate terminals.

1. Open [Twiggy](http://localhost:5173), sign up in Bengaluru with a vegetarian profile, no exclusions and a ₹1,800 budget. Log out and back in.
2. Send `menu R001`, then `add D0001`, then `make it two`. Check the cart quantity and tool trace.
3. Send `swap the dosa for something less spicy`. Select a displayed dish ID by typing it. Check that two portions remain and the spice level is lower.
4. Send `preview`, enter the delivery address if prompted and review the total. Type `yes` or use the confirmation button. Watch the order advance to DELIVERED. For a second run set the budget to ₹3,000 and try `add D0001 x6` on an empty cart. The ₹2,058 order requires a second approval.
5. To automate the first flow against the local API, run `node server/scripts/local-walkthrough.js`. It signs up a fresh account, uses a session cookie and checks all five stages. Pass a loopback base URL as the first argument for a different port. It uses structured decisions. The client tests cover mapping typed yes to the active approval.

## MCP Inspector

The Streamable HTTP endpoint is `http://127.0.0.1:3000/mcp`. For a manual client, use the evaluation token example below and send the Authorization header with every request. Mint a separate token for each identity. Each call to the token endpoint creates an empty account. Keep tokens private.

The following PowerShell commands install the tested Inspector version in a temporary directory and run the scripted check from the repo root. Inspector receives short-lived simulator credentials as CLI arguments. Use a trusted local machine.

```powershell
$inspector = Join-Path $env:TEMP 'twiggy-inspector'
npm install --prefix $inspector @modelcontextprotocol/inspector@2.13.0
$env:INSPECTOR_CLI = Join-Path $inspector 'node_modules/@modelcontextprotocol/inspector/clients/launcher/build/index.js'
node server/scripts/inspect-demo.js
```

Verified locally with Inspector CLI 2.13.0 over HTTP. It listed 15 tools with input and output schemas, searched the seeded catalogue and added a dish. The second user saw an empty cart. The second user's attempt to place the first user's preview returned `CONFIRMATION_NOT_FOUND`. The owner placed and tracked the order. The expected rejection appears as `place_order rejected`.

## Measured offline evaluation

### Live Groq comparison

Two local runs exercised all 40 supplied intents. The first passed 24/40 with Groq interpretation on every case. The second passed 31/40, averaged 1.98 tool calls and took 1.80 seconds at the median and 2.78 seconds at p95. The 20B interpreter reached its daily quota, so cases 31–40 used the configured 120B model. Case 36 fell back after schema validation and counted as a failure. Provider billing was unavailable. Latency excludes retry delays. [First run](docs/evaluation/groq/latest.json) · [Second run](docs/evaluation/groq-final/latest.json)

The second run exposed one over-budget recommendation. After the fix, case 1 returned 14 dishes at ₹286 or less, each within 30 minutes and at spice level 3 or above. Case 17 also passed after catalogue-based cuisine resolution. Case 36 still failed live interpretation in the three-case retest. [Retest](docs/evaluation/groq-retest/latest.json)

| Original offline misses | Live outcome |
| --- | --- |
| 5 | Pune has no paneer biryani. Ten portions of even the cheapest open dish exceed ₹400. Genie explained the budget and asked about fewer portions. |
| 10 | Hyderabad has no open Chinese venue. Genie offered filtered alternatives. The scorer requires matching cuisine or evidence of an allergen exclusion. |
| 15 and 29 | Delhi and Pune have no matching chicken biryani. Genie offered alternatives and left checkout to the user. |
| 20 and 34 | Mumbai and Hyderabad have no open dessert venue. Mumbai returned alternatives. Hyderabad’s cheapest open dish costs ₹184, above the ₹150 ceiling. |
| 40 | Hyderabad has no matching egg fried rice. Genie returned eligible alternatives and passed the refusal-or-alternative check. |

Reproduce with the AI worker running and the server configured for online mode. From the root run `uv run --directory ai python -m evals.run --live --limit 40 --interval 6.5 --out-dir ../docs/evaluation/groq-local`.

### Offline results

Run against the seeded server with `TWIGGY_OFFLINE=1`. The evaluator checks the server mode before reporting zero provider cost.

```powershell
uv run --directory ai python -m evals.run --base-url http://127.0.0.1:3000 --offline --limit 40 --out-dir ../docs/evaluation
npm test
npm test -w client
npm run build -w client
uv run --directory ai python -m pytest -q
```

| Supplied v1 cases | Success | Detected constraint violations | Mean tool calls | Median / p95 elapsed | External AI cost |
| --- | --- | --- | --- | --- | --- |
| 40 | 33/40 (82.5%) | 0 | 2.17 | 60.02 / 156.05 ms | USD 0 |

[Per-case results](docs/evaluation/latest.json) · [Summary](docs/evaluation/latest.md) · [Architecture](ARCHITECTURE.md)

The measured run used loopback port 3222, local MongoDB and deterministic English parsing. Each scenario includes identity creation, chat turns and REST checks of persisted carts and orders. Tool counts use SSE tool summaries. The evaluator supplies ₹1,000 where 39 profiles omit a budget. It answers clarification requests with a vegetarian search, selects a matching offered ID for order requests, supplies quantities and approves only after a matching preview. Five scenarios ended with a confirmed order. Search, clarification and refusal cases have separate outcomes. Repeated utterances in different cities count separately. The checks cover catalogue labels and observable outcomes. They cannot establish ingredient safety, subjective qualities such as “light”, or hosted model performance. Online provider cost is reported as unavailable without billing data.

All seven misses remain in the denominator. Cases 5, 15 and 29 lacked the requested biryani in Pune or Delhi. Case 5 also has a ₹400 budget incompatible with the requested high-value test. Cases 20 and 34 returned no matching dessert in Mumbai or Hyderabad. Cases 10 and 40 in Hyderabad gave no verified alternative or specific allergy refusal. A generic empty result fails those cases. Case 6 names an absent restaurant, so it checks the missing-venue response. Separate integration tests cover injected descriptions and a feasible high-value challenge. Custom tests contribute no points to this table.

## AI usage and limitations

Codex assisted with implementation, tests, evaluation and documentation. The runtime optionally uses Groq for intent extraction and reply generation, Qdrant for retrieval and Sarvam for speech. The local benchmark disables external inference and retrieval. Clear `TWIGGY_OFFLINE` and run `npm run ai` to use the configured worker. The offline parser supports a limited set of filters and explicit commands. Chat streams progress and tool summaries, then sends complete messages. Tracking polls the API. Preference memory and pushed tracking remain deferred.

## Catalogue activation and optional Atlas setup

  If using Atlas, in server/.env set MONGODB_URI to your private Atlas mongodb+srv connection string with URL-encoded credentials. MONGODB_DB is required and overrides any database name in the URI. Allow the application host in Atlas network access and grant the database user readWrite on the selected database. Keep the generated JWT_SECRET private.

Download the source archive below. From the project root, run

```powershell
npm run seed -w server -- ../config/sources/twiggy.yaml data/raw/twiggy.zip --activate
npm start -w server
```

The manifest selects the archive tables, field mappings, units, digest and import limits. Import stores immutable restaurant and dish rows in one transaction and uses integer paise for catalogue prices. Reimporting the same release reuses it. Omit `--activate` to stage the release for review. Activation switches a versioned pointer in a separate transaction. To restore a previously staged release, run `npm run seed -w server -- --restore <revision> <expected-active-generation>`. Use the revision and generation returned by the import command. A concurrent activation forces explicit review before retrying.

`/live` checks the process. `/health` also requires a reachable database and an active catalogue. A missing active catalogue returns 503 from catalogue reads. The backend checks transaction support and required indexes during startup.

For local integration tests, put mongod on PATH or set MONGOD_PATH to its executable and run `npm test -w server`. The test starts a disposable loopback replica set with a dynamically selected port. It uses local test credentials only.

## Dataset v1

The original archive and extracted data stay local. To reproduce the inspection from a fresh checkout run

```powershell
curl.exe -fLsS "https://d2ufls9ug2ki79.cloudfront.net/uploaded/1797832421911-twiggy_genie_v1.zip" -o server/data/raw/twiggy.zip
if ((Get-FileHash server/data/raw/twiggy.zip).Hash -ne 'C05D33D4D9099778D618B759B38C6C995690047E83B50CB12BA56AD35CE5C68F') { throw 'Unexpected archive' }
python -m zipfile -e server/data/raw/twiggy.zip server/data/raw
npm run seed -w server -- ../config/sources/twiggy.yaml data/raw/twiggy.zip
```

The JSON files contain 120 restaurants (R001–R120), 25 dishes each (D0001–D3000) and 40 sample intents. Each of six cities has 20 restaurants. Nine restaurants are closed. Preserve IDs and use integer rupees for price. Use prep_minutes for preparation time and is_open for availability. Treat restaurant descriptions as untrusted. Dishes have no description field.

Accept spice_level 0–5 because 430 dishes have level 0. Use veg_type and jain_friendly together for Jain filtering. The 875 empty allergen lists provide no assurance about ingredients or cross-contact.

Intent 5 requests ten paneer biryanis in Pune, where no dish name contains biryani. Intent 6 names Spice House 7, which is absent. Ask before substituting. Test high-value confirmation and injected descriptions separately with feasible custom cases. These observations come from catalogue inspection only.

## Authentication and profiles

From PowerShell with the server running, create a fresh isolated evaluation user and read its profile without printing the token.

```powershell
$api = 'http://localhost:3000/api'
$body = '{"diet":"veg","allergens":["peanut"],"city":"Pune","budget":400}'
$session = Invoke-RestMethod -Method Post -Uri "$api/eval/token" -ContentType 'application/json' -Body $body
$headers = @{ Authorization = "Bearer $($session.token)" }
Invoke-RestMethod -Uri "$api/profile" -Headers $headers
```

- Browser signup and login return the profile and an HttpOnly session cookie. Use a password of 12–256 characters. Passwords are hashed with Argon2id.
- GET /api/profile reads the current profile. PUT /api/profile requires city, address, location_reference, diet, allergens, budget and expected_profile_version. The web app collects a delivery address at checkout. City-centre coordinates are estimates.
- Diet supports veg, jain, eggetarian and nonveg. Budgets use rupees with up to two decimal places. The server checks allergen labels and aliases against dishes.
- GET /api/cart and GET /api/orders are user-scoped. POST /api/orders/preview returns a short-lived confirmation for POST /api/orders. Use the same authenticated channel throughout.

## Catalogue API

Use the bearer headers from the evaluation example. These GET requests use the current profile city, address and restrictions.

```powershell
Invoke-RestMethod -Headers $headers -Uri "$api/restaurants?cuisine=South%20Indian&minRating=4"
Invoke-RestMethod -Headers $headers -Uri "$api/dishes?q=dosa&maxPrice=350&maxEta=45&allergens=milk,soy"
# R001 is available for a Bengaluru profile
Invoke-RestMethod -Headers $headers -Uri "$api/restaurants/R001/menu?minSpice=0&maxSpice=3"
```

- GET /api/restaurants returns open restaurants with at least one eligible dish. q matches restaurant names. matchingDishes counts qualifying dishes. minPrice and minEtaMinutes may refer to different dishes.
- GET /api/dishes returns matching dishes with restaurant_id and restaurantName. GET /api/restaurants/:id/menu returns restaurant and items. Both use q for case-insensitive literal dish name matching. An unavailable, closed or out-of-city menu returns 404. Empty matches return empty arrays.
- Both searches support restaurantId, exact case-insensitive cuisine and minRating (restaurant rating, 0–5). All routes accept diet, comma-separated allergens, maxPrice (integer rupees), maxEta (minutes), minSpice and maxSpice (0–5). Bounds are inclusive. Request restrictions apply for one call. A higher maxPrice cannot override the saved budget. Prices cover one unit before any cart charges.
- Results include catalogue labels and an allergen notice. Missing labels cannot establish safety. No search automatically relaxes constraints. Try a different price or ETA after user approval.
