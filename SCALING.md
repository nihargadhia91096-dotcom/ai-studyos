# AI StudyOS scaling guide

## What this baseline adds
- Stateless Express API instances (shared state stays in PostgreSQL, Redis and Chroma).
- Separate liveness and readiness endpoints for orchestrators/load balancers.
- Graceful SIGTERM/SIGINT shutdown with a 15-second drain timeout.
- Dependency health checks, restart policies and startup ordering in Compose.
- Redis persistence plus a 256 MB LRU memory ceiling so the answer cache cannot grow without bound.
- Request IDs returned in `x-request-id` for tracing logs across services.

## Local start
1. Copy `.env.example` to `.env` (or create `.env`) and set the required secrets.
2. Ensure `DATABASE_URL` points to the `postgres` service when using the bundled database, for example `postgresql://studyos:<password>@postgres:5432/studyos`.
3. Run `docker compose up --build`.
4. Check `GET /api/health/live` and `GET /api/health/ready`.

## Horizontal API scaling
The API container exposes port 5000 internally and does not publish a host port. In production, run multiple API replicas behind a load balancer/reverse proxy that supports health checks against `/api/health/ready`. For a container orchestrator, set at least 2 API replicas and configure rolling deployments. Docker Compose alone does not provide a production-grade multi-replica load balancer; do not assume `--scale api=3` is sufficient without a proxy.

## Important production work still required
- Move uploaded PDFs to object storage (S3/R2/GCS); the current local volume is shared only within this Compose deployment and is not a durable multi-region file service.
- Run PDF ingestion as a separate worker queue (BullMQ/Redis) so API replicas do not compete with long-running embedding jobs.
- Add per-user ownership metadata and mandatory user-scoped Chroma filters before multi-user production. The current vector collection/search code is not tenant-isolated.
- Use managed PostgreSQL, Redis and Chroma with backups, TLS, credentials rotation and monitoring.
- Add distributed rate limiting, request/LLM quotas, retries with backoff, dead-letter handling and metrics/tracing.
- Configure a real reverse proxy/load balancer and TLS termination.

## Suggested production topology
Browser -> CDN/WAF -> Load Balancer -> 2+ API replicas -> PostgreSQL / Redis / Chroma

PDF uploads -> Object Storage -> Queue -> Worker replicas -> Embeddings provider -> Chroma

Keep API replicas stateless. Never store sessions, uploaded-file state or job state only in process memory.
