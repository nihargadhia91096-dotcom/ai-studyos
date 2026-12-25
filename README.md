# AI StudyOS 📚

AI StudyOS is an authenticated study assistant for uploading PDFs, searching their contents, and asking document-grounded questions with Retrieval-Augmented Generation (RAG).

PDF access is scoped to the signed-in Clerk user. PostgreSQL stores conversation data through Prisma, while Chroma stores document vectors.

## 🚀 Current Features

- **PDF Upload:** Upload PDF documents through a REST API.
- **Text Extraction:** Extract readable text from uploaded PDFs.
- **Text Chunking:** Split extracted text into smaller, overlapping chunks for downstream processing.
- **REST API:** Backend built with Node.js and Express.
- **File Upload Handling:** Handle PDF uploads using Multer.
- **Semantic Search and RAG:** Embed PDF chunks in Chroma and answer questions with Google Gemini.
- **Conversation Persistence:** Prisma-backed user, conversation, and message storage with ownership-scoped operations.
- **Tenant Isolation:** PDF upload/search routes require Clerk authentication; Chroma searches, replacements, and answer-cache keys are user-scoped.
- **Database Ownership:** PDF records reference Clerk-backed user profiles with cascade deletion.
- **Asynchronous PDF Processing:** Queue uploads for a worker and track document status.
- **Distributed Rate Limiting:** Redis-backed per-user limits for uploads, RAG searches, and conversation operations.
- **Structured Observability:** JSON request logs include request IDs, status codes, paths, and latency.
- **PDF Queue Metrics:** Worker lifecycle events and BullMQ waiting, active, completed, failed, and delayed job counts are logged structurally.
- **Provider Resilience:** Gemini requests use a configurable timeout and can fall back to a secondary model when the primary times out or is temporarily unavailable.
- **Reproducible Local Benchmarks:** The benchmark command measures readiness and concurrent liveness-request latency.
- **Prometheus and Grafana:** Compose includes `/api/metrics`, Prometheus, and a provisioned AI StudyOS dashboard.
  Set `GRAFANA_ADMIN_USER` and `GRAFANA_ADMIN_PASSWORD` before starting Compose; Grafana has no weak default credentials.
- **Alertmanager:** Compose routes Prometheus alerts through Alertmanager. Set `SLACK_WEBHOOK_URL` to a Slack incoming webhook to enable Slack notifications; leave it empty to keep receivers inactive.
  Send a local warning or critical test alert with `npm run alert:test`, setting `ALERTMANAGER_TEST_SEVERITY` to `warning` or `critical`. Every send gets a unique alert name to avoid Alertmanager deduplication, and the command prints the name. Its request timeout is configurable through `ALERTMANAGER_REQUEST_TIMEOUT_MS`; `ALERTMANAGER_URL` must use HTTP(S) and cannot embed credentials. The webhook URL is never printed or committed.
- **PDF Dead-Letter Queue:** Permanently failed PDF jobs are copied to `pdf-processing-dead-letter` with the document ID, original job ID, failure reason, attempt count, and timestamp for diagnosis.
- **Correlation IDs:** API requests accept or generate a safe `x-request-id`; the ID is returned to clients and propagated into PDF queue jobs and dead-letter records.
- **Request Timeouts:** RAG HTTP and SSE requests use a configurable overall timeout and return HTTP 504 or an SSE error event when generation exceeds it.

## 🛠️ Tech Stack

| Technology | Purpose |
|---|---|
| Node.js | JavaScript runtime |
| Express.js | Backend REST API |
| pdf-parse | PDF text extraction |
| Multer | File upload handling |
| LangChain.js | Text splitting, embeddings, and RAG |
| ChromaDB | Document vector storage |
| S3-compatible storage | Retained PDF source files (local Compose uses MinIO for development only) |
| Google Gemini | Embeddings and answer generation |
| Prisma + PostgreSQL | Conversation persistence |
| React + Vite | Authenticated study workspace |
| Clerk | User authentication |

## 📂 Project Structure

```text
ai-studyos/
├── src/
│   ├── routes/
│   │   └── pdf.routes.js
│   ├── services/
│   │   └── chunk.service.js
│   └── app.js
├── documents/          # Uploaded PDFs (excluded from Git)
├── .env                # Environment variables (excluded from Git)
├── .gitignore
├── package.json
└── package-lock.json
```

## ⚙️ Getting Started

### Prerequisites

- Node.js
- npm
- Git
- Docker Compose (recommended for local dependencies and the PDF worker)
- PostgreSQL
- ChromaDB running at `http://localhost:8000`

### 1. Clone the repository

