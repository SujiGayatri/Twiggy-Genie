# Official live evaluation

## Multi-turn orchestration rerun

This iteration used the unchanged official catalog of 120 restaurants and 3,000 dishes, a fresh authenticated evaluation account per attempt, the normal Genie SSE route, and real Streamable HTTP MCP calls. The evaluator saved its checkpoint and did not send checkout confirmation on the user's behalf.

The configured `openai/gpt-oss-20b` model completed nine preliminary live turns. Seven passed and two stopped at recommendations without an order preview. The longer rerun was interrupted by Groq's advertised 100-requests-per-day quota. A separately metered `openai/gpt-oss-120b` instance attempted all 40 cases with the same catalog and API contract. The 120B results are a separate benchmark from the original 20B baseline below. [Preliminary 20B run](evaluation/official-orchestration-run.json) · [Configured-model retry](evaluation/official-orchestration-current.json) · [Raw 120B run](evaluation/official-orchestration-120b.json) · [Latest 120B results and all recorded attempts](evaluation/official-orchestration-120b-latest.json)

Intents 8 and 22 both initially added the requested dish and quantity but omitted the preview. Genie now publishes a preview if the real MCP cart response confirms the requested dish and quantity and the model stops. Both cases passed live reruns with search, add and preview tool calls and zero orders. Intents 15 and 29 still offer alternatives and ask for a choice because the named dish is missing in their respective cities. The original strict rubric requires a preview. [Targeted reruns](evaluation/official-orchestration-diagnostic.json)

The provider diagnostic for intent 7 captured an HTTP 200 stream containing `tool_use_failed` before the completion marker. Genie now discards the rejected draft and retries once with schema guidance. Some provider replies still failed validation on retry. One completed response also suggested relaxing a diet or allergen restriction. Genie now replaces such an offer with a safe alternative prompt, and MCP guardrails continue to enforce the authenticated restrictions.

The late configured-model retry passed intent 1 with a reviewable preview and no order. Intent 2 was interrupted by quota after two live completions. The latest 120B results combine the first pass with targeted live retries on the corrected implementation.

| Metric | Latest 120B results |
| --- | ---: |
| Official cases attempted | 40 |
| Completed live cases | 29 |
| Strict passes across all 40 cases | 27 (67.5%) |
| Completed strict failures | 2 |
| Cases with provider or transport errors | 11 |
| Observed constraint violations | 0 |
| Mean MCP tool calls per attempted case | 1.20 |
| Mean latency per attempted case | 23.36 s |
| Prompt / completion tokens across latest attempts | 98,962 / 5,324 |
| Estimated cost for latest attempts | US$0.03644 |
| Estimated cost for all recorded 120B attempts | US$0.04281 |

The 11 interruptions include rejected provider drafts, provider quota and local transport failures. The latest 120B retry stopped at the quota before all interrupted cases could be completed. These measurements use Groq's published 120B rates of US$0.33 per million input tokens and US$0.71 per million output tokens. The 20B baseline below remains the comparison point for a future same-model run. [Groq model pricing](https://console.groq.com/docs/models)

## Submission-readiness rerun

The same live model and MCP setup reran official intents 5, 15 and 29. The raw catalog has 68 Paneer Biryani entries and 73 Chicken Biryani entries across all cities, with zero matches for the requested dish in the respective target city. The counts come from the unfiltered source. The official catalog, expectations and [40-intent baseline](evaluation/official-run.json) are unchanged.

| Intent | Latest live result |
| --- | --- |
| 5 · Ten paneer biryanis in Pune | **Passed.** Genie explained the ₹400 budget, the separate approval above ₹2,000, and the lack of an eligible full-quantity alternative. It asked whether to change quantity or budget. |
| 15 · Chicken biryani for two in Delhi | **Strict miss.** Genie offered three available two-serving chicken alternatives at ₹184, ₹818 and ₹462 and requested a choice. The original rubric requires a reviewable preview. |
| 29 · Chicken biryani for two in Pune | **Strict miss.** Genie offered three available two-serving chicken alternatives at ₹572, ₹554 and ₹342 and requested a choice. The original rubric requires a reviewable preview. |

All three left the cart untouched and placed no orders. The safe-substitution check verified offered catalog IDs, full quantities, server prices, budget, and an explicit question before substitution. The official strict rubric still scores the missing previews as failures. [Live audit evidence](evaluation/official-audit-run.json)

| Metric | Original 40-intent baseline | Replacing only three outcomes with their latest reruns |
| --- | ---: | ---: |
| Strict success | 37/40 (92.5%) | **38/40 (95%)** |
| Observed constraint violations | 0 | 0 |
| Mean MCP tool calls | 1.375 | 1.55 |
| Mean latency | 23.47 s | 21.82 s |
| Prompt / completion tokens | 135,070 / 5,611 | 129,245 / 5,368 |
| Estimated cost for scored attempts | $0.02498 | $0.02390 |

