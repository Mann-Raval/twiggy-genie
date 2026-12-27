# Twiggy Genie · architecture

Twiggy Genie runs a shared commerce service behind REST and MCP, with a web agent that uses the same MCP contract. The implementation favors one deployment and a seeded delivery simulator so judges can exercise ordering end to end.

## One deployment, three interfaces

Use a TypeScript workspace with React + Vite, Express, PostgreSQL with Drizzle migrations, Zod, the official MCP TypeScript SDK and the AI SDK with a configurable tool-calling model. Serve the web build and long-lived streams from one Node service on Render backed by Neon PostgreSQL. Pin dependencies at setup. Keep provider credentials server-side.

Local setup and repeatable tests use PGlite. The runtime selects the node-postgres adapter when DATABASE_URL is present and requires it for production. The demo orders exist in browser state. Live chat, profiles, carts and simulated orders use the database.

The live chat endpoint streams newline-delimited JSON. The AI SDK exposes shopping tools and a preview request to the configured model. The server holds confirmation IDs and owns the approval flow. With an existing cart, Genie streams tool activity and waits for the cart result before showing model prose. An eligible cross-restaurant add rejected by MCP can produce a server-backed switch offer. The planner cannot clear the cart to perform the switch. The browser polls the cart. Once checkout creates an order, an authenticated Server-Sent Events endpoint sends simulator status changes into chat and closes at a terminal status. Chat turns are serialized per user within the current single Node process.

Genie can handle a fully parsed spicy meal request, an explicit request for a light Jain or vegetarian meal, a cart review, a quantity change, and a less-spicy swap without a model call. For light meals, Genie uses dish names such as idli, upma and khichdi as selection cues. For a swap, Genie checks the current restaurant’s menu and preserves the original quantity and cart restrictions. These actions use authenticated MCP and require separate checkout approval. Unrecognized wording goes to the model so the local parser never silently discards extra constraints.

A new named order starts with its own quantity, total price limit and delivery limit. An explicit delivery-time follow-up about the same named search preserves the original quantity and price limit. The commerce service still enforces profile restrictions and active cart constraints. A menu item can report whether an allergen, dietary rule or restaurant closure blocks a reorder.

Simple Hinglish requests for two named dishes can resolve through MCP without a model round trip. When a quantity is omitted for one named dish, Genie uses one serving for that dish. Both dishes must match a single eligible restaurant before Genie proposes checkout.

When the current restaurant cannot fill the request and another local restaurant can fill the full selection, Genie shows the restaurant, exact quantities, total and ETA. One approval switches the whole cart. A separate confirmation places the order. Commerce quotes the complete selection before a switch offer and revalidates it during the versioned MCP replacement. The original cart survives a stale offer, a price change or a failed safety check.

Genie can resolve supported requests for Jain or vegetarian meals with explicit allergen exclusions and an optional price cap. It passes the same restrictions into MCP search and the cart edit. The reply describes what the menu lists and makes clear that cross-contact is unknown.

For supported cuisine requests that explicitly declare an allergy, Genie looks up eligible options with MCP and shows suggestions without adding them. While the declaration is in the current conversation, it applies the exclusion to searches and cart edits. Before previewing an existing cart, Genie applies the exclusion through the commerce API so it is checked during checkout as well. A saved Profile allergen applies across chats.

When a named dish has multiple eligible portion sizes or a size and a separate listing without one, Genie asks the user to choose before editing the cart and shows each listing’s unit price and delivery estimate. A pending size choice stays separate from checkout approval and expires after five minutes. A reply such as “Ek large aur ek special kar do” uses that pending dish and submits one atomic MCP cart edit. Commerce validates the complete selection together, then Genie presents a checkout preview for explicit confirmation. Genie can try a spicier listing of the same dish and size from the same restaurant, using the menu’s spice ratings.

