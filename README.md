# Twiggy Genie

Twiggy Genie is a food-ordering assessment project with a React frontend, Express API, MongoDB, an authenticated remote MCP server and a Groq-powered assistant. The order lifecycle is simulated.

The default catalog is the India AI Open Round 2 dataset in [dataset](dataset/README.md). It contains 120 restaurants and 3,000 dishes across Bengaluru, Mumbai, Delhi, Hyderabad, Chennai and Pune, with 20 restaurants and 500 dishes in each city. The JSON and CSV copies matched field for field. The source also contains 40 official evaluation intents.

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

Open [the frontend](http://localhost:5173). The API and MCP server run on port 3001 by default. Choose one of the six official cities in your profile. The coordinates `12.974, 77.598` demonstrate distance and ETA filtering in Bengaluru. Example prompts include “Find something spicy under ₹300,” “Add D0001, the Mysore Masala Dosa from R001,” “Make it two,” and “Preview my order.”

`npm run seed` reads the official restaurant and dish JSON, upserts stable IDs and verifies persistent counts by city. The official seed retires matching rows from the original bundled demo, leaving accounts, orders and unrelated catalog IDs alone. Use `npm run seed -- --official path/to/dataset` for the same official file structure at another location. The normalized JSON importer remains available through `npm run seed -- path/to/normalized-catalog.json`. Use `npm run seed -- --demo` only on an isolated test database.

The simulator treats `is_open` as the current restaurant status. The source has no live stock or dish availability field. Allergen and Jain decisions follow the declared source fields. An empty allergen array means none are declared in the dataset.

| Variable | Purpose |
| --- | --- |
| `PORT` | API listen port, default 3001. Update the Vite proxy target too if you change the local port. |
| `MONGODB_URI` | MongoDB database connection for the API and seeder. |
| `JWT_SECRET` | Private random signing value, at least 32 characters. |
| `WEB_ORIGIN` | Exact trusted frontend origin, default `http://localhost:5173`. |
| `GROQ_API_KEY` | Server-side key used for Genie turns. |
| `GROQ_MODEL` | Groq tool-calling model, default `openai/gpt-oss-20b`. |
| `GROQ_MIN_INTERVAL_MS` | Optional spacing between provider requests. Use `6100` for a 10-RPM evaluation plan. |
| `ENABLE_EVAL_TOKEN` | Set to `true` on an isolated evaluation instance. With this setting the application listens on IPv4 loopback only. |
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
npm run eval:official
```

The integration suite uses Supertest, the official MCP client, local Streamable HTTP, ephemeral MongoDB and scripted model replies. It may download MongoDB on the first run. Set `TEST_MONGODB_URI` to use a MongoDB server where the suite can create and drop a generated test database. The official evaluator uses the actual Groq-backed agent, official intent JSON and real MCP calls. See [test results](TEST_REPORT.md), [evaluation results](EVALUATION_REPORT.md), the [evaluation commands](evaluation/README.md) and the [walkthrough](WALKTHROUGH.md).

## Deployment

Deploy these steps only after the repository owner approves publishing the code and deploying the two services.

### 1. GitHub

1. Create an empty private repository on GitHub. Keep `.env` local and confirm that Git ignores it.
2. From the project root, add the GitHub remote and publish the current commit to `main`. If `origin` already points to the intended repository, skip the remote-add command.

```powershell
git status --short
git check-ignore .env
git remote add origin https://github.com/YOUR-ACCOUNT/YOUR-REPOSITORY.git
git push -u origin HEAD:main
```

### 2. Render and Atlas

1. In Render, choose **New → Blueprint**, connect the GitHub repository, and select `main` and `render.yaml`. The API build is `npm ci --include=dev`, the start command is `npm start`, and the health path is `/health`.
2. Set `MONGODB_URI` to the Atlas application connection string with the target database name, `GROQ_API_KEY` to the server key, and `WEB_ORIGIN` to the intended Vercel HTTPS origin without a trailing slash. The Blueprint generates `JWT_SECRET` and sets `NODE_ENV=production`, `TRUST_PROXY=true` and `ENABLE_EVAL_TOKEN=false`. Use the Render-provided `PORT`. A production instance with evaluation tokens enabled fails startup. [Render Web Services](https://render.com/docs/web-services)
3. In the Render service, open **Connect → Outbound**. Add the listed CIDRs to the Atlas project's **Network Access** list and allow the trusted machine used to seed. Give the Atlas database user access to the selected database, including index creation. [Render outbound IPs](https://render.com/docs/outbound-ip-addresses) · [Atlas driver connection](https://www.mongodb.com/docs/atlas/driver-connection/)
4. From a trusted terminal, set `MONGODB_URI` in the local ignored `.env` to that same target. Run `npm ci` and `npm run seed`. Expect 120 restaurants and 3,000 dishes. Seeding is an explicit step and can be safely repeated.
5. Deploy or restart the Render service after allowlisting. Verify `https://YOUR-API.onrender.com/health` returns HTTP 200. The readiness check pings MongoDB. If startup reports a timeout, check the Atlas access list, cluster status, SRV resolution and outbound network access. [Atlas connection troubleshooting](https://www.mongodb.com/docs/atlas/troubleshoot-connection/)

### 3. Vercel

1. In Vercel, choose **Add New → Project**, import the same repository, and choose the repo root and Vite framework. Set Node.js to 22.x and production branch to `main`. `vercel.json` sets the install command to `npm ci --include=dev`, build command to `npm run build`, and output directory to `dist`.
2. Set the **Production** variable `VITE_API_URL` to `https://YOUR-API.onrender.com` with no API path, then deploy. Vite includes this value in the browser bundle at build time. Keep the Groq key, Atlas URI and JWT secret on Render. [Vite on Vercel](https://vercel.com/docs/frameworks/frontend/vite)
3. Set Render `WEB_ORIGIN` to the exact final Vercel HTTPS origin and redeploy Render if the final name differs. Changing `VITE_API_URL` requires a new Vercel build. Preview deployments use different origins and need a separate API configured for those origins. [Vercel environment variables](https://vercel.com/docs/environment-variables)

### 4. Public smoke checks

1. Open the Vercel UI, create a test account, sign in and set one of the six supported cities. Send a Genie chat request and verify the browser receives `text/event-stream` from the Render API. Review and confirm a simulated order. Render serves the authenticated SSE directly. The static frontend uses the public API origin. [Render streaming support](https://render.com/hosting/apis)
2. Connect an official MCP SDK client or Inspector to `https://YOUR-API.onrender.com/mcp` using Streamable HTTP and the test account's bearer token from `POST /api/login`. List all eight tools and call `view_cart`. Check that unauthenticated access returns 401. Use the loopback evaluation-token instructions above for assessment runs.
3. Confirm Render can reach Atlas after a cold start and that the Vercel origin alone is allowed by browser CORS. Cloud reachability, streaming through the hosted proxy and Atlas access from Render require the authorized deployment to verify.
