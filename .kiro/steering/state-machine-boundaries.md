---
inclusion: fileMatch
fileMatchPattern: "**/*{State,Machine,Kafka,Event,Outbox,federation.config,routes}*"
---
# State Machine, Kafka & Angular MFE Boundaries

1. **State Machine Integrity:** Allow only explicitly declared transitions. Illegal transitions MUST throw a domain exception (e.g., `InvalidStateTransitionException`). Never mutate terminal states (`SETTLED`, `REJECTED`, `EXPIRED`, `CANCELLED`).
2. **Core Timeout -> `SUSPECT`:** External network/timeout exceptions transition orders to `SUSPECT` for async reconciliation. Never convert timeouts directly into `FAILED` or trigger blind retries.
3. **Kafka & Transactional Outbox:** Publish domain events inside the DB transaction via Outbox; version topics (`topic:corp.<domain>.<event>.v1`); key messages by `transactionId` or `organizationId`; consumers MUST be idempotent.
4. **Angular Module Federation:** Remote MFEs consume shared singletons from the Host Shell (`@angular/core`, `@angular/router`, session store). NEVER cross-import code directly from another Remote MFE (`mfe-*`). Expose only declared route/entry symbols in `federation.config.ts`.
