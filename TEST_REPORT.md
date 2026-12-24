# Test report

## Verification

| Check | Result |
| --- | --- |
| `npm test` | 21 tests passed across three files. Integration tests use Supertest, the real MCP SDK client over HTTP, and isolated MongoDB. The Groq and database startup tests use controlled responses. |
| `npm run build` | TypeScript and the Vite production build passed. |
| MCP Inspector CLI 0.18.0 | Prior fixture check listed all eight tools. The current official-catalog SDK run called the tools end to end. |
| Official MCP checkout | Verified eight typed tools, two isolated evaluation tokens, official R001/D0001 menu and cart, ₹2,401 approval, cross-user rejection, one successful concurrent checkout, tracking and cancellation. |
| Dataset parity and repeated seed | All fields and IDs matched the official CSV and JSON copies. First seed retired 4 demo restaurants and 12 demo dishes. The second retired zero. Both verified 120 official restaurants and 3,000 official dishes. |
| Live Chromium smoke at `c6937dc` | Passed signup, login, profile setup, real Groq/MCP add and multi-turn quantity edit for D0001, chat preview, explicit confirmation, order timeline, cancellation and a 390px overflow check. |
| Submission-readiness contract | Verified exact production-shaped CORS, MCP origin rejection, production API with evaluation issuance disabled, and healthy/unavailable readiness responses. |
| Vercel build configuration | A production-shaped build rejected a localhost URL and a second build embedded the explicit HTTPS API origin. |
| Atlas connectivity | SRV resolved three records and three fresh local authenticated ping probes passed. Tests also verified one retry for a selection timeout and a sanitized failure for invalid credentials. |

The integration suite covers authentication and isolation, diet and Jain verification, allergen normalization and unknown metadata, budget and closed restaurants, untrusted restaurant descriptions, ETA, high-value approval, missing and expired confirmations, repricing, cart changes, replay, cross-user confirmation, concurrent duplicate prevention, multi-turn cart edits and approval, newly disclosed allergens, and tracking and cancellation.

The submission audit verified the eight SDK tools and their typed schemas, fresh evaluation users and account isolation, and correct approval handling in the real Genie SSE route. New tests cover full-quantity alternatives with zero cart changes, separate approval on a high-value quote and the bulk explanation when the provider returns only text.

The credential audit compared configured secret values and common key, URI, token and private-key patterns against project source and reachable Git history. It found no matching credentials. The local `.env` remained ignored. Public Render/Vercel endpoints and outbound connectivity from Render require authorized deployment to verify.

## Failure and fix walkthrough

The first deterministic Genie run failed on “Add dosa.” MongoDB had serialized an absent preference budget as null. The agent converted null to zero when populating `maxBudget`, and the MCP input schema rejected the cart edit. The agent now omits absent budgets, sends a cap only when the stored value is numeric, and handles plain-text SDK validation errors without trying to parse them as JSON. The regression checks for successful streamed tool calls before inspecting the resulting cart.

During a later parallel run, the authentication test exceeded Vitest's five-second timeout while exercising several real bcrypt operations. The test now has a 20-second timeout. The hashing cost is unchanged.

In the first official browser smoke, Groq added the dish and changed its quantity, but the follow-up preview did not render. The current agent handles an unambiguous chat preview request through the authenticated MCP preview tool. The browser rerun displayed the ₹686 quote for two servings, confirmed it via the UI and tracked and cancelled the resulting simulated order.

See [evaluation report](EVALUATION_REPORT.md) for checks against the live Groq model.
