# Corporate Banking SDD Constitution (Mandatory Invariants)

Every feature specification (`requirements/`), design (`design/`), and implementation (`development/`) MUST satisfy these non-negotiable invariants:

1. **Tenant Isolation (`organizationId` / `cifNumber`):**
   - Every DB query, update, cache key, REST call, and Angular MFE request MUST be scoped by the authenticated corporate tenant.
2. **Segregation of Duties (Maker-Checker):**
   - Creators (`ROLE_MAKER`) MUST NOT approve their own transactions. Enforce multi-tier `ApprovalMatrix` validation for `ROLE_CHECKER` / `ROLE_APPROVER`.
3. **Financial Precision (`BigDecimal` + `RoundingMode` + `ISO-4217`):**
   - Never use `float` or `double` for monetary amounts, fees, salaries, or FX rates. Perform rounding explicitly with `RoundingMode`.
4. **Timezone & Authoritative Clock (`Asia/Ho_Chi_Minh` + `X-Server-Time`):**
   - Store timestamps in UTC (`Instant` / `OffsetDateTime`). Evaluate cut-off times and quote TTLs in `Asia/Ho_Chi_Minh` using server clock (`X-Server-Time`), never browser time.
5. **Idempotency & Core Failure Safety (`X-Idempotency-Key` + `SUSPECT`):**
   - Mutating commands persist a unique `(organizationId, idempotencyKey)` record. Core Banking timeouts MUST transition to `SUSPECT` with async reconciliation (never blind retry or direct `FAILED`).
6. **Angular MFE Shell Singleton:**
   - Remote MFEs read active CIF, session, and permissions strictly from the Host Shell singleton store. Never cross-import sibling MFEs (`mfe-*`) or read raw JWTs from `localStorage`.
7. **Zero PII & Secret Hygiene:**
   - Never log raw account numbers, tax codes, ID numbers, salaries, passwords, or JWTs. Never commit real credentials or customer data into SDD Markdown files or `episodes.jsonl`.
