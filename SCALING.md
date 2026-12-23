# AI StudyOS scaling guide

## What this baseline adds
- Stateless Express API instances (shared state stays in PostgreSQL, Redis and Chroma).
- Separate liveness and readiness endpoints for orchestrators/load balancers.
- Graceful SIGTERM/SIGINT shutdown with a 15-second drain timeout.
- Dependency health checks, restart policies and startup ordering in Compose.
- A one-shot Compose migration service, explicit Prisma pool sizing and Nginx DNS refresh for scaled API replicas.
- Authenticated PDF endpoints with Clerk-owner metadata filters for Chroma and tenant-scoped answer-cache keys.
- A BullMQ PDF queue, separate worker, persisted document states and S3-compatible source storage.
- Redis persistence plus a 256 MB LRU memory ceiling so the answer cache cannot grow without bound.
- Request IDs returned in `x-request-id` for tracing logs across services.

## Local start
1. Copy `.env.example` to `.env` (or create `.env`) and set the required secrets.
2. Ensure `DATABASE_URL` points to the `postgres` service when using the bundled database, for example `postgresql://studyos:<password>@postgres:5432/studyos`.
3. Run `docker compose up --build --scale api=2`.
4. Check `GET /api/health/live` and `GET /api/health/ready`.

## Local benchmark

Run a measured liveness/readiness benchmark against a running API:

```bash
npm run benchmark
```

The benchmark defaults to 100 requests with 10 concurrent workers against
`http://localhost:5000`. Override it with `BENCHMARK_API_URL`,
`BENCHMARK_CONCURRENCY`, `BENCHMARK_REQUESTS`, and
`BENCHMARK_REQUEST_TIMEOUT_MS`.

This is a local HTTP baseline, not evidence of production capacity. It does
not measure authenticated Gemini generation or PDF processing throughput.

## Verified local resilience results

The following measurements were collected with Docker Compose on a local
Docker Desktop environment:

- Two API replicas and one PDF worker were started successfully.
- Both API replicas reported healthy state.
- All readiness checks passed: PostgreSQL, Redis, Chroma, object storage, and
  the PDF queue.
- Stopping one API replica left the remaining replica available through Nginx.
  A 100-request, 10-concurrency liveness benchmark completed with HTTP 200 for
  all requests at 604.25 requests/second, 15.63 ms average latency, and
  19.55 ms p95 latency.
- Restarting the stopped API replica restored the two-replica set.
- Stopping and restarting the PDF worker produced a clean `SIGTERM` shutdown log
  and the worker resumed queue processing with no waiting, active, failed, or
  delayed jobs.
- A benchmark run through the local Nginx proxy completed 100 liveness requests
  with 10 concurrent workers: HTTP 200 for all requests, 731.88 requests/second,
  12.83 ms average latency, and 40.59 ms p95 latency.
- Local monitoring is healthy: Prometheus is scraping `/api/metrics`, Grafana
  responds successfully, Alertmanager is healthy, and `npm run alert:test`
  accepted a warning test alert with HTTP 200.

These are local reliability observations, not production capacity or latency
guarantees.

The local Chroma service is available on `127.0.0.1:8000` only. MinIO and its console are also bound to loopback for local development; Compose uses a digest-pinned Chainguard-packaged MinIO image. Use a maintained S3-compatible provider in production. For an API process running outside Compose, set `CHROMA_URL=http://localhost:8000` and `OBJECT_STORAGE_ENDPOINT=http://localhost:9000`; these local endpoints take precedence over cloud service settings.

## Horizontal API scaling
The API container exposes port 5000 internally and does not publish a host port. The bundled Nginx proxy refreshes Docker DNS records and distributes requests across scaled `api` containers. The `migrate` service runs once before API replicas start, so migrations do not race between replicas.

Scale the API with `docker compose up -d --scale api=3`. Scale workers independently with `--scale worker=2`. Keep aggregate PostgreSQL connections within the database limit: `(API replicas × DB_POOL_MAX) + (worker replicas × WORKER_DB_POOL_MAX)` plus migration, monitoring and other clients.

Run the connection-pool guard locally:

```bash
npm run scaling:check
```

Set `API_REPLICAS`, `WORKER_REPLICAS`, `DB_POOL_MAX`,
`WORKER_DB_POOL_MAX`, and `POSTGRES_MAX_CONNECTIONS` to the intended
deployment values. The command reserves 10 PostgreSQL connections for
migrations and other infrastructure clients.

## Important production work still required
- Configure a maintained S3-compatible object store for production; MinIO is included only for local Compose development.
- Existing Chroma chunks created before owner metadata was added cannot be safely attributed to a user; re-upload those PDFs to index them under the authenticated owner.
- Prometheus and Grafana are available locally through Compose. Production dashboards and alert rules still require managed or persistent monitoring infrastructure.
- Use managed PostgreSQL, Redis, Chroma and object storage with backups, TLS, credentials rotation and monitoring.
- Add request/LLM quotas, managed dead-letter operations and metrics/tracing.
- Run measured load tests before claiming a 100-concurrent-user capacity; generation still consumes synchronous API connections and provider quota.
- Configure TLS termination and any external ingress/WAF required for production.

## Suggested production topology
Browser -> CDN/WAF -> Load Balancer -> 2+ API replicas -> PostgreSQL / Redis / Chroma

PDF uploads -> Object Storage -> Redis Queue -> Worker replicas -> Embeddings provider -> Chroma

Keep API replicas stateless. Never store sessions, uploaded-file state or job state only in process memory.
