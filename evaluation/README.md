# Live intent evaluation

Run this against a dedicated API/database with `ENABLE_EVAL_TOKEN=true`, a seeded official catalog and a Groq API key configured on the server. Leave evaluation-token creation disabled on public deployments.

```powershell
npm run eval -- evaluation/official-intents.json
```

The runner uses actual Genie HTTP streams and the MCP calls produced by the live provider. `EVAL_BASE_URL` defaults to the local API. Set `GROQ_MODEL` in the evaluator to the same model configured on that API.

Map source intents into an array of at least 25 distinct objects with `id` from the source, `profile` matching the evaluation-token request, `turns` containing the source user messages, and an `expected` object derived from the source outcomes. Supported expectation keys are `tools`, `textIncludes`, `cart` (dish IDs and quantities), `orderStatuses` (newest first), `previewExpected`, `maxTotalPaise` and `forbiddenDishIds`. Use each applicable key and add assertions to the runner when the source outcomes involve a dimension the manifest cannot express. For a source step that explicitly approves a preview, the manifest can use a turn object with `approvePreview: true` and `approvedAbove2000: true` or `false`. The runner requires a displayed preview from the preceding turn. Set additional approval to true only when the source explicitly approves the higher total.

The runner writes `evaluation/live-results.json` and exits nonzero when cases fail or no provider token usage is reported. Tool-call count measures started calls and latency covers token creation, all turns, and post-turn checks. Constraint violations in the report reflect the stored previews/quotes, budget ceilings, unexpected orders and forbidden dish IDs encoded by the source adapter. Use fixture tests for guardrail paths independently of model behavior.

The default estimate uses $0.17 input and $0.36 output per million tokens for GPT-OSS 20B. It assumes every reported token is billed at list price and excludes caching discounts and non-LLM infrastructure. Set `EVAL_USD_PER_M_INPUT` and `EVAL_USD_PER_M_OUTPUT` for another model. [Groq model and price reference](https://console.groq.com/docs/model/openai-gpt-oss-20b)
