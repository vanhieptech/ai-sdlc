---
inclusion: manual
description: v5 Reuse-First LLD Generator — pre-flight gate, shared-primitives.md, repo DNA, golden-references.md, Write-Scope Contract, and cli.mjs gate.
---
# Skill v5: Reuse-First, Evidence-Backed LLD Generator (Spring Boot + Angular MFE)

## Input
- Feature ID: `{{FEATURE_ID}}`
- Optional Override: `--allow-assumptions` (ONLY when explicitly authorized by the user)

## STEP 0 — Strict Pre-Flight Readiness Check
1. Call `sdd-brain:sdd_traceability_matrix(featureId="{{FEATURE_ID}}")` and `sdd-brain:sdd_get_context(featureOrDomain="{{FEATURE_ID}}", includeRawMarkdown=true)`.
2. Inspect `sdd/requirements/{{FEATURE_ID}}/fsd.md` and `gap-clarification.md`.
3. **HARD STOP** if any open `UNCOVERED_BR`, `GHOST_REF`, `NUMERIC_CONFLICT`, `AMBIGUOUS_SPEC`, `[CONFLICT_WITH_CODE]`, or `[LEGACY_UNDOCUMENTED]` remains (unless `--allow-assumptions`).

## STEP 1 — Vertical Slice Partitioning & Reuse Discovery
1. Call `sdd-brain:sdd_partition_feature(featureId="{{FEATURE_ID}}")`.
2. **Mandatory Reads:**
   - `sdd/domains/_generated/shared-primitives.md`
   - `sdd/domains/golden-references.md` (choose the 1 closest pattern)
   - `sdd/domains/_generated/<repo>.blueprint.md` and `<repo>.dna.md` for each target repo
3. Use `codegraph` MCP + Kiro LSP to inspect the Golden Reference and every `[NEW_DELTA]` extension point.
4. **Reuse Law:** Never propose duplicate helpers, auth services, formatters, audit aspects, or idempotency handlers when an equivalent exists in `shared-primitives.md`.

## STEP 2 — Generate `sdd/design/{{FEATURE_ID}}/lld.md`
Include:
- Frontmatter: `feature: {{FEATURE_ID}}` and `layer: LLD`.
- **Section 1 — Golden Reference & Write-Scope Bounding Box:**
  - `REUSE_ONLY` (do NOT modify)
  - `EXTEND_EXISTING` (minimal surgical edit with `[SYMBOL:]` + `[VERIFIED:]`)
  - `CREATE_ISOLATED` (new files following Golden Reference with `[NEW_SYMBOL:]`)
- **Section 2 — Mermaid Sequence Diagram** (<= 14 arrows, sync vs async, timeout paths).
- **Section 3 — Design Specs & 100% FSD Traceability:**
  - Every `FR-xx` / `AC-xx` referenced by at least one `LLD-xx` / `API-xx` / `EVT-xx`.
  - Every LLD item includes `(ref: ...)` and `[SYMBOL:]` / `[NEW_SYMBOL:]` / `[VERIFIED:]`.
  - Quantifiers (`HH:MM`, `<N>s`, `<N>%`) match `fsd.md` verbatim.
- **Section 4 — REST API, Gateway & Angular MFE Contract** (`Authorization`, `X-Org-Id`, `X-Idempotency-Key`, `X-Server-Time`, no sibling MFE imports).
- **Section 5 — Data Model, State Machine & Kafka/Outbox.**
- **Section 6 — Mandatory Banking Invariants** (`organizationId`/`cifNumber`, Maker-Checker SoD, `BigDecimal` + `RoundingMode` + ISO-4217, `Asia/Ho_Chi_Minh` + `X-Server-Time`, `X-Idempotency-Key` + `SUSPECT`, zero PII logs).
- **Section 7 — Blast Radius & Regression Guards.**

## STEP 3 — Generate `sdd/development/{{FEATURE_ID}}/tasks.md`
- Frontmatter: `feature: {{FEATURE_ID}}` and `layer: DEV`.
- Cover 100% of `LLD-xx` / `API-xx` / `EVT-xx` items with `(ref: ...)` and zero orphan tasks.
- Order: DB Migration -> BE Domain/Validator/Service -> BE Controller/Kafka -> Angular MFE -> Contract & Regression Tests.

## STEP 4 — Mandatory 0-Token Readiness Gate Loop
Run:
```bash
node tools/sdd-brain/cli.mjs gate {{FEATURE_ID}}
```
Repair any reported `BLOCKER` or `HIGH` gap (max 2 loops) until exit code `0` (`ALL CLEAR`), then present an Executive Sign-Off Summary (Golden Reference, reused primitives, Write-Scope counts, blast radius, gate result).
