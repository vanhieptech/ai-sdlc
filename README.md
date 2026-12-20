# ai-sdlc (`sdd-brain` v5+)

Zero-dependency, 100% local, 0-token **AI-SDLC governance engine** for Multi-Repo Corporate Banking projects (Spring Boot + Angular MFE) running on **Kiro IDE**.

- **No local LLM (no Ollama required).**
- **No cloud LLM API calls or API keys** inside any script.
- **Zero-dependency core** — `tools/sdd-brain/*.mjs` stays pure Node.js 20+ ESM. `ast-grep` is an optional external CLI installed in user space.
- **Bank-ready InfoSec:** Global `.gitignore` protection, PII/secret scanner on SDD Markdown and `episodes.jsonl`, zero hardcoded personal paths.

## Architecture (Hybrid Hot Path + Cold Path)

```mermaid
flowchart TB
    subgraph EVENTS["3 Event Lanes (Native FSEvents - 0% Idle CPU)"]
        E1["SDD Markdown edits<br/>(requirements/ design/ development/)"]
        E2["Local uncommitted code edits"]
        E3["git pull / merge / checkout<br/>(.git/logs/HEAD - Husky safe)"]
    end

    subgraph ENGINE["tools/sdd-brain/ (Node 20+ Pure ESM, 0-Token)"]
        L1["sdd-engine.mjs<br/>10-Point Gap Engine + PII + verifyDiff"]
        L2["domain-compiler.mjs<br/>Blueprints + Repo DNA + Feature Partitioner"]
        L3["daemon.mjs<br/>3-Lane Watcher + Repo Lifecycle (ACTIVE/DETACHED)"]
    end

    subgraph KIRO["Kiro IDE (Exactly 2 Non-Overlapping MCPs)"]
        CG["codegraph MCP<br/>AST, Callers, Callees"]
        MCP["sdd-brain MCP<br/><20ms Freshness Barrier + 5 Tools"]
    end

    E1 --> L1
    E2 --> L2
    E3 --> L3
    L3 --> L1
    L3 --> L2
    L1 <--> MCP
    L2 <--> MCP
    CG --> AGENT["Kiro Agent"]
    MCP --> AGENT
```

> **Note:** Never register Graphify as an MCP server. Graphify CLI runs strictly in `--code-only` mode (0-token Tree-sitter AST) via `cli.mjs sync --graphify` or the daemon.

## One-Command Install (macOS & Linux)

Clone `ai-sdlc` alongside your banking repositories inside a shared parent workspace directory, then run `./install.sh`:

```bash
mkdir -p ~/workspace/banking && cd ~/workspace/banking
git clone https://github.com/vanhieptech/ai-sdlc.git
cd ai-sdlc && ./install.sh
```

What `install.sh` does:
1. Verifies Node.js >= 20 and `git`, then installs `ast-grep` in user space (no Rust, no Homebrew, no sudo): reuse an existing binary, else `npm install --prefix ~/.local/lib/ast-grep @ast-grep/cli`, else a GitHub Releases prebuilt zip.
2. Idempotently configures `~/.gitignore_global` (`core.excludesfile`) and `<workspace>/.graphifyignore`.
3. Backs up and safely merges `~/.kiro/settings/mcp.json` (preserves other servers, removes conflicting `graphify` MCP, registers `codegraph` + `sdd-brain` with resolved Node `PATH`).
4. Runs `node tools/sdd-brain/cli.mjs sync --compile`, then prints `init-schema --dry-run` so existing `.kiro/specs/`, `openspec/changes/`, or Jira `docs/` layouts are visible immediately.
5. Registers the background daemon (`~/Library/LaunchAgents/com.vanhieptech.sdd-brain.daemon.plist` on macOS, `~/.config/systemd/user/sdd-brain.service` on Linux).
6. Runs the full automated test suite (`cli.mjs test`).

Restart Kiro IDE after installation to load both MCP servers, then verify end-to-end on the new machine:

```bash
./scripts/verify-new-machine.sh
```