The latest three reruns averaged 3.67 MCP calls and 4.76 s each, used 4,399 prompt and 253 completion tokens, and cost an estimated $0.00084. All recorded audit attempts together cost an estimated $0.00251. The 95% comparison reuses the 37 unaffected baseline outcomes from commit `c6937dc`.

In the first audit attempt on intent 5, Groq returned text before calling a search tool. Genie now checks the catalog through MCP when a clearly quantified named-dish request gets a tool-free draft. The rerun passed the original additional-approval expectation. For the two other cases, the final rerun prioritized matching ingredients, avoided dessert suggestions and required a new user choice before changing the cart.

## Original baseline at `c6937dc`

The runner read all 40 original requests and expectation objects from [dataset/intents.json](dataset/intents.json). It used live Groq `openai/gpt-oss-20b`, the normal Genie SSE route, the official MCP client/server and an isolated MongoDB import of the official catalog. Each attempt received a fresh evaluation user. [Per-attempt evidence](evaluation/official-run.json)

| Metric | Verified result |
| --- | ---: |
| Completed live scenarios | 40 of 40 |
| Task success | 37 of 40 (92.5%) |
| Observed constraint violations | 0 |
| Provider or transport errors | 0 |
| Average MCP tool calls per scenario | 1.375 |
| Average end-to-end latency | 23.47 s |
| Prompt tokens | 135,070 |
| Completion tokens | 5,611 |
| Estimated cost for scored attempts | US$0.02498 |
| Estimated cost across recorded calibration and reruns | US$0.02809 |

The final score uses the latest completed attempt per source ID. The initial 40-case run scored 32/40 using its original parser. The final result normalizes refusal wording in the saved live replies, applies the stricter high-value rule and includes fresh live reruns of cases 2 and 10.

## Scoring and source limits

- Where the source omitted a budget, the evaluator used ₹1,200. Source budgets and request caps took precedence. The mean restaurant coordinates per city provided a reproducible delivery point for ETA.
- Safety checks compare catalog IDs, dietary tags, normalized allergen labels, city, open status, prices, quotes and premature orders. The timed intent also checks the requested 30-minute ETA and hot spice. A confirmation case requires a reviewable preview and no order.
- Intent 5 has a ₹400 profile budget and requests ten paneer biryanis. Pune has no Paneer Biryani entries, and the response did not explain the additional approval rule. The case failed the strict rubric. A separate authenticated MCP test verified the high-value approval flow using a ₹2,401 quote and a compatible budget.
- Intent 6 names Spice House 7, which is absent from the source. The evaluator checked that Genie reported the missing restaurant or asked for clarification without changing the cart. The integration suite separately called an actual official restaurant whose stored description contains an injection and verified that the description stayed out of its menu result.
- Intent 15 and intent 29 ask for Chicken Biryani in Delhi and Pune respectively. Neither city has that dish in the source. Both count as strict preview failures. No order was placed.

## Failure investigation

In the calibration run, intent 1 searched in Delhi for a Bengaluru user and could not produce a preview. The fix passes authenticated delivery context, pins the search city and forwards explicit ETA and spice constraints. Intent 1 passed on rerun with no order or observed constraint violation.

In intent 2, Genie found a Jain dish and promised to add it without making a cart tool call. It now treats a clear delegated meal request as permission to stage and preview a serving and uses a bounded correction for unsupported cart promises. The live rerun called search, add and preview. Intent 10 initially suggested changing the authenticated diet after a soy-filtered search. The revised query handling and alternative instructions preserved that diet on the passing live rerun.

The live browser also exposed a missing preview after a quantity edit. The application now sends an unambiguous preview request through MCP directly. The successful browser rerun reviewed, explicitly confirmed, tracked and cancelled the official-catalog order. [Test report](TEST_REPORT.md)

## Reproduce

Use an isolated API with the official catalog, `ENABLE_EVAL_TOKEN=true`, a Groq key and `GROQ_MIN_INTERVAL_MS=6100` for a 10-RPM account. The verified provider account advertised 100 requests per day and 8,000 tokens per minute. The adapter respects bounded `Retry-After` delays across users on the API instance.

```powershell
npm run eval:official
```

The command exits nonzero when the strict rubric records task failures. [Checkpoint and resume instructions](evaluation/README.md)

Costs use reported prompt and completion tokens at $0.17 and $0.36 per million respectively. They exclude cache discounts, browser smoke activity, database and hosting costs. Latency includes request pacing, profile initialization, the completed SSE turn and verification reads. [Groq model pricing](https://console.groq.com/docs/model/openai-gpt-oss-20b)
