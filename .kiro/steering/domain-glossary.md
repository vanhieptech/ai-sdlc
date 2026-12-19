---
inclusion: always
---
# Generic Corporate Banking Domain Glossary

- **CIF / `organizationId` / `cifNumber`:** Unique corporate tenant identifier. Every DB query, API endpoint, cache key, and MFE request MUST scope data strictly to the active tenant.
- **Maker-Checker (SoD):** Segregation of Duties requiring a creator (`ROLE_MAKER`) and a separate reviewer/approver (`ROLE_CHECKER` / `ROLE_APPROVER`). Makers MUST NOT approve their own transactions.
- **ApprovalMatrix:** Multi-tier authorization rule mapping transaction type, currency, and amount threshold to required approval levels (`PENDING_LEVEL_1`, `PENDING_LEVEL_2`, `APPROVED`).
- **Cut-off Time & Quote TTL:** Evaluated strictly in `Asia/Ho_Chi_Minh` using authoritative backend clock (`X-Server-Time` / `Instant`), never client browser time.
- **`SUSPECT` State:** Mandatory state when an external Core Banking / payment gateway call times out. Requires reconciliation before retry — NEVER blindly retry or mark `FAILED`.
- **Idempotency (`X-Idempotency-Key`):** Client-supplied unique key persisted with `(organizationId, idempotencyKey)` unique constraint to prevent duplicate postings.
- **Shell Singleton (Angular MFE):** Active corporate session, CIF, and permissions live solely in the Host Shell singleton store; Remote MFEs never import sibling MFEs or read raw JWTs from `localStorage`.
- **Write-Scope Contract:** LLD boundary tiers: `REUSE_ONLY` (do not modify), `EXTEND_EXISTING` (minimal surgical edit), `CREATE_ISOLATED` (new files following Repo DNA).