See [PLAYBOOK.md](PLAYBOOK.md) for the complete Kiro IDE & SDLC test playbook (Freshness Barrier, Vietnamese FSD partitioning, Gate, `verify-diff`, Repo Lifecycle, Cold Path, and Troubleshooting).

### Helper Scripts

- `./scripts/verify-new-machine.sh [--workspace <dir>] [--skip-daemon-check]` — Checks prerequisites, global `.gitignore`, Dual-MCP hygiene, daemon status, `cli.mjs test`, `SAMPLE-001` gate, and an isolated CLI E2E smoke flow in `mktemp -d`.
- `./scripts/cold-path.sh [--workspace <dir>]` — Runs 100% local Graphify `--code-only` + `cluster-only --no-label` with Cloud LLM API keys stripped.

### Useful Installer Flags

```bash
./install.sh --workspace /path/to/repos   # Explicit parent repo folder
./install.sh --skip-optional-tools        # Skip codegraph/graphify checks
./install.sh --no-daemon                  # Skip launchd/systemd setup
./install.sh --verify-only                # Run tests + sample gate only
./install.sh --uninstall                  # Stop daemon & remove sdd-brain from mcp.json
```

## Daily SDLC Cheat Sheet

1. **Drop BA docs:** Place `brd.md` and raw `fsd-raw.md` in `sdd/requirements/<FEATURE_ID>/`.
2. **Align 3 ways:** Run `@sdd-gap-closer.md` in Kiro (uses `sdd_partition_feature` -> outputs structured `fsd.md` + `gap-clarification.md`).
3. **Design Zero-Slop LLD & tasks:** Run `@sdd-generate-lld.md` (v6: 2-phase Decision Lock, Delta-Only/Pointer-First/Single-Home 6-section template, `shared-primitives.md` reuse, progressive split `lld-index.md` + `lld-<slice>.md`).
4. **Pre-Code Readiness & Anti-Slop Gate (0-token):**
   ```bash
   node tools/sdd-brain/cli.mjs gate <FEATURE_ID>
   node tools/sdd-brain/cli.mjs lint-lld sdd/design/<FEATURE_ID>/lld.md --fsd sdd/requirements/<FEATURE_ID>/fsd.md
   ```
5. **Implement one task:** Run `@sdd-implement-task.md` in Kiro (`Search-Before-Write`, Blast Radius check, Repo DNA fidelity).
6. **Post-Codegen Diff Verifier (0-token):**
   ```bash
   node tools/sdd-brain/cli.mjs verify-diff <FEATURE_ID>
   ast-grep test -c sgconfig.yml
   ```
   `verify-diff` runs `ast-grep scan` on changed `.java` / `.ts` lines when `ast-grep` and `sgconfig.yml` are present.
7. **Weekly memory sleep cycle:** Run `@consolidate-memory.md` to promote validated lessons from `.kiro/memory/episodes.jsonl` into `.kiro/steering/`.

### Managing Multi-Repo Lifecycle

```bash
# Add a new repo and attach it to a domain workspace
node tools/sdd-brain/cli.mjs add-repo git@github.com:org/mfe-fx-transfer.git --workspace fx-domain

# Temporarily detach a repo into ../.detached/ (0s warm-restore later, blocks dirty working trees)
node tools/sdd-brain/cli.mjs remove-repo mfe-fx-transfer

# Warm-restore a previously detached repo by name
node tools/sdd-brain/cli.mjs add-repo mfe-fx-transfer --workspace fx-domain

# Permanently delete a repo from disk (add --force to override uncommitted-change guard)
node tools/sdd-brain/cli.mjs remove-repo mfe-fx-transfer --delete
```

## CLI Reference

