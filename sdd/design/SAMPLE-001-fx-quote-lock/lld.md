---
feature: SAMPLE-001-fx-quote-lock
layer: LLD
---
# LLD: Sample FX Quote Lock

## 1. Golden Reference & Write-Scope Contract
- **Cloned Golden Reference:** Maker-Checker Command API (template feature using `[NEW_SYMBOL:]` anchors so `cli.mjs gate` passes on a fresh workspace).

| Scope Tier | Policy | Exact Classes / Files |
| :--- | :--- | :--- |
| **`REUSE_ONLY`** | **DO NOT MODIFY** | Shared Host Shell session store, API Gateway interceptor |
| **`EXTEND_EXISTING`** | **MINIMAL SURGICAL EDIT** | None in sample baseline |
| **`CREATE_ISOLATED`** | **NEW FILES ONLY** | `FxQuoteLockController`, `FxQuoteLockValidator`, `FxQuoteEventPublisher`, `FxQuoteCountdownComponent` |

## 2. Design Specifications & 100% FSD Traceability
- **LLD-01** (ref: FR-01, AC-01): Validate FX quote TTL 60s and cut-off 16:30 in `Asia/Ho_Chi_Minh` using `Instant` and `X-Server-Time`; return `FX_QUOTE_EXPIRED` when expired. [NEW_SYMBOL: FxQuoteLockValidator]
- **API-01** (ref: FR-01, FR-02, AC-01, AC-02): `POST /api/v1/fx/quotes/{id}/lock` enforces `organizationId` (`cifNumber`) tenant isolation, `BigDecimal` + `RoundingMode.HALF_UP` + `ISO-4217`, Maker-Checker SoD (`ROLE_APPROVER` cannot approve own order), and `X-Idempotency-Key` (Core Banking timeout -> `SUSPECT` + reconciliation). [NEW_SYMBOL: FxQuoteLockController]
- **EVT-01** (ref: FR-02, AC-02): Publish `topic:corp.fx.quote.locked.v1` via transactional outbox keyed by `organizationId`. [NEW_SYMBOL: FxQuoteEventPublisher]
- **LLD-02** (ref: FR-01, AC-01): Render Angular MFE countdown strictly from `X-Server-Time` response header (no sibling MFE imports, no direct `localStorage` JWT). [NEW_SYMBOL: FxQuoteCountdownComponent]

## 3. Mandatory Corporate Banking Invariants
- **Tenant Isolation:** Every query and lock key scoped by `organizationId` / `cifNumber`.
- **Financial Precision:** `BigDecimal` with `RoundingMode.HALF_UP` and `ISO-4217` currency code.
- **Segregation of Duties (Maker-Checker):** Creators (`ROLE_MAKER`) cannot approve their own orders.
- **Idempotency & Core Timeout:** Require `X-Idempotency-Key`; Core Banking timeout maps strictly to `SUSPECT` with reconciliation job.
- **Timezone & Cut-off:** Evaluate 60s TTL and 16:30 cut-off strictly in `Asia/Ho_Chi_Minh` via `Instant` / `X-Server-Time`.
