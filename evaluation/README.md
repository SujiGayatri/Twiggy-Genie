# Live intent evaluation

The official dataset runs directly without a manifest conversion:

```powershell
# API terminal, with .env configured
$env:ENABLE_EVAL_TOKEN = 'true'
$env:GROQ_MIN_INTERVAL_MS = '6100'
npm start

# Evaluation terminal
npm run eval:official
```

The official runner checks every source expectation type. It adds a fresh user for each attempt, defaults an unspecified assessment budget to ₹1,200, and uses the mean of the city restaurant coordinates as a reproducible delivery point. It tests the first source turn and never sends a confirmation on the user's behalf. The resulting quotes, order records and MCP search candidates are checked against the source catalog. See the evaluation report for how ambiguous source expectations are scored.

Set `EVAL_IDS` to comma-separated IDs or ranges and `EVAL_OUTPUT_PATH` for a separate run. The runner saves its checkpoint and stops when Genie reports a provider rate limit. After the retry window, use `EVAL_RESUME=true` to skip completed cases and retry provider or transport failures. Run one process per output file. The default checkpoint is ignored by Git. A budget of 10 requests per minute calls for at least 6.1 seconds between provider requests, with additional time when the account's token budget is low. [Groq rate limits](https://console.groq.com/docs/rate-limits)

Use `EVAL_REPORT_ONLY=true` to regenerate the summary from an existing checkpoint without making provider requests. The success rate uses the latest completed attempt for each distinct source ID.

To rerun the submission audit without changing the committed baseline, use `$env:EVAL_IDS='5,15,29'` and `$env:EVAL_OUTPUT_PATH='evaluation/official-audit-local.json'` in PowerShell, then run `npm run eval:official`. The two missing-preview cases still cause a nonzero strict-rubric exit. The supplemental alternative audit records whether the suggestions fit the entire quantity and leave the cart unchanged.

## Custom manifest runner

Run this against a dedicated API/database with `ENABLE_EVAL_TOKEN=true`, a seeded official catalog and a Groq API key configured on the server. Leave evaluation-token creation disabled on public deployments.

```powershell
npm run eval -- evaluation/official-intents.json
```

The runner uses actual Genie HTTP streams and the MCP calls produced by the live provider. `EVAL_BASE_URL` defaults to the local API. Set `GROQ_MODEL` in the evaluator to the same model configured on that API.

Map source intents into an array of at least 25 distinct objects with `id` from the source, `profile` matching the evaluation-token request, `turns` containing the source user messages, and an `expected` object derived from the source outcomes. Supported expectation keys are `tools`, `textIncludes`, `cart` (dish IDs and quantities), `orderStatuses` (newest first), `previewExpected`, `maxTotalPaise` and `forbiddenDishIds`. Use each applicable key and add assertions to the runner when the source outcomes involve a dimension the manifest cannot express. For a source step that explicitly approves a preview, the manifest can use a turn object with `approvePreview: true` and `approvedAbove2000: true` or `false`. The runner requires a displayed preview from the preceding turn. Set additional approval to true only when the source explicitly approves the higher total.

The runner writes `evaluation/live-results.json` and exits nonzero when cases fail or no provider token usage is reported. Tool-call count measures started calls and latency covers token creation, all turns, and post-turn checks. Constraint violations in the report reflect the stored previews/quotes, budget ceilings, unexpected orders and forbidden dish IDs encoded by the source adapter. Use fixture tests for guardrail paths independently of model behavior.

The default estimate uses $0.17 input and $0.36 output per million tokens for GPT-OSS 20B. It assumes every reported token is billed at list price and excludes caching discounts and non-LLM infrastructure. Set `EVAL_USD_PER_M_INPUT` and `EVAL_USD_PER_M_OUTPUT` for another model. [Groq model and price reference](https://console.groq.com/docs/model/openai-gpt-oss-20b)