```bash
git clone https://github.com/nihargadhia91096-dotcom/ai-studyos.git
cd ai-studyos
```

### 2. Install dependencies

```bash
npm install
```

### 3. Configure environment variables

Copy `.env.example` to `.env` and replace the placeholders. For Compose, keep
`DATABASE_URL` pointed at the `postgres` service. When running the API directly
on the host, use `localhost` as the PostgreSQL host and set
`CHROMA_URL=http://localhost:8000`.

Prisma uses `DATABASE_URL` for relational data. `CHROMA_API_KEY` is only for
Chroma Cloud; it is not a Prisma or PostgreSQL credential. Compose uses its
internal Chroma service instead.

**Security:** Never commit your real API key to GitHub.

For the React client, set these environment variables locally when starting the
frontend (they are intentionally not stored in the repository):

```text
VITE_CLERK_PUBLISHABLE_KEY=your_clerk_publishable_key
VITE_API_URL=http://localhost:5000
```

### 4. Generate the Prisma client

Generate the Prisma client:

```bash
npm run prisma:generate
```

The Compose migration service applies the schema when the stack starts. For
host-run development, start PostgreSQL and run `docker compose run --rm migrate`
before launching the API.

### 5. Start the complete local stack

```bash
docker compose up --build -d
```

This starts PostgreSQL, Chroma, both Redis services, local MinIO, the API, and
the PDF worker. MinIO is for local development only; configure maintained
S3-compatible storage for production.

To run the API and worker from the host, start dependencies and the one-time
setup jobs first:

```bash
docker compose up -d postgres chroma redis queue-redis minio
docker compose run --rm object-storage-init
docker compose run --rm migrate
```

For host-run API/worker processes, set `DATABASE_URL` to use `localhost` and
keep `CHROMA_URL`, `OBJECT_STORAGE_ENDPOINT`, and `QUEUE_REDIS_URL` pointed at
the loopback ports in `.env`.

### 6. Start host-run development processes

In separate terminals:

```bash
npm run dev
npm run worker
npm install --prefix web
npm run web:dev
```

Open `http://localhost:5173`, sign in with Clerk, upload a PDF, and wait for its
status to become ready before asking questions. The Compose frontend is served
at `http://localhost:8080`.

## 🚢 Container deployment

The repository includes a Compose stack: React is served by Nginx on port
`8080`, requests under `/api` are proxied to Express, and named Docker volumes
retain PostgreSQL data, Chroma vectors, Redis state, and locally stored PDF
objects. Compose uses MinIO only for local development; production should use a
maintained S3-compatible provider.

Use your deployment platform's secret manager, or export the following values
in the deployment shell. Do not put them in a committed file:

```text
POSTGRES_PASSWORD
DATABASE_URL
DB_POOL_MAX
OBJECT_STORAGE_ACCESS_KEY
OBJECT_STORAGE_SECRET_KEY
OBJECT_STORAGE_BUCKET
OBJECT_STORAGE_REGION
OBJECT_STORAGE_ENDPOINT
QUEUE_REDIS_URL
GOOGLE_API_KEY
CLERK_SECRET_KEY
CLERK_PUBLISHABLE_KEY
FRONTEND_ORIGIN
FRONTEND_ORIGINS
PDF_UPLOAD_RATE_LIMIT
PDF_UPLOAD_RATE_WINDOW_SECONDS
PDF_SEARCH_RATE_LIMIT
PDF_SEARCH_RATE_WINDOW_SECONDS
CONVERSATION_RATE_LIMIT
CONVERSATION_RATE_WINDOW_SECONDS
```

`DATABASE_URL` must point to the bundled `postgres` service for a local Compose
deployment. `FRONTEND_ORIGIN` must be the public application origin (for example,
`https://study.example.com`; use `http://localhost:8080` for a local Compose
run). For additional exact frontend origins, set `FRONTEND_ORIGINS` to a
comma-separated list. Configure the allowed origins and redirect URLs in Clerk,
then start:

```bash
docker compose up --build -d --scale api=2
```

Compose runs Prisma migrations once before starting API replicas. PDF ingestion
runs in a separate worker backed by Redis and object storage. Nginx refreshes
Docker DNS and proxies API requests to the scaled containers. See
[SCALING.md](./SCALING.md) for pool sizing and deployment limitations. After the
stack is healthy, open the configured origin and verify sign-in, a PDF upload,
and a document-grounded question.

## ▲ Vercel frontend deployment

Vercel hosts the React/Vite frontend only. The Express API, PostgreSQL, Chroma,
and uploaded-document storage are not Vercel functions in this repository; run
the API separately (the included `render.yaml` is the production configuration)
and point the frontend to its public HTTPS URL.