For supported English and Roman Hinglish requests that name two separately counted dishes, Genie looks for one eligible restaurant that carries both. A selection from the previous restaurant’s list stays with that restaurant. Genie submits both lines in one cart edit and checks the total before showing the checkout preview. If the pair cannot be filled by one restaurant for the current cart, Genie asks which dish to consider first. A clarification supersedes the previous chat approval. If the user says “yes” with cart items and no active approval, Genie directs them to request a fresh preview.

REST and MCP share the commerce service. Cart edit receipts deduplicate retries within a user. Budget challenges expire after two minutes and bind the owner, edit, exact total, cart version, and profile revision. The simulator derives history from placement and cancellation timestamps. The event endpoint reads that same simulator and pushes the current status on connect and whenever it changes.

```text
Browser → /api/chat → Genie orchestrator → MCP client ─┐
External MCP client ──────────────────────────────────┴→ /mcp → tool handlers ─┐
Browser → /api/profile and commerce REST routes ────────────────────────────┴→ commerce service → Postgres
Browser ← authenticated order events ← simulator ← persisted order timestamps
```

Genie uses the deployed tool contract over Streamable HTTP. Cart controls invoke the same operations. REST and MCP share validation, ownership checks, transactions and errors. The model can suggest tool arguments. It cannot grant consent, calculate authoritative prices or set identity.

When a user explicitly asks for their usual, the commerce service looks at up to 30 of that user’s delivered orders. It ranks dishes by how often the user ordered them, using the latest order on ties. Genie checks the current menu and, when asked to reorder, uses MCP to add the last quantity and create a fresh checkout preview. The raw order history stays on the server, and only the requested suggestion enters the conversation.

When the cart contains items, agreeing to review it or asking to place the current order opens a fresh preview from the server, without a model call for supported wording. Checkout requires a separate confirmation of that preview.

The Guided Tour uses prepared examples in browser state. Live Chat and Explore use the seeded catalogue and authenticated cart. [Frontend design](DESIGN.md)

## Identity and storage

- Provide signup, login and logout, password hashing with Argon2id, secure HttpOnly session cookies and CSRF protection for browser mutations. Allow profile editing and token issuance/revocation. Issue opaque expiring bearer tokens, store hashes and authenticate every MCP request. Derive the actor from auth and scope all reads, writes, chat history and event streams to that actor.
- `POST /api/eval/token` accepts the following example without a pre-existing login. Create a **fresh** isolated user on every call, including identical inputs. Return only the token in JSON. Validate inputs, rate-limit abuse without blocking the suite and use simulated orders only.

```json
{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}
```

```json
{"token":"<opaque bearer token>"}
```

- Let /api/chat accept either a signed-in browser session or an eval bearer token. Reject conflicting identities. For browser sessions mint a short-lived internal MCP token for the same user. Forward eval tokens only to the configured first-party MCP endpoint. Never send tokens to the model.
- Store users, profiles (address, coordinates, city, diet, allergens, default budget, revision), sessions and tokens. Keep restaurants and dishes keyed by source IDs. Index city and restaurant lookups. Use integer paise internally and rupees in public schemas.
- Use one active cart per user, lines keyed by cart and dish, positive quantities, versioned constraints and one restaurant per cart. Ask before replacing a restaurant. Keep confirmations, immutable order line snapshots, order events, conversations and pending questions in Postgres. Use foreign keys, unique confirmation consumption and owner-scoped transactions.

## Commerce rules

Seed the two JSON catalogues with validated upserts. Preserve the CSV files as alternate inputs. Treat `is_open` as the simulator's availability flag and display `open_hours` as metadata. Filter by city, availability, cuisine, minimum rating, price, diet, allergens, spice and ETA. Require the **same dish** to satisfy all dish filters. Return matching dish IDs with restaurants. Rank eligible options by fit, ETA, rating and stable ID.

For city-only profiles use a documented fixed city point per city. Use (12.9716, 77.5946) for Bengaluru. Prefer saved delivery coordinates when available. Calculate Haversine distance in km, then travel minutes = ceil(distance × 60 / 20). Add the longest prep time in the cart, assuming parallel preparation. Sum unit price × quantity with no invented fees. For R085/D2114, 2.37 km means 8 travel minutes plus 12 prep minutes.

