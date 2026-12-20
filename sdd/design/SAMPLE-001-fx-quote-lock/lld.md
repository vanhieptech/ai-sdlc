---
feature: SAMPLE-001-fx-quote-lock
layer: LLD
apiStyle: SPEC_FIRST
goldenRef: Maker-Checker Command API
---
# LLD: Sample FX Quote Lock

## 1. Scope & Write-Scope Contract
- **Delta Summary:** Add 60s FX quote TTL validation, 16:30 (`Asia/Ho_Chi_Minh`) cut-off guard, outbox event publishing, and server-time countdown MFE view.
- **Out of Scope / Non-Goals:**
  - Do NOT alter existing Core Banking settlement retry/batch pipelines.
  - Do NOT modify shared host shell auth or `ApiGatewayInterceptor`.

| Tier | Policy | Exact Targets |
| :--- | :--- | :--- |
| `REUSE_ONLY` | Import only, DO NOT edit | `CorpSessionStore`, `ApiGatewayInterceptor` |
| `EXTEND_EXISTING` | Minimal surgical edit | None in sample baseline |
| `CREATE_ISOLATED` | New files (clone goldenRef) | `[NEW_SYMBOL: FxQuoteLockController]`, `[NEW_SYMBOL: FxQuoteLockValidator]`, `[NEW_SYMBOL: FxQuoteEventPublisher]`, `[NEW_SYMBOL: FxQuoteCountdownComponent]` |

## 2. Execution Flow
```mermaid
sequenceDiagram
  participant MFE as FxQuoteCountdownComponent
  participant GW as ApiGatewayInterceptor
  participant API as FxQuoteLockController
  participant VAL as FxQuoteLockValidator
  participant EVT as FxQuoteEventPublisher
  participant CORE as CoreBankingGateway
  MFE->>GW: POST /api/v1/fx/quotes/{id}/lock (X-Idempotency-Key)
  GW->>API: Forward w/ Authorization, X-Org-Id
  API->>VAL: validateTtlAndCutoff(quote, nowUtc)
  VAL-->>API: OK or FX_QUOTE_EXPIRED (409)
  API->>CORE: Submit approved order (idempotent)
  CORE-->>API: ACK or Timeout -> SUSPECT + recon
  API->>EVT: Publish corp.fx.quote.locked.v1 (Outbox)
  API-->>MFE: 200 OK / X-Server-Time header
```

## 3. Traceability & Technical Decisions
- **LLD-01** (ref: FR-01, AC-01): Validate 60s quote TTL and 16:30 cut-off in `Asia/Ho_Chi_Minh` via server `Instant` (`X-Server-Time`). [NEW_SYMBOL: FxQuoteLockValidator]
- **API-01** (ref: FR-01, FR-02, AC-01, AC-02): `POST /api/v1/fx/quotes/{id}/lock` [OPERATION: lockFxQuote] enforcing `X-Org-Id`, Maker-Checker SoD, and `X-Idempotency-Key`. [NEW_SYMBOL: FxQuoteLockController]
- **EVT-01** (ref: FR-02, AC-02): Publish `topic:corp.fx.quote.locked.v1` via transactional outbox keyed by `organizationId`. [NEW_SYMBOL: FxQuoteEventPublisher]
- **LLD-02** (ref: FR-01, AC-01): Render MFE countdown strictly from `X-Server-Time` header; no sibling MFE imports or `localStorage` JWT. [NEW_SYMBOL: FxQuoteCountdownComponent]

## 4. Contract, State & Data Deltas

### 4.1 API / DTO Delta
| Operation | Field / Header Delta | Validation / Constraint | Error Code (HTTP) |
| :--- | :--- | :--- | :--- |
| `lockFxQuote` | `+ X-Org-Id`, `+ X-Idempotency-Key`, resp `+ X-Server-Time` | Required; `BigDecimal` + `ISO-4217`; SoD (`ROLE_MAKER` != `ROLE_APPROVER`) | `FX_QUOTE_EXPIRED (409)`, `SELF_APPROVAL_FORBIDDEN (403)` |

### 4.2 State & Failure Matrix
| From State | Event / Fault | Guard | Next State | Side Effect / Action |
| :--- | :--- | :--- | :--- | :--- |
| `PENDING_APPROVAL` | TTL > 60s or after 16:30 | Server clock `Asia/Ho_Chi_Minh` | `EXPIRED` | Reject approve; no Core call |
| `PROCESSING_CORE` | Core Banking timeout | `X-Idempotency-Key` sent | `SUSPECT` | Enqueue recon job; no auto-retry |

### 4.3 DB / Kafka / MFE Delta
- **DB Migration:** `None` (sample baseline uses new outbox table spec only).
- **Kafka:** New topic `corp.fx.quote.locked.v1` (key: `organizationId`, transactional outbox).
- **Angular MFE:** Expose `./FxQuoteRoutes`; read CIF from `CorpSessionStore` and clock delta from `X-Server-Time`.

## 5. Domain Invariants Delta
- **Applied Baseline:** `constitution.md` (CIF Isolation / `organizationId`, Maker-Checker SoD, `BigDecimal`/`RoundingMode.HALF_UP`/`ISO-4217`, `Asia/Ho_Chi_Minh`, Idempotency/`SUSPECT`, Zero PII Log).
- **Feature-Specific Enforcement:** All TTL and cut-off comparisons use server UTC clock converted to `Asia/Ho_Chi_Minh`; never trust client browser time.

## 6. Blast Radius & Verification Guard
- **Shared Callers Impacted:** `None` (all targets in `CREATE_ISOLATED`; `REUSE_ONLY` symbols untouched).
- **AC Test Matrix Mapping:** `AC-01` -> `FxQuoteLockValidatorTest#shouldRejectExpiredQuote_AC01`; `AC-02` -> `FxQuoteLockControllerTest#shouldRejectSelfApprovalAndMarkSuspect_AC02`.