| Command | Description |
| :--- | :--- |
| `node tools/sdd-brain/cli.mjs daemon` | Run the 3-lane real-time FSEvents daemon |
| `node tools/sdd-brain/cli.mjs mcp` | Start the stdio JSON-RPC 2.0 MCP server (7 tools) |
| `node tools/sdd-brain/cli.mjs sync [--compile] [--graphify]` | Sync state, optionally recompile blueprints/DNA or rebuild Graphify (`--code-only`) |
| `node tools/sdd-brain/cli.mjs init-schema [--dry-run] [--force] [--strict] [--json]` | 0-token scan of hub `sdd/` + sibling repos; writes `sdd-schema.config.json` (`--dry-run` preview, `--force` overwrite with `.bak.<timestamp>`, `--strict` enforcement) |
| `node tools/sdd-brain/cli.mjs compile` | Auto-compile Domain Blueprints, Repo DNA (`.dna.md`), and `shared-primitives.md` (0-token) |
| `node tools/sdd-brain/cli.mjs partition <featureId>` | Run `<50ms` bilingual Vertical Slice Partitioner on `sdd/requirements/<featureId>/` |
| `node tools/sdd-brain/cli.mjs gate [featureId]` | Enforce 10-point Pre-Code Readiness Gate + Zero-Slop LLD quality linter (blocks on `LLD_TOKEN_BLOAT`, `LLD_PSEUDOCODE_BLOAT`, `LLD_INTERNAL_DUPLICATION`; warns on `LLD_AI_SLOP`, `LLD_COPIED_FSD`, `LLD_MISSING_NON_GOALS`) |
| `node tools/sdd-brain/cli.mjs lint-lld <lldPath> [--fsd <fsdPath>] [--max-tokens <N>] [--max-code-lines <N>] [--json]` | Run standalone 0-token Zero-Slop LLD quality linter on a single LLD file |
| `node tools/sdd-brain/cli.mjs resume [featureId] [--json]` | Print compact Cross-Chat Resume Packet (`<=800` tokens) with delta since last checkpoint |
| `node tools/sdd-brain/cli.mjs checkpoint <featureId> --phase <PHASE> --next "<action>"` | Save manual 0-token checkpoint & regenerate `.kiro/memory/SESSION-HANDOFF.md` (`<=600` tokens) |
| `node tools/sdd-brain/cli.mjs sync-to <target-hub-dir> [--dry-run] [--json]` | Safely sync v6 framework allowlist into another hub with SHA-256 preservation proof |
| `node tools/sdd-brain/cli.mjs verify-diff [featureId] [--strict]` | Check Write-Scope (`REUSE_ONLY`), regex + `ast-grep` banking invariants, duplicate primitives, missing tests, and code drift. `--strict` fails on warning-level AST findings |
| `node tools/sdd-brain/cli.mjs add-repo <url\|name> [--workspace <domain>] [--branch <branch>] [--name <name>] [--skip-tools]` | Clone new repo or warm-restore from `.detached/`, init CodeGraph (`-i`), compile Blueprint/DNA, and update `workspaces/<domain>.code-workspace` |
| `node tools/sdd-brain/cli.mjs remove-repo <name> [--workspace <domain>] [--delete] [--force] [--skip-tools]` | Guard uncommitted changes, archive Blueprint/DNA, clean `.code-workspace`, detach to `.detached/` (or delete with `--delete`), and rebuild index |
| `node tools/sdd-brain/cli.mjs test [--unit-only]` | Run isolated unit tests (incl. repo-manager lifecycle), MCP JSON-RPC smoke test, and live workspace health checks |
| `node tools/sdd-brain/cli.mjs status` | Print compact JSON status overview |

## Exposed MCP Tools (`sdd-brain`)

1. `sdd_get_context` — Guaranteed-latest specs, readiness gate, and dirty repos (`<20ms` barrier).
2. `sdd_check_drift` — Code drift alerts, detached repo notes, 10-point gaps, PII alerts, and memory stats.
3. `sdd_traceability_matrix` — Full `BRD -> FSD -> LLD -> TASK -> Code` matrix and gap breakdown.
4. `sdd_partition_feature` — 0-token bilingual Vertical Slice Partitioner (`Top 1-4` repos, `Top 15` symbols).
5. `sdd_record_lesson` — Cache-safe append to `.kiro/memory/episodes.jsonl` (never edits `.kiro/steering/` mid-task).
6. `sdd_save_checkpoint` — Saves compact checkpoint (`.kiro/memory/checkpoints/<feature>.json` + `SESSION-HANDOFF.md <=600t`) with SDD hashes & repo HEADs.
7. `sdd_resume_context` — New-chat 0-re-ingest entrypoint returning Resume Packet (`<=800t`) with real-time delta since last checkpoint.

