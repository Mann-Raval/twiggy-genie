# Twiggy Genie · the neighbourhood order slip

The welcome screen layers an original ImageGen food platter over a separate background ring. CSS perspective and scroll-driven transforms create depth. Buttons lift briefly on pointer hover and settle on press. The delivery timeline highlights the current step when its server event arrives. Reduced motion turns off the optional transforms.

Motion references are [21st.dev Container Scroll Animation](https://preview.21st.dev/%40manuarora700/components/container-scroll-animation) and [OriginKit Flare Carousel](https://www.originkit.dev/components/flare-carousel). The project uses its own CSS and React implementation.

The account dialog uses a green photo panel and a focused form, inspired by [21st.dev Split Login](https://21st.dev/%40mohammadshehadeh/components/login-03). The light and dark themes follow the device preference until the user makes a choice. Checkout feeds an itemized simulated receipt from a green thermal printer, inspired by the supplied component. The paper can be detached with the pull handle or keyboard-accessible button and the animation can be replayed. These controls do not change the saved order. Reduced motion removes the effects, and the browser print layout contains only the receipt.

The current welcome and account screens use `src/assets/twiggy-platter.webp`, an original ImageGen cutout of a mixed Indian platter with vegetable biryani, dal makhani, idli, chutney, and gulab jamun. The illustration represents the range of dishes and does not show a specific menu item. Three sample orders now use separate names, prices, ETAs, and receipts. The browser tab uses our plum bowl-and-sparkle favicon in `public/twiggy.svg`.

Live Chat renders Genie’s Markdown paragraphs, lists and emphasis while streaming and after a reload. Assistant replies use an allowlist of text elements. Raw HTML, clickable links and embedded media are excluded. User messages display as plain text.

Live Chat keeps the current conversation and cart together. A just-placed order gets a compact status link. The Orders page shows the selected order’s delivery timeline and printable receipt alongside the order history. New chat clears the conversation after confirmation. Use the remove button beside a dish or confirm Clear cart in either the desktop cart or mobile cart sheet. Both edits discard the pending checkout preview and preserve order history.

The conversation scrolls inside its own panel, with the composer and actions below it. New replies follow the latest message while the reader is at the bottom. When the reader scrolls up, Latest reply returns them to the bottom. The order slip shows saved profile constraints and supports direct quantity changes. These changes use the same approval flow as a spoken cart edit.

The live composer always offers Order my usual as an editable draft. Genie checks delivered orders when the message is sent. Named sample dishes belong to the guided tour. Secondary actions share an outlined button style across chat, Explore, Orders, and dialogs. Navigation actions keep their link semantics.

The signed-in header links directly to Live Chat, Guided Tour, Explore, and Orders on each of those pages. The current page is marked in the header. On smaller screens the navigation has a row of its own. Latest reply sits alongside the composer shortcuts so it leaves the transcript readable.

Invite friends is available in both the empty and filled cart. In an empty cart the host chooses a restaurant first. Guests see the shared total, quantities already in the cart, and a clear reason when a dish cannot be added again.

Clicking or tapping the backdrop dismisses the top dialog. The close button and Escape remain available, with dismissal paused while a guarded action is in progress.

Below 1024 px, the guided tour scrolls as one page. The order slip button and composer follow the examples or the current order step in the page flow.

> Create an isolated editorial food photograph asset for an Indian food ordering web app. A crisp, golden rolled masala dosa and three small steel katoris of coconut chutney, tomato chutney and sambar on a muted deep green ceramic plate, a few curry leaves. Three-quarter top-down perspective, entire plate centered and fully visible, soft natural sidelight, crisp delicious texture, refined warm tones. Single object cutout with genuinely transparent background and little padding, no table, typography, people, border or watermark. Portrait-ish square composition.

The first screen should feel like ordering a favourite meal at a local counter. Give the food the biggest illustration, the conversation the most space and the price the clearest type. Let the order slip become the receipt after checkout.

## First screen to build in Phase 1A

Use the real R085/D2114 example and a clearly labelled development fixture. Make one responsive screen with empty, matched, blocked edit, preview and placed states. Review it before styling the rest of the app.

| Area | What the user sees |
|---|---|
| Header | A custom lowercase Twiggy wordmark with a two-leaf sprout on the i, a changeable delivery locality and a profile button. Show city only when no address is saved. |
| Empty chat | “What sounds good?” above a hand-drawn dosa, chutney bowls and a curling line of steam. One editable sample request. The composer is immediately usable. |
| Match | “This one fits all four.” followed by Mysore Masala Dosa (Regular), Sweet Corner 85, ₹272 and 20 min. Show the evidence together — veg, spice 4/5, ₹28 below the limit and “No peanut listed”. Include a short cross-contact caveat. Only use this copy when the returned facts support it. |
| Tool activity | One expandable line such as “Found 4 matches” using the actual result count. Inside, pair human labels with tool names, filters, elapsed time and status. Keep system prompts, internal reasoning, IDs used for approval and raw payloads out. |
| Order slip | A narrow paper panel with a perforated edge, quantity stepper, aligned rupee amounts, delivery estimate and one clear total. Changes reflect the last server response. An empty slip explains where meals will appear. |
| Composer | A growing text field, visible send button and a short line of active preferences. Let people edit preferences deliberately. Never turn a safety restriction off with a stray tap. |

At 1024 px and above use a centred 1200 px maximum layout, flexible conversation column, 32 px gap and 344 px sticky slip. Below that, use one column with a compact cart bar above the composer and an accessible bottom sheet. Restore focus on dismissal. Keep the complete order preview in chat at every size. Reserve space for the keyboard and bottom safe area.

## Visual language

- Use **rice paper** #FFF9EE for the canvas, **aubergine** #301B30 for ink, **saffron** #FFB627 with dark text for primary actions, **leaf** #176044 for positive checks and **chilli** #A02C24 for blockers. Use a dark outline for keyboard focus. Pair status colors with words and icons.
- Try Fraunces for short food headings and DM Sans for conversation and controls. Use a system fallback, verify ₹ rendering and use tabular numerals for money. Start with 16 px body type, 24 px dish titles and a fluid 32–48 px welcome line. Keep the receipt readable at 200% zoom.
- Make original SVG illustrations using the same uneven ink line and two flat fills. Start with a dosa and thali. Use a simple plate for unknown dishes. The dataset has no photos. Keep decorative illustrations out of the accessibility tree.
- Use generous whitespace and thin rules. Reserve paper texture and the torn edge for the slip. Avoid dashboard tiles, glossy gradients, floating sparkles, decorative metric badges and a full-screen marketing intro.

## Reference shortlist

| Reference | Adopt | Leave out |
|---|---|---|
| [21st.dev textarea examples](https://preview.21st.dev/community/components/s/textarea) and [ReUI textarea](https://docs.21st.dev/%40sean0205/components/textarea) | Study growing composer layouts and focus, disabled and read-only states. Build a native textarea that grows to five lines. Enter sends, Shift+Enter adds a line and IME composition never sends. | Unused attachment controls, model selectors and third-party branding |
| [OriginKit Dye Swirl Button](https://www.originkit.dev/components/tincture-slosh) | Borrow the idea of motion settling after interaction. Draw a small original chutney swirl on the send icon when a message is accepted. | Fluid simulation, moving text and hover-dependent actions |

Use these as visual references. [OriginKit describes redistribution restrictions](https://www.originkit.dev/docs/account-billing). Keep the implementation original for the public repo. For any future reused component or font, check its own terms, preserve required notices and record source and dependencies. No external component is required to run checkout.

## Motion with a purpose

Use CSS transitions and small inline SVGs first. Add a React motion library only if the receipt transition needs coordinated layout animation. Share timings through CSS custom properties.

| Trigger | Response | Duration |
|---|---|---|
| Message accepted | Swirl draws once and settles. Keep send label stable. | 180 ms |
| Results ready | Reveal the recommendation with opacity and a 6 px rise. Never animate each streamed character. | 180 ms |
| Edit accepted | Briefly tint the changed row and replace the total immediately. Announce the new total once. | 220 ms |
| Edit blocked | Keep the old total. Show the proposed amount inline with the reason and next action. | Immediate |
| Placement receipt received | Stamp “Placed” on the slip once and reveal the tracking line. Advance only on server events. | 260 ms |

Reduced motion removes movement and delays. Retain labels, progress and focus. No looping background effects or celebratory animation before a receipt exists.

## Approval states

Only the latest pending question is actionable. Keep one primary action in chat. The cart panel can jump to it. Disable obsolete controls and prevent repeat submission while waiting.

| State | Example action | Result |
|---|---|---|
| Quantity exceeds request | “Raise limit to ₹544 and update cart” | Update quantity after approval and request a fresh preview. No placement. |
| Quantity exceeds profile | “Review budget settings” | Open settings. No automatic edit or placement. |
| Preview | “Yes, place order · ₹272” | Submit this preview once. Above ₹2,000 use “Review ₹2,176 order” and show that another approval follows. |
| Second approval | “Yes, confirm ₹2,176” | Submit the second challenge for the same preview. |
| Stale or expired | “Refresh preview” | Fetch the current cart and present a new summary. |
| Connection lost during placement | “Check order status” | Reconcile the pending request against the user’s order history before allowing another placement. |

## Visual review before release

- Capture 360 × 800, 768 × 1024 and 1440 × 900 views. Check long restaurant names, multi-line input, large totals, empty results and mobile keyboard overlap.
- Exercise signup, login, address and diet settings, allergy conflict, edit, confirmation, cancellation and tracking with keyboard and touch. Target 44 px controls, clearly visible focus and at least 4.5:1 contrast for normal text.
- Compare the displayed cart and trace with actual tool responses. Test reduced motion, slow streaming, a second client editing the cart, reconnects and a rejected checkout. Never move focus or scroll away from someone reading an earlier message.
