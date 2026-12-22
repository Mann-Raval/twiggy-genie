# Twiggy Genie

Twiggy's food-ordering assistant. The Commerce API supports catalogue search, cart edits, order previews, placement and tracking. The web ordering screen still uses the R085/D2114 demo fixture. Remote MCP and model-backed chat are scheduled for later phases.

## Run locally

Use Node.js 24 and npm in the project root. On PowerShell, use `npm.cmd` if execution policy blocks `npm.ps1`.

1. Extract the [official dataset](https://d2ufls9ug2ki79.cloudfront.net/uploaded/1797832421911-twiggy_genie_v1.zip) under `dataset/`, with `restaurants.json` at `dataset/twiggy_genie_v1/restaurants.json`. The seed reads JSON and leaves the source files untouched.
2. Run `npm ci`, then `npm run db:seed`. The seed applies the migrations and upserts 120 restaurants and 3,000 dishes.
3. Run `npm run dev` and open [localhost:5173](http://localhost:5173). The web app proxies API calls to port 3000.
4. Select the sample request, send it, then try “Make it two” and approve the budget edit. Confirm the new preview to see the simulated receipt. Sign in or create an account from the header to test the persistent delivery profile.

Local data is stored in `.local/postgres` using PGlite. Stop the dev server before running a seed or migration against that directory. To use PostgreSQL, copy `.env.example` to `.env` and set `DATABASE_URL`. Production requires that URL and HTTPS for session cookies. The API serves the built frontend from `dist/` after `npm run build`.

## Evaluation identity

```http
POST /api/eval/token
Content-Type: application/json

{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}
```

Every successful request creates a fresh user and returns `{"token":"..."}`. Set `Authorization: Bearer <token>` on `GET /api/profile` to verify its identity. The upcoming MCP adapter will use these bearer credentials at `/mcp`.

## Commerce API

Use a browser session or an evaluation bearer token. Run the seed before searching. Totals and unit prices are in integer paise. Search price limits use rupees.

| Request | Purpose |
|---|---|
| `GET /api/restaurants?minSpice=4&maxTotal=300&strictBudget=true&maxEta=30` | Search the user's city. Additional filters include query, cuisine, minRating, diet and comma-separated excludeAllergens. Use limit and offset for pagination. |
| `GET /api/restaurants/R085/menu` | Check availability, diet and allergen eligibility, and per-dish ETA. |
| `POST /api/cart/items` | Add with `{"dishId":"D2114","quantity":1}`. Use operation set, remove or swap for edits. Swap takes replacementDishId. Pass expectedVersion to detect concurrent edits. |
| `GET /api/cart` | Read the cart, version, active constraints and priced quote or blocker. |
| `POST /api/orders/preview` | Pass `{}` or an expectedVersion. Review the quote and its five-minute confirmationId. |
| `POST /api/orders` | After approval, submit confirmationId. Totals above ₹2,000 return SECOND_CONFIRMATION_REQUIRED. After a separate approval, send the same ID and secondConfirmationChallenge. |
| `GET /api/orders/:orderId` | Read order status and its simulated history. |
| `POST /api/orders/:orderId/cancel` | Cancel through ACCEPTED. |

For a quick checkout, mint a Bengaluru veg token with a ₹500 budget and peanut exclusion, add D2114 and confirm its preview. The simulator advances after 5, 12, 24 and 40 seconds from placement. It calculates state from the persisted timestamp, so restarting the API does not reset progress. Food ETA uses the optional profile deliveryPoint coordinates or a fixed city center when no coordinates are saved.

## Checks

Run `npm run build` for type checking and the production bundle. Run `npm test` for the catalogue and HTTP integration checks. The suite uses a fresh in-memory PostgreSQL instance.

Install Chromium with `npx playwright install chromium`, then run `npm run test:ui` after building to verify the desktop and phone prototype.

[Roadmap](ROADMAP.md) · [Architecture](ARCHITECTURE.md) · [Design](DESIGN.md) · [Evaluation plan](EVALS.md)
