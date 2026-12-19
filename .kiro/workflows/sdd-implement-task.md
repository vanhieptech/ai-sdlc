---
inclusion: manual
description: v5 Governed Task Implementer — enforces cli.mjs gate, Repo DNA, Search-Before-Write reuse proof, Blast Radius safe extension, flow lock, and cli.mjs verify-diff.
---
# Skill v5: Governed Task Implementer (Repo-DNA, Reuse-First, Zero-Impact, Flow-Fidelity)

## Input
- Feature ID: `{{FEATURE_ID}}`
- Task ID: `{{TASK_ID}}` (from `sdd/development/{{FEATURE_ID}}/tasks.md`)

## STEP 0 — Mandatory Readiness Gate Check
1. Run `node tools/sdd-brain/cli.mjs gate {{FEATURE_ID}}`. If `BLOCKED`, **STOP immediately**.
2. Call `sdd-brain:sdd_get_context(featureOrDomain="{{FEATURE_ID}}", includeRawMarkdown=true)`.
3. Extract ONLY `{{TASK_ID}}`, its linked `LLD-xx`/`API-xx`/`EVT-xx`, `FR-xx`/`AC-xx`, and the **Write-Scope Bounding Box**.

## STEP 1 — Load Repo DNA & Reuse Proof
1. Read `sdd/domains/_generated/<target-repo>.dna.md` and `sdd/domains/_generated/shared-primitives.md`.
2. Use `codegraph` MCP + Kiro LSP to inspect the Golden Reference and every file touched by `{{TASK_ID}}`.
3. **Search-Before-Write Proof:** Before creating any new class/method/helper/pipe/component, output a 3-column table: `[Needed Capability | Existing Candidate Found? | Decision: REUSE / EXTEND / CREATE (with reason)]`.

## STEP 2 — Blast Radius & Safe Modification Check
1. For every `EXTEND_EXISTING` file, check upstream callers via `codegraph`.
2. If `upstream_callers >= 2`: run existing caller tests (or add a characterization test) first, and prefer Open-Closed extension (Strategy/overload/flag) over mutating shared branching logic.
3. **Strict Write-Scope Lock:** NEVER edit any file listed under `REUSE_ONLY` without explicit user approval.

## STEP 3 — Flow-Fidelity Implementation & AC-Mapped Tests
1. **Flow & Signature Lock (~15 lines):** Confirm exact call sequence matches `lld.md` Section 2 & 5 before editing files.
2. **Surgical Code + Tests:**
   - Follow `<target-repo>.dna.md` conventions strictly.
   - Enforce all Banking Invariants (`organizationId`/`cifNumber`, Maker-Checker SoD, `BigDecimal` + `RoundingMode`, `Asia/Ho_Chi_Minh` + `X-Server-Time`, `X-Idempotency-Key` + `SUSPECT`, zero PII logs, no direct `localStorage` JWT or sibling MFE imports).
   - Name tests with AC IDs (e.g., `shouldRejectExpiredQuote_AC01`).
   - Run targeted unit tests only to keep output compact.

## STEP 4 — Post-Generation Verification & Spec Sync
1. Run `node tools/sdd-brain/cli.mjs verify-diff {{FEATURE_ID}}`. This command now enforces AST-level banking guardrails via `ast-grep scan` (float money, PII logs, `@Transactional`, idempotency, MFE storage/imports) with regex fallback if the CLI is absent.
2. Fix any reported violations and re-run targeted tests + `verify-diff` until exit code `0`.
3. Mark `{{TASK_ID}}` as `[x]` in `sdd/development/{{FEATURE_ID}}/tasks.md` and update `[VERIFIED: File:line]` anchors if changed.
4. Record any newly discovered legacy rule via `sdd-brain:sdd_record_lesson`.