## ast-grep Corporate Banking Guardrails

Always invoke the binary as `ast-grep`. The two-letter alias collides with the Linux `setgroups` command. Rules live in `rules/ast-grep/` and are loaded by root `sgconfig.yml`.

| Rule ID | Severity | What it blocks |
| :--- | :--- | :--- |
| `java-no-float-money` | error | `double`/`float`/`Double`/`Float` on financial identifiers (`amount`, `fx`, `salary`, …) |
| `java-no-pii-logging` | error | Raw PII/secrets in SLF4J or `System.out`/`System.err` (masked wrappers allowed) |
| `java-banking-service-require-transactional` | warning | Mutating `*PaymentService*` / transfer / approval / FX / payroll / disbursement / onboarding methods without `@Transactional` |
| `java-core-call-require-idempotency` | warning | `*Client.post*` / `transfer*` / `execute*` and `*Gateway.send*` without an idempotency or request-id argument |
| `angular-mfe-no-localstorage-auth` | error | `localStorage` / `sessionStorage` auth, JWT, CIF, org, session, role keys |
| `angular-mfe-no-cross-mfe-import` | error | Direct imports of sibling remotes (`mfe-*`, `@mfe/…`) |

```bash
ast-grep --version
ast-grep test -c sgconfig.yml
node tools/sdd-brain/cli.mjs verify-diff <FEATURE_ID>
```

If `ast-grep` is missing, `verify-diff` logs one `[INFO]` line and keeps the existing regex checks.

## Multi-Dialect SDD Presets

`sdd-schema.config.json` lets `sdd-brain` read existing specs without rewriting Markdown:

| Preset | Typical layout | Canonical layers |
| :--- | :--- | :--- |
| `phase-folders` | hub `sdd/{requirements,design,development,testing}/` | BRD / FSD / LLD / DEV / TEST |
| `kiro-ears` | `<repo>/.kiro/specs/<feature>/{requirements,design,tasks}.md` | FSD (`REQ-N` / EARS `REQ-N.M`) / LLD / DEV |
| `openspec` | `<repo>/openspec/changes/<change-id>/` | `proposal.md` BRD, `specs/*/spec.md` FSD, design LLD, tasks DEV |
| `jira-hybrid` | `<repo>/docs/<TICKET-ID>/` | Ticket folders using `BR-`/`FR-`/`US-`/`AC-` plus custom keys (`CORP-456`) |

On a new machine: `node tools/sdd-brain/cli.mjs init-schema --dry-run` then `--force`, then `sync`.

## 10-Point Gap Engine + Zero-Slop LLD Quality Linter

- **Traceability & Spec Gaps:** `UNCOVERED_BR` · `UNCOVERED_FR` · `UNMAPPED_LLD` · `GHOST_REF` · `CODE_DRIFT` (downgraded to `INFO: REPO_DETACHED` when a repo is temporarily removed) · `SCOPE_CREEP` · `AMBIGUOUS_SPEC` · `NUMERIC_CONFLICT` · `MISSING_BANKING_INVARIANT` · `UNANCHORED_LLD` (now also accepts `[OPERATION:]`)
- **LLD Quality Gates (0-token):** `LLD_TOKEN_BLOAT` (`HIGH`) · `LLD_PSEUDOCODE_BLOAT` (`HIGH`) · `LLD_INTERNAL_DUPLICATION` (`HIGH`) · `LLD_AI_SLOP` (`WARN`) · `LLD_COPIED_FSD` (`WARN`) · `LLD_MISSING_NON_GOALS` (`WARN`)
