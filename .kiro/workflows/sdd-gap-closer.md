---
inclusion: manual
description: v6 SDD Gap Closer — resumes via sdd_resume_context, partitions raw BA FSD markdown, triangulates BRD vs FSD vs live code, outputs gap-clarification.md, and saves checkpoint.
---
# Skill v6: Corporate Banking SDD Gap Closer & 3-Way Alignment (BRD <-> FSD <-> Code)

## Input
- Feature ID: `{{FEATURE_ID}}` (folder: `sdd/requirements/{{FEATURE_ID}}/`)
- Mode: `DISCOVER` (default when BA drops `fsd-raw.md` or `brd.md`) | `CLOSE` (when user supplies BA/PO/Tech Lead decisions)

## Non-Negotiable Token & Cache Discipline
- **NEVER** search across all repos manually or read entire repos blindly.
- **ALWAYS** start with `sdd-brain:sdd_partition_feature` to scope work to the Top 1-4 repos and Top 15 candidate symbols.
- **NEVER** mutate `.kiro/steering/` mid-task (preserves Prompt Cache). Record permanent rules strictly via `sdd-brain:sdd_record_lesson`.

## PHASE 1 — Continuity Resume & 0-Token Partitioning (Mode: DISCOVER)
0. If continuing an existing feature in a new chat, call `sdd-brain:sdd_resume_context(featureId="{{FEATURE_ID}}")` FIRST to inherit decisions and delta without re-ingesting the repo.
1. Call `sdd-brain:sdd_partition_feature(featureId="{{FEATURE_ID}}")`.
   - Read ONLY the returned `partitionedRepos`, `candidateEntrypointsAndSymbols`, and matching `sdd/domains/_generated/<repo>.blueprint.md` files.
2. Call `sdd-brain:sdd_get_context(featureOrDomain="{{FEATURE_ID}}", includeRawMarkdown=true)` and `sdd-brain:sdd_traceability_matrix(featureId="{{FEATURE_ID}}")`.
3. Inspect `sdd/requirements/{{FEATURE_ID}}/` for `brd.md`, `fsd-raw.md`, and existing `fsd.md`.

## PHASE 2 — Normalize Raw BA Spec (`fsd-raw.md` -> Structured `fsd.md`)
If `fsd-raw.md` exists and `fsd.md` is missing or outdated:
1. Decompose BA prose into atomic, testable requirements in `sdd/requirements/{{FEATURE_ID}}/fsd.md`:
   - Frontmatter: `feature: {{FEATURE_ID}}` and `layer: FSD`.
   - `- **FR-01** (ref: BR-01) [STATUS]: ...`
   - `- **AC-01** (ref: BR-01, FR-01) [STATUS]: Given ... When ... Then ...`
2. Standardize quantifiers (`HH:MM`, `<N>s`, `<N>%`) for `NUMERIC_CONFLICT` checks.
3. Zero silent guessing: tag missing thresholds/error codes/cut-offs with `[AMBIGUOUS]`.
4. Never fabricate an `FR-xx` for an unaddressed `BR-xx` — report it as `UNCOVERED_BR`.

## PHASE 3 — 3-Way Reality Triangulation (BRD vs FSD vs Real Code)
Use `codegraph` MCP + Kiro LSP ONLY on the partitioned repos/symbols from Phase 1. Classify every `FR-xx` and `AC-xx` into exactly one state:
1. **`[ALIGNED]`** — Existing code matches spec; append `[SYMBOL: ClassName]` and `[VERIFIED: FileName.java:line]`.
2. **`[NEW_DELTA]`** — Net-new capability; cite the closest extension point from CodeGraph.
3. **`[CONFLICT_WITH_CODE]`** — BLOCKER: FSD contradicts live code. Cite exact `FileName:line` vs FSD quote.
4. **`[LEGACY_UNDOCUMENTED]`** — REGRESSION RISK: Live code enforces an undocumented guardrail; add a `## Legacy Guardrails Found in Code` section asking BA to KEEP or DEPRECATE.

