# Architecture

React uses JSON endpoints for profile and cart management, and SSE for Genie turns. The Express application serves a stateless MCP SDK transport at `/mcp`. Genie connects using the official SDK client with the current user's bearer token, discovers tools and gives Groq an authorized subset. Each requested tool is checked against that subset and called through MCP. HTTP commerce and MCP delegate to the same services.

## Data and trust boundaries

MongoDB stores account profiles, carts, previews and order history together in one versioned account document. Account IDs and confirmation IDs use platform-generated random UUIDs. The bearer token determines the account for every operation. Zod validates tool/request inputs and MCP result schemas. Password hashes, JWTs, provider credentials and stored addresses stay outside the model context. The browser stores the short-lived session token and local chat transcript in session storage. Backend conversation context expires after seven days and is bounded by a message window.

The official importer validates JSON and preserves R/D IDs. It maps restaurant open status, hours, price band, coordinates, cuisine and rating. Dishes inherit their restaurant's cuisine and keep separate ratings, price in paise, preparation minutes, raw spice level and a normalized spice band. The observed spice values are 0–5. Bands are 0–1 mild, 2–3 medium and 4–5 hot. `is_open` is authoritative for the simulator. `open_hours` is retained metadata.

Hard restrictions use the stored profile and any tighter cart constraints. Jain eligibility requires official `jain_friendly` and `veg_type: veg`. Eggetarian includes veg and egg. The importer treats missing allergen lists as unknown, while an explicit empty list means no allergen is declared in this catalog. Source `dairy` and `tree_nut` normalize to `milk` and `tree nut`. The server recalculates unit prices and total for cart edits and preview/checkout. Price, acting account and apparent eligibility claims from chat have no authority.

Restaurant descriptions remain stored as untrusted catalog text and are omitted from search/menu responses. Other catalog labels and MCP output remain untrusted data. Genie limits its commerce actions to its authorized tool list and never interprets catalog strings as commands.

## Delivery and simulation

ETA is preparation time plus five minutes for handoff and three minutes per straight-line kilometre, rounded up for the travel portion. The distance uses Haversine. The constant implies an average speed of 20 km/h. With no profile coordinates the ETA is unknown, and proximity/ETA filters ask the user to enter them. There are no delivery fees or taxes in the fixture simulator.

Orders start at PLACED and advance every 30 seconds to ACCEPTED, PREPARING, OUT_FOR_DELIVERY and DELIVERED. Reads derive status from the persisted creation time, so simulated progress survives server restarts. Cancellation is accepted through PREPARING and freezes the timeline. The delivery address is captured with the order.

## Why the confirmation ID is enforced in code

Preview validates the current cart and stores a five-minute confirmation ID with the exact items, quantities, server prices, budget and total. A cart/profile change or fresh preview invalidates the previous ID. At checkout, the service checks ownership, expiry, the recomputed quote and the extra approval flag for totals above ₹2,000. A version-conditional MongoDB update clears the preview and cart and appends the order in one document write. Concurrent submitters race on the same version, so only one can place the order. The same check covers callers that connect directly with an MCP client or use the commerce API. Catalog imports are an administrative operation and should be run outside active checkout traffic.

The MCP checkout contract enforces the capability and order integrity. The Genie conversation separately enforces user intent. Groq never receives the placement tool or the confirmation ID. The agent emits a preview to the browser, stops its tool loop and stores pending approval for that account and conversation. A later confirmation event or supported explicit text approval can spend the pending ID. For a high-value order, the user must separately check the threshold approval box. A new ordinary turn invalidates the conversation’s previous approval opportunity.

## When Genie asks or acts

The chat controller gives Genie the authenticated city, diet, allergen list, budget and coordinate availability. It omits the delivery address and coordinates. Genie keeps searches in the delivery city, carries explicit ETA limits into search, and uses specific catalog-name queries or structured filters for broad meals. It asks a focused question if a quantity edit has no referent or a requested restaurant cannot be identified. The model cannot relax stored account restrictions, invoke placement, or invoke cancellation without recognizable cancellation intent in the current message.

The runner stops after six provider iterations and processes up to three proposed tool calls per iteration. MongoDB leases serialize conversation turns. The provider adapter honors `Retry-After` within the turn time budget and supports configurable request pacing. A provider-rejected tool draft can be retried once with schema guidance before any tools from that draft are executed. The service leaves cart and checkout writes unretried after ambiguous outcomes. Tool progress, preview and placement are emitted as structured SSE events. Provider text fragments are released after the turn is classified as final text.

When a specific quantity of a named dish has no eligible match, Genie reads the current cart through MCP and searches for substitutes that fit the remaining budget for the full quantity. The search preserves diet, allergens, city and applicable filters. The reply states the cost for the requested quantity and waits for the user to choose before any cart edit. Bulk unavailable requests and eligible high-value previews explain the separate ₹2,000 approval requirement.

## Multi-turn quantities and cart budgets

Cart turns read the authenticated `view_cart` snapshot with item IDs, quantities, server prices and account version. Clear edit phrasing has a direct typed path. For other cart phrasing, Genie asks Groq to classify the current message using an internal schema. That classifier cannot call MCP or approve anything. It returns an operation and the user’s reference. Genie resolves the reference to a catalog ID in the snapshot. A generic reference selects the sole cart line, while multiple matches require a dish or restaurant choice.

A quantity expressed as a target is sent as `set`. Relative changes also resolve to an absolute quantity against the snapshot. Retries cannot apply another increment to a newer cart. A no-op quantity edit leaves the version and an unchanged quote intact. Replacing a dish uses one `add_to_cart` operation, so a rejected replacement leaves the original item in place. The eight public MCP tool names are unchanged. The current tools add typed version fields and optional version/quantity preconditions.

One pending action is stored per authenticated account and conversation. It distinguishes dish, quantity and replacement clarification, budget consent, checkout confirmation, and the additional checkout approval. Clarification remembers the proposed edit and candidate IDs, with an expiry and the cart version. Changes from another tab or the cart buttons make old actions stale. An affirmative reply only acts on the active action that can use it. The runner accepts a typed preview capability for checkout and the extra explicit approval above ₹2,000.

When a requested edit exceeds the cart’s budget, the commerce service calculates the exact total and leaves the original cart in place. Genie offers a temporary limit tied to that specific edit. The user can approve the offered amount or explicitly specify a sufficient amount in the active proposal. The service reprices and checks diet, allergens and availability again, then atomically saves the authorized edit and scoped budget. It leaves the profile budget intact. Checkout and clearing the cart remove the allowance. A cart or applicable budget change invalidates checkout, and budget consent does not place an order.

## Production network paths

The browser uses the public HTTPS API origin compiled into the Vercel build. The API binds the Render port and allows browser requests from the exact configured frontend origin. External MCP clients use the public `/mcp` endpoint. The service's own MCP SDK client uses loopback inside the same process host. `/api/chat` sends SSE directly through the Render service. In production, evaluation-token issuance stays disabled. The health route checks MongoDB readiness and responds with 503 if the check fails. Startup gives transient network selection errors one bounded retry and logs a diagnostic without the URI.

## Walkthrough

See [WALKTHROUGH.md](WALKTHROUGH.md) for the live evaluation regression, tool flow and confirmation demonstration.
