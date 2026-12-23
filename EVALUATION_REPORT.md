# Evaluation report

The official sample intents and expected outcomes were absent from the workspace and attachments. Groq credentials were also unavailable. The live 25-intent assessment remains unrun. Task success rate, constraint violations, average tool calls, average latency, token usage and estimated cost are therefore unavailable for the live assessment.

The deterministic suite uses a synthetic catalog and scripted tool calls to verify behavior through real MCP and MongoDB. See [test report](TEST_REPORT.md). Results from that suite do not estimate model quality.

Run `npm run eval -- evaluation/official-intents.json` after mapping the official source into the [manifest format](evaluation/README.md), seeding the corresponding catalog, enabling evaluation tokens on the test API and supplying a server-side Groq key.
