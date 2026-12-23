# Test report

## Verification

| Check | Result |
| --- | --- |
| `npm test` | 12 deterministic integration tests passed using Supertest, the real MCP SDK client over HTTP, and MongoDB. |
| `npm run build` | TypeScript and the Vite production build passed. |
| MCP Inspector CLI 0.18.0 | Listed all eight tools through authenticated Streamable HTTP on the local fixture API. |
| Headless Chromium smoke | Passed signup, profile editing, fixture-backed chat and tool activity, cart quantity changes, order review, confirmation, cancellation and a 390px viewport overflow check. The test primed one cart line through the commerce API and used scripted provider replies. |

The integration suite covers authentication and isolation, diet and Jain verification, allergen normalization and unknown metadata, budget and closed restaurants, untrusted restaurant descriptions, ETA, high-value approval, missing and expired confirmations, repricing, cart changes, replay, cross-user confirmation, concurrent duplicate prevention, multi-turn cart edits and approval, newly disclosed allergens, and tracking and cancellation.

## Failure and fix walkthrough

The first deterministic Genie run failed on “Add dosa.” MongoDB had serialized an absent preference budget as null. The agent converted null to zero when populating `maxBudget`, and the MCP input schema rejected the cart edit. The agent now omits absent budgets, sends a cap only when the stored value is numeric, and handles plain-text SDK validation errors without trying to parse them as JSON. The regression checks for successful streamed tool calls before inspecting the resulting cart.

During a later parallel run, the authentication test exceeded Vitest's five-second timeout while exercising several real bcrypt operations. The test now has a 20-second timeout. The hashing cost is unchanged.

The live Groq benchmark remains pending. See [evaluation report](EVALUATION_REPORT.md).
