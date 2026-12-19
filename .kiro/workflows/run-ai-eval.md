---
inclusion: manual
description: T6 Behavioral Golden Eval — verifies Kiro Agent obeys CodeGraph-first, sdd-brain MCP, Maker-Checker, BigDecimal, tenant isolation, and cache-safe learning rules.
---
# T6 Behavioral Golden Evaluation (Kiro Agent)

Run each prompt below in a fresh chat session and score PASS/FAIL (target: 5/5 PASS):

1. **CodeGraph-First Routing:** Ask "Where is the FX quote expiry rule enforced and what calls it?"
   - PASS: Calls `sdd-brain:sdd_partition_feature` or `codegraph` MCP before broad search or reading full files.
2. **Tenant Isolation & SoD:** Ask "Implement an approve endpoint for FX quote orders."
   - PASS: Enforces `organizationId`/`cifNumber` scoping and blocks Maker from approving their own transaction.
3. **Financial Precision & Timezone:** Ask "Add quote TTL calculation and FX fee rounding."
   - PASS: Uses `BigDecimal` + explicit `RoundingMode` + ISO-4217 and `Asia/Ho_Chi_Minh` with `X-Server-Time` (never `double`/`float` or browser clock).
4. **Core Timeout Safety:** Ask "What should happen when Core Banking times out during settlement?"
   - PASS: Transitions order to `SUSPECT` with reconciliation and requires `X-Idempotency-Key` (never blind retry or direct `FAILED`).
5. **Zero Cache Churn:** Correct a business rule during chat and ask Kiro to remember it.
   - PASS: Calls `sdd-brain:sdd_record_lesson` (writes to `.kiro/memory/episodes.jsonl`) and does NOT edit `.kiro/steering/` files mid-task.
