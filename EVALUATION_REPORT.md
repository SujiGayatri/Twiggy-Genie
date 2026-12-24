# Official live evaluation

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
