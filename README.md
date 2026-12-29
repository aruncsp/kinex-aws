# Kinex

Kinex is a full-stack requirements analysis and issue hierarchy studio. Upload one or more Product Requirement Documents (PRDs), text/Markdown specs, PDFs, or diagram images (up to 10 files, 10 MB each), decompose requirements into an editable **EPIC → Capability → Feature → Story** hierarchy, and sync selected items idempotently to JIRA, YouTrack, Linear, or Azure DevOps.

---

## Architecture (Single Backend, Single Config)

- **Frontend (`frontend/`)**: React + Vite + Tailwind SPA hosted on **AWS Amplify Gen 3** (needs only **1** env var: `VITE_API_BASE_URL`).
- **Backend (`server.ts` + `backend/server/`)**: Express API bundled into **1 AWS Lambda** (`dist-lambda/index.cjs`) with a **Lambda Function URL** (no 30-second API Gateway timeout).

---

## Repository Structure

```text
.
├── frontend/                  # React + Vite + Tailwind web client
├── backend/server/            # Express modules (AI analyzer, session store, tracker adapter, lambda.ts)
├── shared/                    # Shared TypeScript types, hierarchy tree logic, validation & tests
├── config/app.config.json     # Default tracker mappings, RBAC permissions, and AI model catalog
├── infra/sam/template.yaml    # Single-Lambda AWS SAM stack (all backend env vars in one place)
├── scripts/build-lambda.mjs   # Bundles backend/server/lambda.ts into dist-lambda/index.cjs
├── openapi.yaml               # OpenAPI 3.0.3 API specification
├── server.ts                  # Express + Vite dev/production server entry point
└── .env.example               # Local environment variable template (no real secrets)
```

---

## Running Locally

1. **Install dependencies**
   ```bash
   npm ci
   ```

2. **Create `.env` from `.env.example`**
   ```bash
   cp .env.example .env
   ```
   Set at least `GEMINI_API_KEY` (wrap values with special characters in double quotes). Leave `VITE_API_BASE_URL` blank locally so requests stay same-origin.

3. **Start the dev server**
   ```bash
   npm run dev
   ```
   Open [http://localhost:3000](http://localhost:3000). Check `http://localhost:3000/api/health` to confirm `aiConfigured` and `liveJiraConfigured`.

4. **Test, lint, and build**
   ```bash
   npm test
   npm run lint
   npm run build
   npm run build:lambda
   ```

---

## Deploying to AWS (Amplify + Single Lambda)

### 1. Build & deploy the backend Lambda (one place for all backend config)
```bash
npm run build:lambda
sam deploy --guided --template-file infra/sam/template.yaml
```
When prompted during `--guided`:
- Press **Enter** at **SAM configuration file `[samconfig.toml]`** (do **not** type `template.yaml`).
- Provide your settings once:
  - `CorsAllowedOrigins`: your Amplify URL (plain comma-separated string, **no brackets/quotes**, no trailing slash — e.g. `https://preview-z7o3--kinex.amplify.app`)
  - `GeminiApiKey`: your AI provider API key
  - `DemoMode`: `true` (allows demo credits toggle & sandbox JIRA fallback) or `false` (strict live mode — errors clearly if JIRA env vars are missing)
  - Optional: `SessionSecret`, `JiraBaseUrl`, `JiraUserEmail`, `JiraApiToken`, `AiCreditsBalanceUrl`, `AiCreditsBalanceToken`, `RedisUrl`

Future config updates are just one edit to `samconfig.toml` + `sam deploy`.

Copy the **`ApiUrl`** output (remove any trailing `/` if present). Verify at `<ApiUrl>/api/health`:
```json
{ "status": "ok", "aiConfigured": true, "liveJiraConfigured": true }
```

### 2. Wire the Amplify frontend (1 env var)
In **Amplify → Environment variables**, set:
- `VITE_API_BASE_URL` = `<ApiUrl>` (no trailing slash)

Then redeploy Amplify. *(If deploying with `--prebuilt`, run `VITE_API_BASE_URL="<ApiUrl>" npm run build` locally before `aws amplifygen3 deploy`.)*

---