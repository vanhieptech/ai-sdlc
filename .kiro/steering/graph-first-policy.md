---
inclusion: always
---
# Hybrid Code Intelligence & Token Policy

1. **Daily Exploration (Hot Path):** ALWAYS call `codegraph` MCP first before broad text search or reading full files. Do NOT re-read entire files already summarized by CodeGraph unless editing them.
2. **Business & SDD Context (0ms Barrier):** Call `sdd-brain:sdd_partition_feature` first for raw requirements, and `sdd-brain:sdd_get_context` / `sdd-brain:sdd_traceability_matrix` to load guaranteed-latest specs and readiness gate status.
3. **Java/TS Precision:** Use Kiro built-in LSP (`find implementations`, `go to definition`) to resolve Spring Boot DI (`@Qualifier`, `@Profile`) and Angular TypeScript interfaces where static graphs stop.
4. **Zero Prompt-Cache Churn:** NEVER edit `.kiro/steering/` files mid-task. When a hidden business rule or user correction occurs, call `sdd-brain:sdd_record_lesson` (appends one compact JSON line to `.kiro/memory/episodes.jsonl`).
5. **Cold Path Only:** Never register Graphify as an MCP server. Use `graphify extract . --code-only` strictly via CLI/daemon.
6. **Large-file outline:** After CodeGraph, run `ast-grep outline <file> --pub-members` on files >300 lines to save tokens.
7. **New Chat Continuity (0 Re-Ingest):** At the start of a new chat continuing a feature, call `sdd-brain:sdd_resume_context` FIRST instead of re-reading repository files; call `sdd-brain:sdd_save_checkpoint` at the end of every phase.
