---
inclusion: manual
description: v6 Zero-Slop LLD Generator — Delta-Only, Pointer-First, Single-Home, 2-Phase Decision Lock, Progressive Splitting, and 0-token anti-slop gate.
---
# Skill v6: Zero-Slop, Evidence-Backed LLD Generator (Spring Boot + Angular MFE)

## Input
- Feature ID: `{{FEATURE_ID}}`
- Optional Override: `--allow-assumptions` (ONLY when explicitly authorized by the user)

## Core Laws (Attention-Budget Hygiene)
1. **Delta-Only:** Document ONLY what is new or changed. Reuse `constitution.md`, `shared-primitives.md`, and `<repo>.dna.md` by name — never restate them. Write `None` (1 line) for unchanged DB/Kafka/MFE items.
2. **Pointer-First, Never Copy-Paste:** Reference FSD by `(ref: FR-xx, AC-xx)`, existing code by `[SYMBOL:]` + `[VERIFIED: File:line]`, and Spec-First contracts by `[OPERATION:]` + delta fields only (no full unchanged JSON payloads or speculative >15-line code blocks).
3. **Single Fact, Single Home:** Each truth lives in **one** section only:
   - Call order & sync/async -> **Section 2 (Mermaid Sequence)**
   - Field deltas, validation, error codes -> **Section 4.1 (API/DTO Delta)**
   - State transitions & faults -> **Section 4.2 (State & Failure Matrix)**
   - File write boundary & reuse -> **Section 1 (Write-Scope Contract)**
4. **Hard Token Budget & Progressive Splitting:**
   - Small/medium feature: single `lld.md`, target **900–1,500 tokens** (hard cap **2,000 tokens**).
   - Large multi-repo/MFE epic: split into `lld-index.md` (~400t: E2E diagram, cross-repo contracts, Out of Scope) + `lld-<slice>.md` (~700–800t per repo, e.g. `lld-be-fx.md`, `lld-mfe-fx.md`).

---

## STEP 0 — Strict Pre-Flight & Continuity Check
1. If continuing an existing feature in a new chat, call `sdd-brain:sdd_resume_context(featureId="{{FEATURE_ID}}")` FIRST (do NOT re-scan repo files).
2. Call `sdd-brain:sdd_traceability_matrix(featureId="{{FEATURE_ID}}")` and `sdd-brain:sdd_get_context(featureOrDomain="{{FEATURE_ID}}", includeRawMarkdown=true)`.
3. Inspect `sdd/requirements/{{FEATURE_ID}}/fsd.md` and `gap-clarification.md`.
4. **HARD STOP** if any open `UNCOVERED_BR`, `GHOST_REF`, `NUMERIC_CONFLICT`, `AMBIGUOUS_SPEC`, `[CONFLICT_WITH_CODE]`, or `[LEGACY_UNDOCUMENTED]` remains (unless `--allow-assumptions`).

## STEP 1 — Vertical Slice Partitioning & Reuse Discovery
1. Call `sdd-brain:sdd_partition_feature(featureId="{{FEATURE_ID}}")`.
2. **Mandatory Reads:**
   - `sdd/domains/_generated/shared-primitives.md`
   - `sdd/domains/golden-references.md` (pick the 1 closest pattern)
   - `sdd/domains/_generated/<repo>.blueprint.md` and `<repo>.dna.md` for each target repo
3. Use `codegraph` MCP + Kiro LSP to inspect the Golden Reference and every `[NEW_DELTA]` extension point.
4. **Reuse Law:** Never propose duplicate helpers, auth services, formatters, audit aspects, or idempotency handlers when an equivalent exists in `shared-primitives.md`.

## STEP 2 — Phase 1: Decision Lock (~20 lines, 15s Human Sign-Off)
**BEFORE writing any LLD file**, print ONLY these 3 compact blocks and pause for engineer confirmation:
1. **`Write-Scope` table** (`REUSE_ONLY` / `EXTEND_EXISTING` / `CREATE_ISOLATED`).
2. **Architecture Decisions** (1 line each: Strategy vs existing Validator, Flyway migration yes/no, `specs.yaml` change yes/no, single `lld.md` vs split `lld-index.md` + `lld-<slice>.md`).
3. **`Out of Scope / Non-Goals`** (3–4 explicit exclusions).

Proceed to STEP 3 only after confirmation (or explicit adjustments).

## STEP 3 — Phase 2: Generate Zero-Slop LLD + Automatic Anti-Slop Pass
Write `sdd/design/{{FEATURE_ID}}/lld.md` (or `lld-index.md` + `lld-<slice>.md` for large epics) using this 6-section template:

```markdown
---
feature: {{FEATURE_ID}}
layer: LLD
apiStyle: SPEC_FIRST | CODE_FIRST | HYBRID
goldenRef: <ClassName / ComponentName>
---
# LLD: {{FEATURE_TITLE}}

## 1. Scope & Write-Scope Contract (Max 15 lines)
- **Delta Summary (1 sentence):** Technical change only (do NOT restate FSD).
- **Out of Scope / Non-Goals:**
  - Do NOT alter `<existing flow / shared module>`.
  - Do NOT change `<unchanged entity / schema>`.

| Tier | Policy | Exact Targets |
| :--- | :--- | :--- |
| `REUSE_ONLY` | Import only, DO NOT edit | `@MakerChecker`, `CorpContextService`, ... |
| `EXTEND_EXISTING` | Minimal surgical edit | `[SYMBOL: ...]` `[VERIFIED: File:line]` |
| `CREATE_ISOLATED` | New files (clone goldenRef) | `[NEW_SYMBOL: ...]` (`package.or.path`) |

## 2. Execution Flow (Mermaid ONLY — Max 12 arrows, NO prose recap)
```mermaid
sequenceDiagram
  ...
