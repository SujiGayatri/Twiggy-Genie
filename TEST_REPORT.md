# Test report

## Earlier submission verification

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

## Cart orchestration regression

The final serial run passed 41 tests across five files. TypeScript and the Vite production build passed. The integration suite verified the existing eight typed MCP tools and exercised checkout and cart edits over Streamable HTTP with isolated MongoDB. A parallel run hit the default Vitest deadline in the multi-turn clarification test. The test now has a 20-second deadline for its sequence of real HTTP and MCP calls.

The reported browser failure began when “the item in my cart” was matched as a product name. The single candidate was shown as a question, and the runner did not retain the intended SET operation. Its affirmative handler was tied to checkout, so follow-ups could fall through to a Groq tool loop with access to cart mutations. The pre-fix live tool trace also showed Groq requesting SET against the same dish with a tool-level budget cap. That cap could only tighten the existing account budget. The trace did not reproduce every model choice in the reported conversation, including the reported extra-unit ADD.

The corrected live Chromium run logged in, obtained Royal Corner 4's Paneer Biryani (D0079) from the official catalog through Groq and MCP, and clicked its recommendation card. The table shows the subsequent browser transcript with ancillary wording omitted.

| User message | Before, as reported in manual testing | After, verified in Chromium |
| --- | --- | --- |
| Make the item in my cart two servings. | “Which cart item did you mean: Paneer Biryani from Royal Corner 4?” | “This cart would cost ₹572.00, above the applicable ₹300.00 budget.” Genie requested approval for ₹572 and left the cart unchanged. |
| yes | “There is no active order preview. Ask me to preview your cart first.” | “Approved ₹572 for this cart. It now has 2 × Paneer Biryani, subtotal ₹572.” |
| go for it | “Adding two servings of Paneer Biryani would cost ₹858.” | “There is no pending cart change or active order preview to approve.” |
| Make the item in my cart one servings. | Genie asked which item again. | “Your cart now has 1 × Paneer Biryani. Subtotal ₹286.” |
| yeahh | Genie calculated ₹572. | “There is no pending cart change or active order preview to approve.” |
| increase the budget and add it | Genie asked for the dish and quantity. | Genie proposed two servings for ₹572 and asked for temporary budget approval. |
| increase it to 600 | Genie said the ₹300 budget could not be increased. | “Approved ₹600 for this cart. It now has 2 × Paneer Biryani, subtotal ₹572.” |

The ₹600 allowance survived refresh. The preview displayed ₹572, and the order history remained empty until the separate Place order action. Checkout reset the cart budget to the ₹300 profile limit. In a new conversation, the shorter two-turn acceptance path also moved directly from one serving to two at ₹572 after “increase it to 600,” without creating another order.

The generalized browser suite passed with live Groq `openai/gpt-oss-120b` while the configured `openai/gpt-oss-20b` model was rate-limited. It used the same application, official catalog, authenticated UI and real MCP transport. The earlier exact Paneer Biryani regression used the configured 20B model.

| City | Official browser selections | Observed result |
| --- | --- | --- |
| Hyderabad | D0079 Paneer Biryani | “I'd prefer it with a total of three portions” returned “Your cart now has 3 × Paneer Biryani. Subtotal ₹858.” Setting it to three again kept that subtotal. A manual quantity change invalidated the subsequent ₹1,144 proposal, and “go ahead” asked for a fresh edit. |
| Bengaluru | D0009 Rava Upma (Regular), D0153 Fruit Custard | “Make it two” and “sure” left both dishes untouched until “Rava Upma from Chaat Hub 1.” Genie set just that line to two for a ₹604 subtotal, then decremented it to one for ₹376. Authenticated browser requests for a peanut-listed dish and an egg dish each received HTTP 422 `UNSAFE_DISH`. |
| Mumbai | D0336 Paneer Tikka Salad (Large), D0346 Millet Khichdi (Large) | “Yeahh” approved the ₹2,180 cart limit. The preview still gated Place order on the separate high-value checkbox. After checkout, a refresh and new chat, “Could you adjust the quantity of this to two servings?” set Millet Khichdi to two for ₹436. |
