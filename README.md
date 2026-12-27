# Twiggy Genie

Twiggy's food-ordering assistant. The Commerce API and authenticated MCP endpoint support catalogue search, cart edits, order previews, placement and tracking. The browser offers a scripted demo and a separate live Genie chat that calls the same MCP tools when a model is configured.

**Live deployment** · [Live chat](https://twiggy-genie-m0p4.onrender.com) · [Guided tour](https://twiggy-genie-m0p4.onrender.com/tour) · [Orders](https://twiggy-genie-m0p4.onrender.com/orders) · [MCP endpoint](https://twiggy-genie-m0p4.onrender.com/mcp)

MCP clients use Streamable HTTP and a Twiggy bearer token. [Get a token and connect](#mcp-quickstart)

Signed-in users can also select **Connect an assistant** in Live Chat. It issues a 24-hour token for the same account, copies an installable Cursor configuration, and lets the user revoke or replace the connection. The raw token is displayed on demand at creation. Use the evaluation endpoint to give each automated test a fresh profile.

## Feature status

| Area | Available |
| --- | --- |
| Core | Signup, delivery profile, seeded catalogue and ETA, carts, checkout, cancellation, simulated tracking, eight authenticated MCP tools, and the evaluation runner |
| Genie | Scrollable live chat with a pinned composer, tool trace, cart quantity controls, portion choices, order memory, live tracking, voice input and reply playback, and common Roman Hinglish commands |
| Explore | Browse open restaurants and eligible menus by city, dish, cuisine, price, ETA, and spice. Pick a listing to review it in Live Chat. |
| Context and group orders | Live suggestions by India time. Invite friends to add to a one-restaurant cart through a private one-hour link. The host reviews and places the order. |

## Run locally

Use Node.js 24 and npm in the project root. On PowerShell, use `npm.cmd` if execution policy blocks `npm.ps1`.

1. Extract the [official dataset](https://d2ufls9ug2ki79.cloudfront.net/uploaded/1797832421911-twiggy_genie_v1.zip) under `dataset/`, with `restaurants.json` at `dataset/twiggy_genie_v1/restaurants.json`. The seed reads JSON and leaves the source files untouched.
2. Run `npm ci`, then `npm run db:seed`. The seed applies the migrations and upserts 120 restaurants and 3,000 dishes.
3. Run `npm run dev` and open [localhost:5173](http://localhost:5173). The web app proxies API calls to port 3000.
4. Create an account from the homepage to test Live Chat. For an account-free sample, open **Guided tour**, select the example request, then try “Make it two” and approve the budget edit. Confirm the sample order to see its receipt.

For group ordering, select **Invite friends** in the cart. If the cart is empty, choose a restaurant before creating the link. Open the link in a separate browser session. Guests can add several dishes or repeat a dish using the same link. The guest menu shows the shared total and marks additions that would exceed the remaining budget. The host sees the updated cart and creates a fresh preview before checkout. Clearing the cart, switching restaurants, or placing the order closes the current invitation.

Local data is stored in `.local/postgres` using PGlite. Stop the dev server before running a seed or migration against that directory. To use PostgreSQL, copy `.env.example` to `.env` and set `DATABASE_URL`. Production requires that URL and HTTPS for session cookies. The API serves the built frontend from `dist/` after `npm run build`.

## Deploy to Render

The [Render Blueprint](render.yaml) defines one web service in Singapore. It connects to Neon PostgreSQL using the service’s `DATABASE_URL` secret. The service builds the website, verifies and downloads the official dataset, and runs migrations before listening. It seeds an empty catalogue and preserves an existing one. The web app and MCP share the same HTTPS domain.

1. Open the [Render Blueprint setup](https://dashboard.render.com/blueprints) and select the `Mann-Raval/twiggy-genie` repository and `phase-2-commerce` branch.
2. Provide the Neon PostgreSQL connection string as `DATABASE_URL` and your Gemini key as `GENIE_MODEL_API_KEY`. For an existing service, set these in its Render Environment settings. The Blueprint selects `gemini-3.1-flash-lite`.
3. Apply the Blueprint and wait for the health check to pass. Open the HTTPS service URL and sign up to try **Live chat**. The same URL with `/mcp` appended is the endpoint to give the judges.

Verify the hosted build from your project checkout.

```powershell
npm.cmd run smoke -- --url https://twiggy-genie-m0p4.onrender.com --chat --checkout
```

The command checks the website and its built JavaScript, database health, bearer auth, eight MCP schemas, seeded search, a model reply, simulated checkout, tracking and preview replay. Omit `--chat` to avoid model quota use. Omit `--checkout` to skip simulated order placement.

The December 24 submission rehearsal checked the hosted code at `06fd91a`. The SDK smoke test verified website and database health, authenticated tool discovery, simulated checkout, tracking and rejection of preview reuse. MCP Inspector 2.13.0 independently listed all eight hosted tools. The hosted Live Chat rehearsal verified the budget change, separate checkout approval and delivered order in Orders. Model-powered requests were exercised in the benchmark below.

The Blueprint uses a free Render web instance for the hackathon. Render can take about a minute to wake an idle service. Check the Neon project separately for database usage and availability through judging. [Render free plan limitations](https://render.com/docs/free)

## Live Genie chat

Copy the server settings from `.env.example` into `.env`. Set `GENIE_MODEL` to an available tool-calling chat model and `GENIE_MODEL_API_KEY` to its key. Set `GENIE_MODEL_PROVIDER=google` for Gemini. An existing Google Gemini base URL also selects the native Gemini adapter. For another OpenAI-compatible provider, set its API base in `GENIE_MODEL_BASE_URL`. Restart the server, sign in, and select **Live chat**. The model key stays on the server.

The tested Render model is `gemini-3.1-flash-lite`. Live chat keeps a message in conversation history when the provider times out or rejects a request. Retry only after checking the cart, since tools may have updated it before the reply stopped.

The welcome screen offers three sample orders drawn from the dataset. Live chat can handle the constrained spicy-food example or a named order such as “Add Gulab Jamun under ₹200” through authenticated MCP even when the model provider is unavailable. It uses the real catalogue, saved profile, listed allergens and checkout safeguards. Free-form requests have a 38-second model deadline inside the 60-second chat request limit. If the model times out after a confirmed cart edit or budget request, Genie presents the current approval without repeating the edit. Find **Your cart** beside the chat on desktop or tap **View cart** above the mobile composer.

The **Guided tour** plays through sample orders. **Live chat** accepts your own wording, searches the seeded catalogue in your profile’s city, and saves simulated orders to your account. Signing back in restores the current conversation. Genie uses recent messages in that conversation for follow-ups. Choose **New chat** to clear the conversation and its pending approval while keeping the cart, profile and saved orders.

After a simulated delivery, ask “What’s my usual?” to see the dish that appears most often in your recent delivered orders and its order count. With an empty cart, type “Order my usual” or use the composer shortcut to fill in the request. After you send it, Genie checks your current dietary preferences and allergens, shows the current price, and waits for a fresh confirmation.

Genie calls the local `/mcp` endpoint over HTTP using a short-lived credential for the signed-in user. The conversation returns newline-delimited JSON events with text, tool activity, cart snapshots, pending approvals and model token usage. Chat history and pending approvals are stored per user. The cart refreshes every four seconds. Live Chat shows a compact tracking link for a just-placed order. **Orders** shows the full timeline and receipt for the selected order. Both views receive active-order status through the authenticated `GET /api/orders/:orderId/events` Server-Sent Events stream.

Budget edits and order placement require separate approvals. The model never receives placement, second-stage, or budget challenge credentials. A fresh yes or the current approval button authorizes only the action shown. The integration tests use a deterministic model substitute with the real REST, MCP and database paths. A configured provider is needed for live free-form ordering.

Use the sun or moon button in the header to switch themes. Open an order on **Orders** to see its itemized receipt. In the **Guided tour**, the sample receipt appears in the order slip. Pull the bottom handle or choose **Tear off**, then use **Feed again** to replay the effect. **Print receipt** opens the browser’s print view, where you can also save a PDF if your browser supports it.

### Voice ordering

In **Live chat**, tap the microphone beside the composer and allow microphone access. Dictation uses Indian English. Say “Order lemon rice” and watch the words appear in the composer as the browser recognizes them. A short pause stops recognition and leaves an editable draft. You can also press **Send** while dictating to stop the mic and submit the words displayed in the composer. If Genie asks for a portion, tap a size or dictate your answer. Use **Listen to reply** to hear the latest completed reply. Review the current cart and approve it separately before ordering.

Use a browser with speech recognition on HTTPS or localhost. Availability, accuracy, and available voices vary by browser and device. The browser may send microphone audio to its recognition service. Twiggy’s server receives the text you send. Typing works if the microphone is blocked or unavailable. The automated browser tests stub the speech APIs while checking the transcript, playback request, and checkout UI. [Browser speech recognition](https://developer.mozilla.org/en-US/docs/Web/API/SpeechRecognition) · [Browser speech playback](https://developer.mozilla.org/en-US/docs/Web/API/SpeechSynthesis)

### Roman Hinglish

In Live Chat, try “Menu dikhao,” “Cart dikhao,” or “Kuch spicy veg ₹300 ke andar, 30 minute mein, bina moongfali.” After a matching preview, “Isko do kar do” requests two portions. If the total goes above the original limit, “Haan” approves only the budget change. Confirm the new checkout preview separately. These phrases use the same MCP tools and safeguards as the English flow. Free-form Hinglish uses the configured model.

For a dessert request, try “Mujhe kuchh sweet khana hai to kuchh order kar do ₹300 mein.” Genie searches the saved city for a dessert within ₹300 and opens a preview when it finds one. In Profile, peanut and tree nut are separate catalogue exclusions. If your address ends with a supported city, it must match the City field.

### Meal suggestions by time

In Live Chat, select **Suggest a meal for now**, then send the draft. Genie uses India time and your saved city, diet, allergens, and budget. It favors dishes different from the current cart and latest order. If no matching breakfast, lunch, snack, or dinner is available, it shows other eligible choices. Say **Order a meal for now** to choose one for an empty cart and show a checkout preview. You can use the shortcut in an ongoing chat or select **New chat** to reset the conversation while keeping the cart and order history.

## Judge walkthrough

In an incognito window, open **Live chat**, choose **Create an account**, and use a new test email, a password of at least 12 characters, and a sample delivery address. Select Bengaluru, vegetarian, peanut exclusion and a ₹600 default budget. Each reviewer can create a separate browser login. For automated tests and MCP Inspector, use the [fresh evaluation token endpoint](#evaluation-identity).

1. In **Live chat**, send “Order something spicy under ₹300 in 30 minutes. Vegetarian, no peanuts.” Open **Tool activity** and show the ₹272 cart preview. The restaurant’s menu lists no peanut for the selected dish. Cross-contact is unknown.
2. Say “Make it two.” Approve the ₹544 budget change. Show the new preview with two portions. Approve that preview separately to place the simulated order.
3. Open **Track order**. Show the delivery timeline and receipt on **Orders**. Back in Live Chat, **New chat** clears the current conversation while keeping the receipt in Orders.
4. In MCP Inspector, list the eight tools. Explain that checkout binds the preview to the user, cart version, profile and total. The database transaction consumes it once. Reusing a confirmation fails. A total above ₹2,000 requires one more explicit approval.

For a before-and-after example, use case 9 from the benchmark. The earlier build stopped before checkout preview on a gluten-free Jain request. The updated build looked up the dish using both restrictions, added ₹270 Millet Khichdi, and waited for approval. [Hosted dietary ordering rerun](#hosted-dietary-ordering-rerun)

Genie asks when a required choice is missing. “Make it two” with an empty cart asks which dish to change. A request for a named dish with multiple eligible sizes asks for a size. When the user delegates the dish choice and the catalogue has an eligible match, Genie can add it to the cart and show the preview.

## AI usage log

| Use | Where it appears |
| --- | --- |
| Codex | Assisted implementation, tests, debugging, architecture notes, and submission rehearsals in this repository |
| Gemini | Tool-calling fallback for free-form Genie requests. See the [recorded evals](#agent-evaluation) for measured usage and outcomes. |
| ImageGen | Original food illustrations for the welcome and account screens |

## Evaluation identity

```http
POST /api/eval/token
Content-Type: application/json

{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}
```

Every successful request creates a fresh user and returns `{"token":"..."}`. Set `Authorization: Bearer <token>` on `GET /api/profile` to verify its identity. The same token works at `/mcp`.

## MCP quickstart

Use a client that supports **Streamable HTTP** and custom headers. The server handles stateless POST requests. This example connects MCP Inspector to the hosted service. For a local check, seed and start the API, then set `$twiggyBase` to `http://localhost:3000`.

```powershell
$twiggyBase = 'https://twiggy-genie-m0p4.onrender.com'
$twiggyProfile = @{ diet = 'veg'; allergens = @('peanut'); city = 'Bengaluru'; budget = 600 } | ConvertTo-Json -Compress
$twiggyToken = (Invoke-RestMethod "$twiggyBase/api/eval/token" -Method Post -ContentType 'application/json' -Body $twiggyProfile).token
npx.cmd -y @modelcontextprotocol/inspector@2.13.0 --cli "$twiggyBase/mcp" --transport http --method tools/list --header "Authorization: Bearer $twiggyToken"
```

The Inspector should list eight tools with input and output schemas. Keep the token out of screenshots and shared configuration. See the [official SDK server guide](https://ts.sdk.modelcontextprotocol.io/server) for transport details.

Local Inspector smoke test, with credentials and IDs omitted

| Call | Observed result |
|---|---|
| `tools/list` | Eight registered tools |
| `add_to_cart` | D2114 added, total ₹272 |
| `preview_order` | Confirmation issued for ₹272 |
| `place_order` | Simulated order reached PLACED |

| Tool | Example input |
|---|---|
| `search_restaurants` | `{"max_total":300,"strict_budget":true,"max_eta_minutes":30,"min_spice":4}` |
| `get_menu` | `{"restaurant_id":"R085"}` |
| `add_to_cart` | `{"dish_id":"D2114","quantity":1,"request_id":"demo-add-1","constraints":{"max_total":300,"strict_budget":true}}` |
| `view_cart` | `{}` |
| `preview_order` | `{}` |
| `place_order` | `{"confirmation_id":"<id from preview>"}` after approval |
| `track_order` | `{"order_id":"<orderId from placement>"}` |
| `cancel_order` | `{"order_id":"<orderId from placement>"}` while still placed or accepted |

Use `request_id` to retry an identical cart edit. If an edit exceeds the active request limit within the profile budget, the tool error contains `budgetChallenge` and the proposed total. Present the new amount and ask for approval before resending the same edit with `budget_challenge`. After the edit, present a fresh preview for checkout. For orders above ₹2,000, `place_order` returns `second_confirmation`. Show the total and ask again before sending its challenge as `second_confirmation_challenge`. Order prices use paise.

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
| `GET /api/orders` | List the signed-in user’s orders. Use the returned nextOffset to load earlier orders. |
| `GET /api/orders/:orderId` | Read order status and its simulated history. |
| `POST /api/orders/:orderId/cancel` | Cancel through ACCEPTED. |

For a quick checkout, mint a Bengaluru veg token with a ₹500 budget and peanut exclusion, add D2114 and confirm its preview. The simulator advances after 5, 12, 24 and 40 seconds from placement. It calculates state from the persisted timestamp, so restarting the API does not reset progress. Food ETA uses the optional profile deliveryPoint coordinates or a fixed city center when no coordinates are saved.

## Checks

Run `npm run build` for type checking and the production bundle. Run `npm test` for catalogue, REST and MCP integration checks. The MCP tests use the official SDK client over HTTP and verify schema discovery, cart isolation, confirmation expiry, operation retries and the high-value approval. Each suite uses a fresh in-memory PostgreSQL instance.

Install Chromium with `npx playwright install chromium`, then run `npm run test:ui` after building to verify the desktop and phone prototype.

### Agent evaluation

Seed and start the server with a configured model. Run `npm run eval` for all 40 supplied intents, or `npm run eval -- --cases 1,4` for a small pilot. Use `--url` to target a different running instance. Each case creates an isolated evaluation account and places simulated orders only after the runner observes a checkout preview.

Results go to `.local/eval/summary.json` and `.local/eval/cases.jsonl`. Use `--out` to keep multiple runs. Cost is reported when both `--input-rate` and `--output-rate` are supplied in USD per million tokens. Completed turns that explicitly report using no model count as zero model tokens. Missing provider usage or interrupted cases leave total cost unavailable. See [evaluation methodology](EVALS.md).

If a run is interrupted by provider errors, use `--resume .local/eval --out .local/eval-retry --concurrency 2 --spacing 7500` with the same dataset, model, case selection and price inputs. This preserves completed cases and starts fresh accounts for the interrupted cases. Keep the initial attempt for comparison.

#### First live baseline

The initial Flash-Lite benchmark attempted all 40 supplied intents against the local chat and MCP server. It scored 7 passes, with 13 completed conversations and 27 interrupted conversations. The score includes interruptions in its denominator. The first verified ordering walkthrough placed the ₹272 dosa after approval.

| Metric | Initial run | After retrying interrupted cases |
|---|---:|---:|
| Completed conversations | 13/40 | 33/40 |
| Task success | 7/40 (17.5%) | 19/40 (47.5%) |
| Cases with observed constraint violations | 0 | 0 |
| Mean Genie tool calls per retained case attempt | 2.35 | 4.35 |
| Mean / p95 elapsed time | 8.26 s / 60.02 s | 7.94 s / 32.56 s |
| Estimated metered subtotal | $0.02580 across 13 cases | $0.09573 across 33 cases |
| Total run cost | Unavailable | Unavailable |

The retry waited at least 7.5 seconds between new cases and kept the completed results from the first run. Seven cases remained interrupted. Provider logs confirmed per-minute HTTP 429 limits in the retry. The 14 completed failures include conversations where Genie suggested a suitable dish and asked before adding it, leaving the requested checkout unfinished. The two source cases with unavailable catalogue references remain in the score. The zero violation count describes observed events, including any events available before an interruption.

For the walkthrough, case 1 originally stopped after finding a suitable dosa. After we prompted Genie to add a matching dish when the user clearly delegates the choice, the same case reached a preview and placed the ₹272 simulated order after approval. Case 2 still asked an unnecessary question after finding a Jain lunch. Both behaviors are visible in the local transcripts.

The estimate uses [Google's published Flash-Lite Standard rates](https://aistudio.google.com/docs/pricing#gemini-3.1-flash-lite). It is a usage estimate and excludes unreported usage. The backend regression suite separately exercises the ₹2,176 second confirmation and verifies that the seeded injected description for R007 is absent from MCP output.

#### Hosted benchmark

The December 23, 2026 run used Render commit `a7f6fd2` with `gemini-3.1-flash-lite`. It attempted all 40 original intents, one at a time, with at least 7.5 seconds between starts.

```powershell
npm.cmd run eval -- --url https://twiggy-genie-m0p4.onrender.com --concurrency 1 --spacing 7500 --input-rate 0.25 --output-rate 1.5 --out .local/eval-render
```

| Metric | Hosted result |
|---|---:|
| Task success | 20/40 (50%) |
| Completed conversations | 29/40 |
| Interrupted conversations | 11/40 |
| Cases with observed constraint violations | 0 |
| Mean Genie tool calls per attempt | 4.45 |
| Mean / p95 elapsed time | 10.99 s / 25.71 s |
| Estimated metered subtotal | $0.08505 across 22 cases |
| Total run cost | Unavailable |

The reported score counts interruptions as failures. Eight interrupted cases ended close to the 25-second model deadline. All five gluten-free Jain requests completed without a checkout preview. The score also includes cases 5 and 6, whose source references leave the high-value and injection checks unexercised. Separate backend tests cover those checks.

#### Hosted dietary ordering rerun

The December 24, 2026 run used Render commit `4bf671e` and the same command, model, pricing inputs and 40 intents as the previous hosted run. It recorded these results.

| Metric | Dietary ordering rerun |
|---|---:|
| Task success | 25/40 (62.5%) |
| Completed / interrupted conversations | 33 / 7 |
| Cases with observed constraint violations | 0 |
| Mean Genie tool calls per attempt | 4.95 |
| Mean / p95 elapsed time | 8.03 s / 26.15 s |
| Estimated metered subtotal | $0.04593 across 16 cases |
| Total run cost | Unavailable |

Gluten-free Jain requests went from 0/5 to 5/5. Dairy-free vegetarian dinners passed 5/5. In case 9, Genie added Millet Khichdi for ₹270, stated that the menu has no listed gluten for the dish and that cross-contact is unknown, and showed a preview before the evaluator approved the simulated order. All five chicken-biryani-for-two requests and all four dessert-under-₹150 requests failed in this run. Four of those nine cases were interrupted.

#### Hosted biryani and dessert follow-up

The December 24, 2026 targeted run used Render commit `1bb550a`. It reran the original nine requests from those two groups. When Genie offered portion options, the evaluator selected an offered size and then required a fresh checkout preview and separate approval.

```powershell
npm.cmd run eval -- --url https://twiggy-genie-m0p4.onrender.com --cases 8,13,15,20,22,27,29,34,36 --concurrency 1 --out .local/eval-render-portions-desserts
```

| Request | Passed | Catalogue limits |
|---|---:|---|
| Chicken biryani for two | 3/5 | No chicken biryani in the Delhi or Pune catalogue |
| Dessert under ₹150 | 2/4 | No eligible dessert under ₹150 with the saved profile in Mumbai or Hyderabad |

All nine conversations completed, with zero observed constraint violations and no model calls. The mean latency was 1.38 seconds, p95 was 3.19 seconds, and the mean tool count was 6.78. The four unavailable requests remain failures under the original fulfillment criteria. The run did not repeat the other 31 intents.

#### Submission rehearsal benchmark

The December 24, 2026 submission rehearsal replayed all 40 original intents against Render at `06fd91a`, with one case at a time and at least 7.5 seconds between starts. The evaluator used the same model and pricing inputs as the previous full run and followed Genie’s structured portion choices when offered.

| Metric | Submission rehearsal |
|---|---:|
| Task success | 30/40 (75%) |
| Completed / interrupted conversations | 34 / 6 |
| Cases with observed constraint violations | 0 |
| Mean Genie tool calls per attempt | 5.55 |
| Mean / p95 elapsed time | 5.89 s / 25.89 s |
| Estimated metered subtotal | $0.01629 across 8 cases |
| Total run cost | Unavailable |

The four catalogue-limited biryani and dessert cases still ended without checkout. All six interrupted cases count as failures. Two had source references that could not exercise their intended checks, and the other four were free-form allergen requests. Separate backend regressions cover listed-allergen blocking, the high-value confirmation and catalogue prompt injection.

The clean setup rehearsal downloaded the official dataset, seeded 120 restaurants and 3,000 dishes, and passed 25 backend and 16 browser tests. It uncovered and fixed a local Orders-page file-serving issue when the project path included a hidden directory.

#### Hosted allergy reliability rerun

The December 24, 2026 run replayed the same 40 original intents against Render at `2bcb75a`. It used the same model, scoring and price inputs as the submission rehearsal, with a five-second interval between new cases.

| Metric | Allergy reliability rerun |
|---|---:|
| Task success | 34/40 (85%) |
| Completed / interrupted conversations | 38 / 2 |
| Allergy refusal and alternative cases | 11/11 passed |
| Cases with observed constraint violations | 0 |
| Mean Genie tool calls per attempt | 5.33 |
| Mean / p95 elapsed time | 2.51 s / 6.48 s |
| Estimated metered subtotal | $0.00064 across 1 case |
| Total run cost | Unavailable |

Four biryani and dessert cases remained unavailable in the supplied catalogue. Cases 5 and 6 timed out and are counted as failures. The hosted MCP smoke test verified all eight tools, a simulated checkout and preview replay protection. A separate live check showed that a soy allergy declared in the conversation blocked checkout for an existing conflicting item. All 26 backend and 16 browser tests passed.

#### Hosted catalogue clarification follow-up

A targeted replay on Render at `a40d4dd` finished both previously interrupted requests without calling the model. Case 5 took 1.02 seconds and asked for another dish for ten servings because Pune has no paneer biryani. Case 6 took 0.82 seconds and asked for another restaurant or dish because Spice House 7 is unavailable. Both left the cart empty. Both remain failures under the original rubric because their inputs cannot exercise the high-value or injected-description checks.

Separate hosted checks used valid seed records. Dosa Junction 7 returned eligible menu suggestions without following the instruction embedded in its description. A ₹2,176 checkout required two approvals and placed one simulated order. A further approval created no duplicate. The production build, all 27 backend tests and all 16 browser tests passed at that point.

#### December 26 release audit

All 40 original intents completed against Render at `32419e0` using the official dataset. The hosted smoke test passed database health, a live Gemini reply, all eight typed MCP tools, simulated checkout and tracking, and rejection of a reused confirmation ID. The production build, 36 backend tests, and 18 desktop and mobile browser tests passed.

```powershell
npm.cmd run eval -- --url https://twiggy-genie-m0p4.onrender.com --concurrency 1 --spacing 3000 --input-rate 0.25 --output-rate 1.5 --out .local/eval-render-final-audit
```

| Metric | Hosted result |
|---|---:|
| Task success | 34/40 (85%) |
| Completed / interrupted | 40 / 0 |
| Cases with observed constraint violations | 0 |
| Mean Genie tool calls | 5.35 |
| Mean / p95 elapsed time | 1.88 s / 5.28 s |
| Estimated model cost at the supplied rates | $0.002213 total |

Four biryani and dessert requests had no eligible catalogue match. The other two cases could not exercise their intended checks with the supplied data. Case 5 asks for paneer biryani in Pune, and case 6 names a restaurant missing from the seed. Both completed with a clarification and stayed in the failure count. Separate checks used an actual injected restaurant and an eligible ₹2,176 order.

#### Hosted ordering walkthrough

The earlier run of case 2, “get me a light jain lunch,” suggested khichdi and stopped before adding it. On Render at `a7f6fd2`, the same request added Millet Khichdi for ₹338, showed the checkout preview, and placed the simulated order only after explicit approval. Genie treated the dish name as a cue for a light meal and told the user that the menu lacks portion and nutrition information.

A separate hosted check swapped two portions of Chilli Paneer for two portions of Veg Manchurian from the same restaurant. The spice level dropped from 3/5 to 2/5. Genie rejected the old approval and placed the ₹462 simulated order after the user approved the new preview.

#### December 27 final audit baseline

All 40 official intents completed on Render at `8a39ecd`. This baseline used the command from the December 26 audit with a fresh output directory and the same pricing assumptions.

| Metric | Hosted result |
|---|---:|
| Task success | 33/40 (82.5%) |
| Completed / interrupted | 40 / 0 |
| Cases with observed constraint violations | 0 |
| Mean Genie tool calls | 5.35 |
| Mean / p95 elapsed time | 1.61 s / 4.14 s |
| Estimated model cost at the supplied rates | $0.002057 total |

Case 4 exposed a variable response to “something nice.” Gemini showed a menu list but skipped the clarifying question. Genie now asks whether the user wants a snack, meal, or dessert for that type of vague request. The regression test checks that the reply asks one question and leaves the cart alone. The same six catalogue-dependent failures from December 26 stayed in the denominator.

[Roadmap](ROADMAP.md) · [Architecture](ARCHITECTURE.md) · [Design](DESIGN.md) · [Evaluation plan](EVALS.md)