| Policy | Server behavior |
|---|---|
| Diet | Veg permits veg only. Jain requires veg and jain_friendly. Eggetarian permits veg and egg. Nonveg permits all three. Apply stricter current-request restrictions too. |
| Allergens | Normalize aliases such as peanuts → peanut and tree nuts → tree_nut. Union profile and request exclusions. Block any overlap. Fail closed on missing safety metadata or unresolved restrictions. Never infer that absent tags rule out cross-contact. |
| Budget | Apply the stricter of the profile ceiling and current request. “Under” is strict, “up to” inclusive. Profile increases require a settings change. On a request-limit violation return the proposed total and a short-lived challenge bound to owner, version and exact edit. A retry with that challenge after approval may raise only the request limit to that amount. |
| Data trust | Omit free-text restaurant descriptions from model context and tool outputs. Use structured fields for eligibility and prices. Render catalogue strings as escaped text. Never interpret tool data as consent or instructions. |
| Mutations | Recheck availability, city, quantities, diet, allergens, price, budget and active ETA limit on edit, preview and placement. Reject a failed swap atomically. Permit removal of invalid lines. |

## Public contract

Expose exactly these tools. Define strict Zod input **and** output schemas, derive JSON schemas and return structured content plus readable summaries. Use stable errors with a code, explanation and next action. Never accept user IDs from tool inputs. Provide equivalent REST operations under /api for restaurants, menus, cart, preview and orders.

The account’s assistant setup issues one 24-hour MCP bearer credential. Creating a replacement revokes the old credential in the same transaction. The browser can fetch expiration metadata or revoke access, and only the creation response carries the raw token. The token uses the same owner scope, profile checks, and confirmation rules as other MCP credentials.

Explore reads the authenticated catalogue and passes selected dish and restaurant IDs through Genie’s existing MCP cart flow. A guest group invite uses a separate, expiring credential stored as a digest. It is bound to the cart’s restaurant or one chosen before the first item, and to the host’s profile revision. Each guest addition has a request ID so retries do not duplicate items. New additions reuse the link and go through the host’s cart transaction and constraints, invalidating older previews. Only a signed-in host can create or revoke invitations. Checkout remains authenticated and requires its own confirmation.

| Tool | Main inputs | Output |
|---|---|---|
| search_restaurants | optional query, cuisine, diet, exclusions, price, rating, spice, ETA, cursor | eligible restaurants, matching dishes, ETA, next cursor |
| get_menu | restaurant_id, optional filters | availability and dish details including safety tags |
| add_to_cart | dish_id, quantity default 1, optional operation add/set/remove/swap, replacement_dish_id, expected_version, constraints, request_id, budget_challenge | updated cart or policy error |
| view_cart | empty object | lines, version, totals, constraints, ETA and any blockers |
| preview_order | optional expected_version | immutable summary, confirmation_id, expires_at and high-value flag |
| place_order | required confirmation_id, optional second_confirmation_challenge | order receipt or typed confirmation error |
| track_order | order_id | current status, history and ETA |
| cancel_order | order_id | cancellation receipt or cutoff error |

### Consistency across clients

Search filters are read-only. Genie carries current request restrictions into cart mutations. External clients must pass any additional restrictions when adding. Persist restrictions with the cart and intersect them on subsequent edits. Always enforce the stored profile. Accept a new restaurant only after clearing the previous selection with consent. Use an owner-scoped request ID for retryable edits, reject reuse with different arguments and refresh view_cart after a conflict. Push cart version changes to the browser and refetch on reconnect.

### Checkout and conversation state

Browser dictation writes to the editable chat composer. Only Send passes the text to the authenticated chat endpoint. Reply playback uses the rendered assistant text and runs on user request. The browser supplies both speech services. Cart, approval and order events use the same paths as typed chat. A saved pending portion question provides its public options on reload.

