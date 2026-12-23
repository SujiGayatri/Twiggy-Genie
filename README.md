# Twiggy Genie

Twiggy Genie is a food-ordering assessment project with a React frontend, Express API, MongoDB, an authenticated remote MCP server and a Groq-powered assistant. The order lifecycle is simulated.

The supplied workspace contained the assessment brief and no catalog or intent data. The repository includes a labeled Bengaluru demo catalog. The official JSON/CSV mapping, interpretation of the official Jain fields and live 25-intent benchmark are pending the source files and Groq credentials.

## Run locally

Use Node.js 22.12+ and a local MongoDB server or a MongoDB Atlas connection string. For example, a local MongoDB server should listen on `127.0.0.1:27017`.

```powershell
npm ci
Copy-Item .env.example .env
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Paste the generated value into `JWT_SECRET` in `.env`, configure the MongoDB URI and add a Groq API key for chat. Keep the file local.

```powershell
npm run seed
npm run dev
```

Open [the frontend](http://localhost:5173). The API and MCP server run on port 3001 by default. Use Bengaluru for the fixture catalog. The coordinates `12.974, 77.598` demonstrate distance and ETA filtering. Example prompts include “Find something spicy under ₹300,” “Add the plain dosa,” “Make it two,” and “Preview my order.”

`npm run seed -- path/to/normalized-catalog.json` imports the documented normalized JSON format. Stable source IDs make repeated imports update the same records. Imports do not remove rows. Use a dedicated database when replacing the demo with an assessment catalog.

| Variable | Purpose |
| --- | --- |
| `PORT` | API listen port, default 3001. Update the Vite proxy target too if you change the local port. |
| `MONGODB_URI` | MongoDB database connection for the API and seeder. |
| `JWT_SECRET` | Private random signing value, at least 32 characters. |
| `WEB_ORIGIN` | Exact trusted frontend origin, default `http://localhost:5173`. |
| `GROQ_API_KEY` | Server-side key used for Genie turns. |
| `GROQ_MODEL` | Groq tool-calling model, default `openai/gpt-oss-20b`. |
| `ENABLE_EVAL_TOKEN` | Set to `true` only on an isolated evaluation instance. |
| `VITE_API_URL` | Public API origin for deployed frontend builds. Local development uses the Vite proxy. |
| `TRUST_PROXY` | Set to `true` behind a single trusted proxy such as the configured Render deployment. |

## Evaluation tokens

With `ENABLE_EVAL_TOKEN=true`, send the following request to create a fresh account. The response contains a bearer token valid for two hours. The supported diet values are `veg`, `jain`, `eggetarian` and `nonveg`.

```powershell
$body = @{ diet = 'veg'; allergens = @(); city = 'Bengaluru'; budget = 500 } | ConvertTo-Json
$token = (Invoke-RestMethod -Method Post -Uri 'http://127.0.0.1:3001/api/eval/token' -ContentType 'application/json' -Body $body).token
```

This endpoint issues real account credentials without password verification. Anyone who can access it can create user records and use your backend and provider quota. Enable it on an isolated evaluation database and API, and keep it disabled for public use.

## Connect an MCP client

Connect an official SDK client to `http://127.0.0.1:3001/mcp` using Streamable HTTP and the `Authorization: Bearer <token>` header on every request. Use an evaluation token or a token from signup/login. The service uses stateless JSON responses over Streamable HTTP. The application issues its own JWTs.

To check interactively, run `npx @modelcontextprotocol/inspector`, select Streamable HTTP, set the MCP URL and add the bearer token to the authorization field or a custom Authorization header. Connect, select **List Tools**, then call `search_restaurants` and `get_menu`. Use the Inspector’s local proxy token if prompted. [MCP Inspector documentation](https://modelcontextprotocol.io/docs/2026-07-28/tools/inspector)

The CLI check used Inspector 0.18.0 for the local Node 22.14 runtime. If using current Inspector releases, use the Node version listed in their documentation.

| Tool | Operation |
| --- | --- |
| `search_restaurants` | Find eligible dishes and restaurant metadata by query, city, cuisine, diet, allergens, spice, price, rating, distance or ETA. |
| `get_menu` | Search eligible dishes within one restaurant ID. |
| `add_to_cart` | Use `operation: "add"` to increment, `"set"` to change quantity or `"remove"` to delete. Default quantity is one. |
| `view_cart` | Read cart lines, total and budget in paise. |
| `preview_order` | Revalidate the cart and get a confirmation ID with a five-minute expiry. |
| `place_order` | Submit the preview ID after the user approves. Totals above ₹2,000 also require `approvedAbove2000: true`. |
| `track_order` | Get status and timeline by order ID or use the latest order. |
| `cancel_order` | Cancel a linked order through preparation. With no ID, cancel the latest order. |

The HTTP commerce API uses the same service implementation. Cart routes are `GET/POST/DELETE /api/cart`, and order routes are `POST /api/orders/preview`, `GET/POST /api/orders`, `GET /api/orders/:id` and `POST /api/orders/:id/cancel`.

## Tests and evaluations

```powershell
npm test
npm run build
npm run eval -- evaluation/official-intents.json
```

The integration suite uses Supertest, the official MCP client, local Streamable HTTP, ephemeral MongoDB and scripted model replies. It may download MongoDB on the first run. Set `TEST_MONGODB_URI` to use a MongoDB server where the suite can create and drop a generated test database. See [test results](TEST_REPORT.md), [evaluation results](EVALUATION_REPORT.md) and the [intent manifest format](evaluation/README.md).

## Deployment

Import `render.yaml` into Render and set the MongoDB URI, exact frontend origin and Groq key. Seed the same database from a trusted local environment. In Vercel, import this repo as a Vite project, use Node 22, and set `VITE_API_URL` to the Render HTTPS API origin. Redeploy the frontend after changing the build-time URL. Use an Atlas deployment your Render service can reach. Check `/health`, log in, run a Genie search, then verify preview and approval with a simulated order. The repo includes configuration for the free Render plan. No deployment or billing changes were performed.