```

## 3. Traceability & Technical Decisions (Single Home — 1 line per item)
<!-- Format: - ID (ref: FR/AC): Action + exact rule + [SYMBOL:/OPERATION:/NEW_SYMBOL:] + [VERIFIED:] -->
- **LLD-01** (ref: FR-01, AC-01): ... [SYMBOL: ...] [VERIFIED: ...]
- **API-01** (ref: FR-01): `POST /api/v1/...` [OPERATION: lockFxQuote] -> [SYMBOL: ...]
- **EVT-01** (ref: FR-02): `topic:corp.<domain>.<event>.v1` (key: `transactionId`, Outbox) [NEW_SYMBOL: ...]

## 4. Contract, State & Data Deltas (ONLY NEW or CHANGED)

### 4.1 API / DTO Delta (Pointer to `specs.yaml` if Spec-First; NO full unchanged JSON)
| Endpoint / Operation | Field / Header Delta | Validation / Constraint | Error Code (HTTP) |
| :--- | :--- | :--- | :--- |
| `operationName` | `+ field: type` | `@NotNull`, scoped by `X-Org-Id` | `ERROR_CODE (409)` |

### 4.2 State & Failure Matrix (Modified transitions & non-happy paths only)
| From State | Event / Fault | Guard | Next State | Side Effect / Action |
| :--- | :--- | :--- | :--- | :--- |
| `PENDING_APPROVAL` | ... | ... | `EXPIRED` | ... |

### 4.3 DB / Kafka / MFE Delta (Write `None` if unchanged)
- **DB Migration:** `None` or `<file.sql>` — backward-compatible delta only.
- **Kafka:** `None` or topic/key delta only.
- **Angular MFE:** `None` or exposed route + shared singleton usage only.

## 5. Domain Invariants Delta (Feature-specific overrides only)
- **Applied Baseline:** `constitution.md` (CIF Isolation, Maker-Checker SoD, BigDecimal/RoundingMode, Asia/Ho_Chi_Minh, Idempotency/SUSPECT, Zero PII Log).
- **Feature-Specific Enforcement:** Max 3 lines for this task only.

## 6. Blast Radius & Verification Guard (Max 5 lines)
- **Shared Callers Impacted (CodeGraph):** `<CallerA>`, `<CallerB>` -> characterization test before editing.
- **AC Test Matrix Mapping:** `AC-01` -> `<TestClass>#<shouldBehavior_AC01>`.
```

### Automatic Anti-Slop Pass (Mandatory Before Gate)
Verify all 4 questions and trim immediately before finishing:
1. Any sentence restating FSD or `constitution.md`? -> **Delete**.
2. Any fact repeated across 2 sections of the LLD? -> **Keep Single Home, delete duplicate**.
3. Any non-mermaid/sql/diff code block longer than 15 lines? -> **Collapse to 1-line signature or `[SYMBOL:]`**.
4. Any filler/slop phrase (EN or VI) carrying zero technical signal? -> **Delete**.

## STEP 4 — Generate `sdd/development/{{FEATURE_ID}}/tasks.md`
- Frontmatter: `feature: {{FEATURE_ID}}` and `layer: DEV`.
- Cover 100% of `LLD-xx` / `API-xx` / `EVT-xx` items with `(ref: ...)` and zero orphan tasks.
- Order: DB Migration -> BE Domain/Validator/Service -> BE Controller/Kafka -> Angular MFE -> Contract & Regression Tests.

## STEP 5 — Mandatory 0-Token Readiness & Anti-Slop Gate Loop
Run:
```bash
node tools/sdd-brain/cli.mjs gate {{FEATURE_ID}}
```
Optionally inspect a single slice directly:
```bash
node tools/sdd-brain/cli.mjs lint-lld sdd/design/{{FEATURE_ID}}/lld.md --fsd sdd/requirements/{{FEATURE_ID}}/fsd.md
```
Repair any reported `BLOCKER` or `HIGH` gap (including `LLD_TOKEN_BLOAT`, `LLD_PSEUDOCODE_BLOAT`, `LLD_INTERNAL_DUPLICATION`) and address `WARN` items (`LLD_AI_SLOP`, `LLD_COPIED_FSD`, `LLD_MISSING_NON_GOALS`) (max 2 loops) until exit code `0` (`ALL CLEAR`), then:
1. Call `sdd-brain:sdd_save_checkpoint(featureId="{{FEATURE_ID}}", phase="LLD_READY", completed=[...], decisions=[...], blockers=[], nextAction="Run @sdd-implement-task.md for TASK-01 in a fresh chat", pointers=["sdd/design/{{FEATURE_ID}}/lld.md", "sdd/development/{{FEATURE_ID}}/tasks.md"])` so the engineer can open a fresh chat immediately.
2. Present a concise Executive Sign-Off Summary (Golden Reference, reused primitives, Write-Scope counts, LLD token count, blast radius, gate result).