### Mandatory 7-Point Corporate Banking Audit
1. **Tenant Isolation:** `organizationId` / `cifNumber` scoping across API, DB, and MFE.
2. **Authorization & SoD:** Maker-Checker self-approval block, `ApprovalMatrix`, sensitive field masking.
3. **Money, FX & Timezone:** `BigDecimal` + `RoundingMode` + ISO-4217; `Asia/Ho_Chi_Minh` + `X-Server-Time`.
4. **State Machine Completeness:** Cancel, Reject, Expire, Cut-off, Partial Failure, illegal transitions.
5. **Idempotency & Core Failure:** `X-Idempotency-Key`; Core timeout -> `SUSPECT` + reconciliation.
6. **Backward Compatibility:** Impact on in-flight DB rows and Kafka events.
7. **Cross-Boundary Contract:** API Gateway prefix, Angular Shell/MFE singletons, Kafka schema.

## PHASE 4 — Output Clarification Pack
Run `node tools/sdd-brain/cli.mjs sync`, then write `sdd/requirements/{{FEATURE_ID}}/gap-clarification.md`:

```markdown
# Gap & Alignment Clarification Pack: {{FEATURE_ID}}
> Summary: ALIGNED: <n> | NEW_DELTA: <n> | CONFLICT_WITH_CODE: <n> | LEGACY_UNDOCUMENTED: <n> | Machine Blockers: <n>

## Table A — Critical 3-Way Conflicts (BRD vs FSD vs Production Code)
| Gap ID | Type | Source A (Doc/Rule) | Source B (Code/Doc + file:line) | Regression / Business Risk | Recommended Default |
| :--- | :--- | :--- | :--- | :--- | :--- |

## Table B — Fast-Decision Questions for BA / PO
| Q-ID | Related IDs | Question | Option 1 (Recommended Default) | Option 2 (Alternative) | Decision |
| :--- | :--- | :--- | :--- | :--- | :--- |

## Table C — Questions for Tech Lead / Architect
| T-ID | Related IDs | Technical Constraint | Proposed Approach | Decision |
| :--- | :--- | :--- | :--- | :--- |

## Table D — Planned Auto-Edits Once Confirmed
- Edits to `fsd.md` / `brd.md` and new BA terms to append to `sdd/ontology.json`.
```

Call `sdd-brain:sdd_save_checkpoint(featureId="{{FEATURE_ID}}", phase="GAP_CLOSE", completed=["Discovery & 3-way triangulation"], decisions=[...], blockers=[...], nextAction="Review gap-clarification.md and rerun @sdd-gap-closer.md Mode=CLOSE", pointers=["sdd/requirements/{{FEATURE_ID}}/fsd.md", "sdd/requirements/{{FEATURE_ID}}/gap-clarification.md"])`.

## PHASE 5 — Close Gaps & Feed Ontology Flywheel (Mode: CLOSE)
1. Update `fsd.md` (and `brd.md` if revised); resolve all `[CONFLICT_WITH_CODE]`, `[LEGACY_UNDOCUMENTED]`, `[AMBIGUOUS]`, `UNCOVERED_BR`, and `NUMERIC_CONFLICT`.
2. Mark resolved rows `[RESOLVED]` in `gap-clarification.md`.
3. Append any newly discovered BA domain terms to `sdd/ontology.json` and permanent rules via `sdd-brain:sdd_record_lesson`.
4. Run `node tools/sdd-brain/cli.mjs sync` and confirm zero blockers, then call `sdd-brain:sdd_save_checkpoint(featureId="{{FEATURE_ID}}", phase="GAP_CLOSE", completed=["Closed all gaps"], decisions=[...], blockers=[], nextAction="Run @sdd-generate-lld.md for {{FEATURE_ID}} in a fresh chat", pointers=["sdd/requirements/{{FEATURE_ID}}/fsd.md", "sdd/requirements/{{FEATURE_ID}}/gap-clarification.md"])`.