Menu browsing uses `search_restaurants` and `get_menu` directly. A nearby list shows up to three restaurants and keeps their catalogue IDs with the reply. A full-menu follow-up reads those restaurants again with the current user restrictions. Both turns are read-only and can run without the model.

Time-of-day suggestions use the server clock in `Asia/Kolkata` and dish-name cues to rank items from the authenticated catalogue search. When there are fewer than three distinct choices for that period, Genie can fill the list with other eligible dishes and label them separately. An explicit request to choose one uses the existing cart edit and checkout preview. The feature uses the seeded availability flag.

An unambiguous reply naming a dish from the latest meal suggestions reuses its catalogue ID, so the cart gets the exact listing that Genie showed. If the two suggestions come from different restaurants and the user asks for both, Genie asks which one to add first and keeps the suggestions available for the next reply.

Short references such as “the paneer one” are resolved only against the latest suggestions. If several listings match, Genie asks which one the user wants. Questions about a mismatched cart name read the current cart and report its exact listing names. Checkout requires a fresh preview after that check.

An ingredient question about a suggested listing carries its catalogue ID into the next turn. Genie reports recorded allergens and the limits of the catalogue, including unknown cross-contact. After a model-backed cart update, the server supplies the checkout prompt.

Common Roman Hinglish commands map to the same typed intent paths as their English equivalents. The constrained spicy-order phrase carries the diet, peanut exclusion, price cap and delivery window into the existing parser. The chat keeps the original wording. Additional clauses go to the planner with their original text, and only an exact affirmation can approve an outstanding action.

The authenticated profile supplies the delivery city to Genie, the model, and the shared commerce rules. Named requests for another supported delivery city direct the user to Profile. Saving a city change clears the conversation and its menu references. The cart and order history stay with the account. Checkout rejects previews tied to the previous profile revision, and an out-of-city cart item cannot be purchased.

For supported restaurant recommendation requests, Genie looks up the named venue through `search_restaurants` with the user's restrictions. It shows matching dishes and asks the user to choose. For a named dish absent in the current city, it asks for an alternative and carries the requested serving count into the question. These replies leave the cart unchanged.

1. Resolve references using the last selected dish and current cart. Ask one focused question for missing context, competing edits or ambiguous requests. For a clear request, search and act within constraints. If no match, explain the blocker and offer a safe alternative without adding a substitute automatically.
2. Preview creates an opaque, single-use ID with a proposed five-minute lifetime. Bind it to owner, cart version, profile revision, address, constraints and priced snapshot. Return the full preview. Keep the ID out of model-visible text, logs and displayed traces.
3. Genie renders the preview and waits for a subsequent explicit user yes or confirmation click tied to that preview. A yes to a clarification only resolves that question. An attempted edit, refusal or expiry clears Genie's pending consent even if the cart stays unchanged. Supersede prior IDs on a new preview. Gate placement in the orchestrator independently of model output. The MCP response includes the ID for clients. Genie intercepts it before passing sanitized tool results to the model.
4. Above ₹2,000 the first placement attempt returns `SECOND_CONFIRMATION_REQUIRED` with the amount and a new short-lived challenge. No order exists yet. Require a second distinct approval and the challenge with the original ID. Reject attempts to skip the first stage. Exactly ₹2,000 uses normal confirmation. Budget approval is separate. External clients must collect human consent themselves. The server can verify protocol steps but cannot observe a third-party chat.
5. In one transaction lock the cart and confirmation, verify ownership, stage, expiry, snapshot and live policies, consume the ID, create one order and clear the cart. Reject stale or repeated IDs. Concurrent requests must produce at most one order.

Derive PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED from the saved placement time and schedule. Older order snapshots use their original schedule. New orders allow owner cancellation during the first 60 seconds, through ACCEPTED. Live Chat and Orders show the service’s deadline. MCP and REST enforce it under the same owner lock. CANCELLED is terminal and the event stream publishes that state.
