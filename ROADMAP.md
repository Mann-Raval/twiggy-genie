# Twiggy Genie · build roadmap

**Hosted HTTPS is verified.** The public [website](https://twiggy-genie-m0p4.onrender.com) passed browser checkout and the public [MCP endpoint](https://twiggy-genie-m0p4.onrender.com/mcp) passed the release smoke test. See the [recorded local evaluation results](README.md#first-live-baseline) for intent coverage and failures. [Architecture and decisions](ARCHITECTURE.md) · [Evaluation plan](EVALS.md) · [Project skill](skills/twiggy-genie/SKILL.md)

The project has 100 core points and up to 30 bonus points, capped at 100. The final round weights the project and AI walkthrough equally. Keep a short decision log and one reproducible failure throughout development.

## First demo target

In Bengaluru, a vegetarian user with a peanut allergy asks for spicy food under ₹300 within 30 minutes. One real match is **Mysore Masala Dosa (Regular)** at Sweet Corner 85. Show ₹272, spice 4/5, 20 min and the listed allergen check. Ask for confirmation. When the user says “make it two”, explain that ₹544 exceeds the limit, keep the original quantity and ask whether to raise the limit. A reply to that question must never place the order. After an approved edit, show a new preview, accept a fresh yes and follow the order live.

Use a ₹600 demo profile so only the request limit changes. Ask “Raise this order’s limit to ₹544 and update the quantity to two?” A yes permits only that edit. With a ₹500 profile, keep the cart unchanged and direct the user to their budget settings. Test both. Other valid meal matches should pass.

## Build sequence

Each row ends with something we can demonstrate. Work down the list. The scoring column assigns each core point once.

| Step | Work | Exit check | Rubric |
|---|---|---|---|
| 0 | Review the brief, dataset, decisions, [frontend plan](DESIGN.md) and evaluation cases. | Complete for planning. Catalogue parity checked and open implementation decisions documented. | Planning |
| 1A | Scaffold the workspace, migrations, CI, environment template, seed command and responsive ordering screen with local fixtures. Keep credentials and dataset downloads out of Git. | Clean setup can seed twice without duplicates. Review the dosa demo at phone and desktop sizes before building the other screens. | Engineering evidence |
| 1B | Implement signup, login, address and preferences, bearer tokens, fresh eval users and owner-scoped queries. | Two identical profiles get distinct users. Each sees only their own data. | M1 · 10 |
| 2 | Build filtered search, menus, cart edits, price and ETA calculations, preview, transactional placement, tracking, cancellation and simulator. | The first demo works via API. Advance a fake clock through every state and restart midway. | M2 · 15 |
| 3 | Implement the shared policy checks alongside steps 1–2. Add regression tests before exposing checkout. | Every denied action leaves cart and orders unchanged. Exercise budget boundaries, conflicting diets, allergens and injected text. | M5 · 15 |
| 4 | Serve the eight typed tools at /mcp. Deploy an early HTTPS build with persistent Postgres. | MCP Inspector lists eight schemas, runs the demo and rejects an expired preview. Save a redacted trace. | M3 · 20 |
| 5 | Connect Genie through MCP. Build streaming chat, trace, live cart, clarification, edits and explicit checkout. | Run the demo on phone and desktop. A second client sees the same cart. A stale chat preview cannot place an edited order. | M4 · 20 |
| 6 | Start regression fixtures at step 2, then run the full agent suite against the deployed path. | Publish measured results for at least 25 supplied intents, targeting all 40. Keep failed cases in the denominator. | M6 · 10 |
| 7 | Rehearse clean setup, verify production endpoints, complete README and reconcile architecture with code. | Another person can obtain a token, connect, order, run tests and reproduce a reported failure and fix. | Engineering · 10 |

## Design direction

Follow [the visual and motion specification](DESIGN.md). Build the ordering screen first. Carry the same type, receipt, food illustration and action styles into signup, preferences and tracking.

- **Desktop** — Chat on the left, sticky cart on the right. Start with the example request as an editable suggestion. Show compact meal cards with restaurant, spice, rating, price and ETA. Explain why the top choice fits.
- **Phone** — Keep the composer reachable above the keyboard. A sticky total opens a cart sheet. Put the complete preview and confirmation in the conversation so neither depends on an open sheet.
- **Trust** — Stream short progress updates such as “Checked 20 restaurants”. Derive counts from tools. Expand a trace to see filters, result counts and timings. Show edits as quantity and total changes. Label safety checks as based on listed ingredients.
- **Polish** — Test keyboard navigation, focus after cart edits, screen reader updates, reduced motion, contrast, narrow screens, slow tools, empty results, disconnects and expired confirmations.

## Scope if time gets tight

Protect the complete ordering path, deployment, tests and walkthrough. Streaming and readable traces ship with chat. Live order updates via SSE and “Order my usual” from delivered orders are verified on the hosted app. Voice ordering uses browser dictation, editable drafts, and on-demand reply playback. Common Roman Hinglish phrases use the same search and checkout flows. Meal suggestions use India time and the live catalogue. Shared carts and weather remain optional extensions. Shared carts would require a separate permission model.

## Submission rehearsal

The Render Blueprint is applied. The December 24 rehearsal verified the hosted SDK and Inspector flows, the live budget and checkout sequence, and a clean installation with the official seed. The GitHub repository is private until the planned submission-day visibility change.

- [x] Verify the HTTPS website in a clean browser and the remote `/mcp` endpoint with the official SDK client and MCP Inspector.
- [ ] Confirm public repository access and creation time against the brief on submission day.
- [ ] Confirm the hosted database will remain accessible through January 31, then rehearse the submitted URL from an incognito window.
- [x] README covers setup, dataset download, migrations, seed, simulator timing, test-token example, client configuration, tool examples, measured results, limitations and demo steps.
- [x] Rehearse dependency installation, official dataset download, seed, build and tests from a clean copy. Check tracked files and history for common credential patterns.
- [x] Prepare the [judge walkthrough](README.md#judge-walkthrough) with the confirmation transaction, examples of when Genie asks versus acts, and a measured before-and-after failure.
