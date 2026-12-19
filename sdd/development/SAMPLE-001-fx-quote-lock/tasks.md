---
feature: SAMPLE-001-fx-quote-lock
layer: DEV
---
# Development Tasks: Sample FX Quote Lock

- [ ] **TASK-01** (ref: LLD-01, API-01): Implement `FxQuoteLockValidator` (60s TTL, 16:30 `Asia/Ho_Chi_Minh` cut-off, `BigDecimal` rounding) and unit tests covering `AC-01` [NEW_SYMBOL: FxQuoteLockValidator]
- [ ] **TASK-02** (ref: API-01, EVT-01): Implement `FxQuoteLockController` (`organizationId`, Maker-Checker SoD, `X-Idempotency-Key`, `SUSPECT` timeout) and transactional outbox publisher `FxQuoteEventPublisher` covering `AC-02` [NEW_SYMBOL: FxQuoteLockController] [NEW_SYMBOL: FxQuoteEventPublisher]
- [ ] **TASK-03** (ref: LLD-02): Implement Angular MFE `FxQuoteCountdownComponent` reading `X-Server-Time` with unit specs covering `AC-01` [NEW_SYMBOL: FxQuoteCountdownComponent]
