---
inclusion: manual
description: Weekly Sleep Cycle — deduplicates episodes.jsonl, checks lessons against CodeGraph reality, promotes durable rules to steering within token budgets, and prunes stale entries.
---
# Weekly Memory Consolidation (Sleep Cycle)

## Objective
Promote validated lessons from `.kiro/memory/episodes.jsonl` into concise `.kiro/steering/` files while keeping total `inclusion: always` steering strictly <= 2,000 tokens.

## Procedure
1. Read `.kiro/memory/episodes.jsonl`. Group duplicate or overlapping entries and sum `hits`.
2. Verify each candidate rule against live code using `codegraph` MCP and Kiro LSP. Discard any rule referencing deleted classes or obsolete behavior.
3. Check for PII/secrets before promoting (zero account numbers, tokens, or company-specific secrets).
4. Promote verified `critical` rules (or rules with `hits >= 2`) into:
   - `graph-first-policy.md` (<= 700 tokens)
   - `domain-glossary.md` (<= 1,000 tokens)
   - `state-machine-boundaries.md` (`fileMatch`)
5. Archive consolidated entries from `.kiro/memory/episodes.jsonl` (keep only unverified/pending items).
6. Run `node tools/sdd-brain/cli.mjs test` to verify token budgets and zero PII alerts.
