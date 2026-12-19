# Golden References Catalog

Map each recurring architectural pattern to one exemplary class/component in your workspace so LLD and code generation clone proven repo conventions instead of inventing new patterns.

| Pattern | Backend Golden Reference | Frontend (Angular MFE) Golden Reference | Notes |
| :--- | :--- | :--- | :--- |
| **Maker-Checker Command API** | `_(Fill in: e.g., FxPaymentController / ApprovalCommandService)_` | `_(Fill in: e.g., payment-approval.component.ts)_` | Enforce `organizationId` scoping, SoD, `X-Idempotency-Key` |
| **Transactional Outbox / Kafka Producer** | `_(Fill in: e.g., OutboxEventPublisher)_` | — | Commit DB + outbox row atomically |
| **Async Batch / File Upload** | `_(Fill in: e.g., BatchUploadService)_` | `_(Fill in: e.g., batch-upload.component.ts)_` | Validate schema, partial failure state, idempotent replay |
| **Server-Clock TTL / Cut-off Form** | `_(Fill in: e.g., CutOffPolicyValidator)_` | `_(Fill in: e.g., quote-countdown.component.ts)_` | Use `Asia/Ho_Chi_Minh` and `X-Server-Time` |
| **Shared Exception / ProblemDetail Handler** | `_(Fill in: e.g., GlobalExceptionHandler)_` | `_(Fill in: e.g., api-error.interceptor.ts)_` | Map domain error codes without leaking stack traces |