Render runs `npx prisma migrate deploy` as a pre-deploy command for the API
before replicas start. Runtime API and worker containers do not run migrations.

### Free Render setup

The full `render.yaml` uses a separate background worker for resilient PDF
processing. If you are using only Render's free web service, create a Render
Key Value instance and set `QUEUE_REDIS_URL` to its internal URL, then set
`PDF_WORKER_IN_PROCESS=true` on the API service. The API will process PDF jobs
itself, so a paid background worker is not required. Keep `PDF_WORKER_CONCURRENCY=1`
for this mode. This is intended for small portfolios and demos; a separate
worker is recommended once traffic grows.

`web/vercel.json` makes the frontend build reproducible without relying on
Vercel dashboard overrides. Import the repository with its **Root Directory**
set to `web`, then set these build-time environment variables for both
Production and Preview deployments:

```text
VITE_CLERK_PUBLISHABLE_KEY=pk_...
VITE_API_URL=https://your-ai-studyos-api.onrender.com
```

`VITE_` variables are bundled into the browser application, so only use public
values there—never `CLERK_SECRET_KEY`, `DATABASE_URL`, or `GOOGLE_API_KEY`.
Set `FRONTEND_ORIGIN` on the API to the Vercel production URL (and allow any
preview URL you intend to use). After saving or changing either Vercel variable,
redeploy: Vite reads them during the build, not when the page is opened.

Verify the two services independently after deployment:

```text
https://your-vercel-app.vercel.app/                      # React frontend
https://your-ai-studyos-api.onrender.com/api/health/ready # Express API
```

The API path is intentionally not available at the Vercel URL unless a separate
Vercel API deployment or rewrite is added.

## 🔌 API Endpoints

### Health Check

**GET** `/api/health`

Checks whether the backend is running.

Example response:

```json
{
  "success": true,
  "status": "healthy"
}
```

### PDF Upload

**POST** `/api/pdf/upload`

Uploads a PDF and queues it for asynchronous processing. The endpoint returns
HTTP `202` with a document ID and `QUEUED` status; poll the document endpoint to
check progress.

Use Postman with:

- **Method:** `POST`
- **URL:** `http://localhost:5000/api/pdf/upload`
- **Body:** `form-data`
- **Key:** `pdf`
- **Type:** `File`

Upload and search require a valid Clerk session. Document status and ownership-scoped lifecycle endpoints are:

- `GET /api/pdf/documents`
- `GET /api/pdf/documents/:documentId`
- `DELETE /api/pdf/documents/:documentId`

Document listing supports `page` and `limit` query parameters. The default is
page 1 with 20 documents, and the limit may not exceed 100. The response
includes `pagination` metadata alongside the `documents` array.
PDF search questions may contain up to 20,000 characters, matching the
conversation message limit.

### Conversation API

The conversation routes preserve conversation history independently of the client:

- `GET /api/conversations`
- `POST /api/conversations`
- `GET /api/conversations/:conversationId`
- `POST /api/conversations/:conversationId/messages`
- `DELETE /api/conversations/:conversationId`

These routes require a verified Clerk session and never trust a client-supplied
user ID. The PDF upload and search endpoints apply the same authentication
requirement and scope vector retrieval to the authenticated user.

Conversation listing supports `page` and `limit` query parameters. The default
is page 1 with 20 conversations, and the limit may not exceed 100. The response
includes `pagination` metadata alongside the `conversations` array.

Conversation detail responses support `messagePage` and `messageLimit` query
parameters. Messages default to 50 per page, with a maximum of 200. Appending a
message updates the conversation timestamp and message in a database transaction.

## 🗺️ Roadmap

- [x] PDF upload API
- [x] PDF text extraction
- [x] Text chunking
- [x] React study workspace
- [x] Clerk-backed API authentication
- [x] Generate text embeddings
- [x] Store embeddings in ChromaDB
- [x] Implement semantic search
- [x] Integrate an LLM for document-based question answering
- [x] Build a frontend for document uploads and chat
- [x] Connect verified authentication middleware to API routes
- [x] Add asynchronous PDF processing and document lifecycle management
- [x] Add S3-compatible object storage for retained PDF sources
- [ ] Add rate limits and load benchmarks

## 🔐 Security

- Secret values are excluded from Git; `.env.example` contains placeholders only.
- Uploaded documents are excluded from Git.
- Dependencies are excluded from Git and installed using npm.

## 👨‍💻 Author

**Nihar Gadhia**

- GitHub: [nihargadhia91096-dotcom](https://github.com/nihargadhia91096-dotcom)

---

*AI StudyOS is under active development.*
