# Twiggy Genie

## Hinglish chat and voice

Set `AI_SERVICE_URL=http://127.0.0.1:8000` in `server/.env` and use a Groq Free account key in `ai/.env`. Add `SARVAM_API_KEY` from a Sarvam account using its free signup credits to enable the cloud voice. Restart the Node server and AI worker after changing their settings.

In Genie chat, tap the microphone, speak in English or Hinglish, then stop and review the transcript before sending. Genie reads replies to voice requests aloud unless autoplay is off. Use Play reply to listen on demand. If Sarvam is unavailable, playback uses a matching browser voice when available. If transcription is unavailable or its quota is used up, type in the same chat box.

The Express service supports MongoDB Atlas, catalogue seeding and database health checks. Commerce routes and end-to-end evaluations are pending.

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

## Atlas and server

In server/.env set MONGODB_URI to your private Atlas mongodb+srv connection string with URL-encoded credentials. MONGODB_DB is required and overrides any database name in the URI. Allow the application host in Atlas network access and grant the database user readWrite on the selected database. Keep the generated JWT_SECRET private.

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

Equivalent curl request (the response contains a private bearer token)

```bash
curl -sS http://localhost:3000/api/eval/token -H 'Content-Type: application/json' -d '{"diet":"veg","allergens":["peanut"],"city":"Pune","budget":400}'
```

- POST /api/eval/token accepts the four required fields above and returns only `{"token":"..."}`. A new user is created on every call. Supply a budget explicitly when adapting intents that omit it.
- POST /api/auth/signup takes the same fields plus email and password (at least 12 characters, at most 72 UTF-8 bytes). An optional address must match the city. POST /api/auth/login takes email and password. Both return token and profile. Passwords use bcrypt cost 12.
- Send `Authorization: Bearer <token>` for GET /api/profile and PATCH /api/profile. Tokens expire after the configured auth.token_ttl_seconds. The server reloads the user on each request.
- PATCH accepts any nonempty subset of diet, allergens, budget and address. Supply a complete address with line, city, lat and lng when moving cities. Allergen arrays replace the entire list. Each successful edit increments profileVersion for future checkout validation.
- Diet accepts veg, jain, eggetarian or nonveg. Budget is a nonnegative integer in rupees. Allergen labels are trimmed, lowercased and deduplicated. Commerce alias matching is pending.
- Without an address, use approximate city centres (latitude, longitude) for Bengaluru (12.9716, 77.5946), Mumbai (19.076, 72.8777), Delhi (28.6139, 77.209), Hyderabad (17.385, 78.4867), Chennai (13.0827, 80.2707) and Pune (18.5204, 73.8567). These are estimates for the six supported cities.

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

for ai : uv run uvicorn app.main:create_app --port 8000
