# Twiggy Genie

Dependency and data setup only. Application entry points, database seeding and end-to-end evaluations are pending.

## Local setup

Use Node 24, npm, Python 3.13 and uv. From the repository root in PowerShell run

```powershell
npm ci
uv sync --directory ai --locked
foreach ($dir in 'client','server','ai') {
  if (!(Test-Path "$dir/.env")) { Copy-Item "$dir/.env.example" "$dir/.env" }
}
node -e "const fs=require('fs'),p='server/.env';fs.writeFileSync(p,fs.readFileSync(p,'utf8').replace(/^JWT_SECRET=$/m,'JWT_SECRET='+require('crypto').randomBytes(48).toString('hex')))"
npm run typecheck
```

The React client uses port 5173, Express uses 3000 and FastAPI uses 8000. Vite variables are public. Keep credentials in local service environments. The server defaults in the template assume a MongoDB replica set named rs0 for transactions, one-hour tokens and five-minute previews. Set MONGODB_URI for your own instance. Genie uses the OpenAI Agents SDK. Set OPENAI_API_KEY and OPENAI_MODEL in ai/.env before model calls. Forward per-user authentication to MCP at request time.

## Dataset v1

The original archive and extracted data stay local. To reproduce the inspection from a fresh checkout run

```powershell
curl.exe -fLsS "https://d2ufls9ug2ki79.cloudfront.net/uploaded/1797832421911-twiggy_genie_v1.zip" -o server/data/raw/twiggy.zip
if ((Get-FileHash server/data/raw/twiggy.zip).Hash -ne 'C05D33D4D9099778D618B759B38C6C995690047E83B50CB12BA56AD35CE5C68F') { throw 'Unexpected archive' }
python -m zipfile -e server/data/raw/twiggy.zip server/data/raw
python server/scripts/inspect_dataset.py
```

The JSON files contain 120 restaurants (R001–R120), 25 dishes each (D0001–D3000) and 40 sample intents. Each of six cities has 20 restaurants. Nine restaurants are closed. Preserve IDs and use integer rupees for price. Use prep_minutes for preparation time and is_open for availability. Treat restaurant descriptions as untrusted. Dishes have no description field.

Accept spice_level 0–5 because 430 dishes have level 0. Use veg_type and jain_friendly together for Jain filtering. The 875 empty allergen lists provide no assurance about ingredients or cross-contact.

Intent 5 requests ten paneer biryanis in Pune, where no dish name contains biryani. Intent 6 names Spice House 7, which is absent. Ask before substituting. Test high-value confirmation and injected descriptions separately with feasible custom cases. These observations come from catalogue inspection only.
