# Architecture

React uses JSON endpoints for profile and cart management, and SSE for Genie turns. The Express application serves a stateless MCP SDK transport at `/mcp`. Genie connects using the official SDK client with the current user's bearer token, discovers tools and gives Groq an authorized subset. Each requested tool is checked against that subset and called through MCP. HTTP commerce and MCP delegate to the same services.

## Data and trust boundaries

MongoDB stores account profiles, carts, previews and order history together in one versioned account document. Account IDs and confirmation IDs use platform-generated random UUIDs. The bearer token determines the account for every operation. Zod validates tool/request inputs and MCP result schemas. Password hashes, JWTs, provider credentials and delivery addresses are kept out of model messages. The browser stores the short-lived session token and local chat transcript in session storage. Backend conversation context expires after seven days and is bounded by a message window.

Catalog rows use stable IDs and a provisional demo import contract. A dish has a restaurant ID, price in integer paise, diet kind, explicit Jain verification, allergen list or unknown marker, spice, prep time and availability. Restaurant metadata includes a city, location, open flag, cuisines and rating. Descriptions can be stored as catalog text. Search/menu results omit them before data reaches Genie. Other catalog labels and MCP output remain untrusted content. The application never interprets catalog strings as commands.

Hard restrictions use the stored profile and any tighter cart constraints. Diet fields are intersected. Ingredient fields are normalized, and a dish with unknown allergen information is ineligible. The official data dictionary is required to confirm the source mapping and expand the source's allergen vocabulary. The server recalculates unit prices and total for all cart edits and at preview/checkout. Price, acting account and apparent eligibility claims from chat have no authority.

## Delivery and simulation

ETA is preparation time plus five minutes for handoff and three minutes per straight-line kilometre, rounded up for the travel portion. The distance uses Haversine. The constant implies an average speed of 20 km/h. With no profile coordinates the ETA is unknown, and proximity/ETA filters ask the user to enter them. There are no delivery fees or taxes in the fixture simulator.

Orders start at PLACED and advance every 30 seconds to ACCEPTED, PREPARING, OUT_FOR_DELIVERY and DELIVERED. Reads derive status from the persisted creation time, so simulated progress survives server restarts. Cancellation is accepted through PREPARING and freezes the timeline. The delivery address is captured with the order.

## Why the confirmation ID is enforced in code

Preview validates the current cart and stores a five-minute confirmation ID with the exact items, quantities, server prices, budget and total. A cart/profile change or fresh preview invalidates the previous ID. At checkout, the service checks ownership, expiry, the recomputed quote and the extra approval flag for totals above ₹2,000. A version-conditional MongoDB update clears the preview and cart and appends the order in one document write. Concurrent submitters race on the same version, so only one can place the order. The same check covers callers that connect directly with an MCP client or use the commerce API. Catalog imports are an administrative operation and should be run outside active checkout traffic.

The MCP checkout contract enforces the capability and order integrity. The Genie conversation separately enforces user intent. Groq never receives the placement tool or the confirmation ID. The agent emits a preview to the browser, stops its tool loop and stores pending approval for that account and conversation. A later confirmation event or supported explicit text approval can spend the pending ID. For a high-value order, the user must separately check the threshold approval box. A new ordinary turn invalidates the conversation’s previous approval opportunity.

## When Genie asks or acts

The agent gathers relevant preference hints from the user's message and preserves tighter restrictions across turns. The registered tool schemas and prompt tell the model to use tool data for decisions and ask one focused question when a required choice is ambiguous. MCP returns a specific error if a necessary location or safe catalog field is missing. The model cannot relax stored account restrictions, invoke placement, or invoke cancellation without recognizable cancellation intent in the current message.

The runner stops after six provider iterations and processes up to three proposed tool calls per iteration. MongoDB leases serialize turns within a conversation. Provider throttling and transient server responses get one bounded retry. Cart and checkout writes are never retried automatically after an ambiguous failure. Tool progress, preview and placement are emitted as structured SSE events. Provider text fragments are released once the turn is classified as a final text response, keeping speculative tool-turn commentary out of the chat.

## Walkthrough

Use the real MCP test to demonstrate authenticated tool discovery, follow the mocked-provider chat test through a two-serving cart edit and show the two concurrent checkout requests. The integration regression and its fix are recorded in the test report. A live evaluation failure can be added once the official intent suite and Groq access are available.
