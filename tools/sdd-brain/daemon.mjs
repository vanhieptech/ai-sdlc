// tools/sdd-brain/daemon.mjs
// 3-Lane FSEvents Real-Time Daemon + Repo Lifecycle Manager (Add / Remove / Re-add)
// Zero external dependencies (Node.js 20+ pure ESM)
import fs from 'node:fs';
import path from 'node:path';
import {
  HUB_DIR, WORKSPACE_ROOT, SDD_DIR, STEERING_DIR, EPISODES_FILE, IGNORE_DIRS,
  discoverRepos, syncAll, notifyMac
} from './sdd-engine.mjs';
import { compileArchitecture } from './domain-compiler.mjs';
import { loadSchemaConfig, isConfiguredSddPath } from './schema-adapter.mjs';

const watchers = new Map();
let timerSdd = null;
let timerCode = null;
let timerGit = null;
let isSyncing = false;
let queuedOptions = null;
let lastHealthSig = '';

function isSddMarkdownEvent(filename = '') {
  if (!filename || !filename.endsWith('.md')) return false;
  const config = loadSchemaConfig(HUB_DIR);
  return isConfiguredSddPath(filename, config);
}

function isIgnoredPath(filename = '') {
  if (!filename) return true;
  if (isSddMarkdownEvent(filename)) return false;
  const parts = filename.split(path.sep);
  if (parts.some(p => IGNORE_DIRS.has(p))) return true;
  if (parts.includes('.kiro') && !parts.includes('specs')) return true;
  if (/(\.swp|\.tmp|~|\.DS_Store|\.lock)$/.test(filename)) return true;
  return false;
}

function runSyncQueued(options = {}) {
  if (isSyncing) {
    queuedOptions = {
      rebuildGraphify: Boolean(queuedOptions?.rebuildGraphify || options.rebuildGraphify),
      autoInitCodegraph: Boolean(queuedOptions?.autoInitCodegraph || options.autoInitCodegraph),
      recompileDomains: Boolean(queuedOptions?.recompileDomains || options.recompileDomains)
    };
    return;
  }

  isSyncing = true;
  try {
    if (options.recompileDomains) {
      const compiled = compileArchitecture();
      console.log(`[sdd-daemon] Compiled ${compiled.repos.length} blueprints & ${compiled.symbols.length} symbols in ${compiled.durationMs}ms`);
    }
    const state = syncAll(options);
    const gapCount = (state.traceabilityGaps || []).length;
    const blockers = (state.traceabilityGaps || []).filter(g => g.severity === 'BLOCKER').length;
    const piiCount = state.piiAlerts.length;
    const driftCount = state.driftAlerts.length;
    const hasAlert = piiCount > 0 || driftCount > 0 || blockers > 0;
    const sig = `${piiCount}|${driftCount}|${blockers}`;

    if (sig !== lastHealthSig) {
      const hadPrev = lastHealthSig !== '';
      const prevHadAlert = hadPrev && lastHealthSig !== '0|0|0';
      lastHealthSig = sig;
      if (piiCount > 0) {
        notifyMac('SDD Brain: INFOSEC ALERT', `PII/Secret detected in ${state.piiAlerts[0].doc}`);
      } else if (driftCount > 0) {
        notifyMac('SDD Brain: Spec Drift', `${driftCount} drift alert(s): ${state.driftAlerts[0].reason}`);
      } else if (blockers > 0) {
        const first = state.traceabilityGaps.find(g => g.severity === 'BLOCKER');
        notifyMac('SDD Brain: Blocker Gap', `${blockers} blocker(s): ${first.type} (${first.id})`);
      } else if (prevHadAlert && !hasAlert) {
        notifyMac('SDD Brain: Recovered', 'All BLOCKER gaps, drift, and PII alerts cleared.');
      }
    }
    console.log(`[sdd-daemon] Synced in ${state.durationMs}ms | Gaps:${gapCount} (Blockers:${blockers}) | Drift:${driftCount} | PII:${piiCount} | Repos:${Object.keys(state.repos).length}`);
  } catch (err) {
    console.error('[sdd-daemon] Sync error:', err.message);
  } finally {
    isSyncing = false;
    if (queuedOptions) {
      const next = queuedOptions;
      queuedOptions = null;
      runSyncQueued(next);
    }
  }
}

function attachRepoWatchers(repoName) {
  if (watchers.has(`repo:${repoName}`)) return;
  const repoDir = path.join(WORKSPACE_ROOT, repoName);

  // Lane 2: Local uncommitted code edits (2s debounce)
  try {
    const codeWatcher = fs.watch(repoDir, { recursive: true }, (_event, filename) => {
      if (!filename) return;
      if (isSddMarkdownEvent(filename)) {
        clearTimeout(timerSdd);
        timerSdd = setTimeout(() => runSyncQueued({ rebuildGraphify: false }), 400);
        return;
      }
      if (isIgnoredPath(filename)) return;
      const shouldRecompile = /(common|shared|core|controller|enum|routes|federation\.config|service|validator)/i.test(filename);
      clearTimeout(timerCode);
      timerCode = setTimeout(() => runSyncQueued({ rebuildGraphify: false, recompileDomains: shouldRecompile }), 2000);
    });
    watchers.set(`repo:${repoName}`, codeWatcher);
  } catch (e) {
    console.warn(`[sdd-daemon] Cannot watch code in ${repoName}: ${e.message}`);
  }

  // Lane 3: .git/logs/HEAD changes (1.5s debounce, never touches .git/hooks/)
  const gitLogsDir = path.join(repoDir, '.git/logs');
  if (fs.existsSync(gitLogsDir)) {
    try {
      const gitWatcher = fs.watch(gitLogsDir, (_event, filename) => {
        if (filename !== 'HEAD') return;
        clearTimeout(timerGit);
        timerGit = setTimeout(() => {
          console.log(`[sdd-daemon] Git HEAD changed in ${repoName} -> rebuilding Graphify (--code-only) & Blueprints`);
          runSyncQueued({ rebuildGraphify: true, autoInitCodegraph: true, recompileDomains: true });
        }, 1500);
      });
      watchers.set(`git:${repoName}`, gitWatcher);
    } catch (e) {
      console.warn(`[sdd-daemon] Cannot watch git HEAD in ${repoName}: ${e.message}`);
    }
  }
}

function detachRepoWatchers(repoName) {
  for (const key of [`repo:${repoName}`, `git:${repoName}`]) {
    if (watchers.has(key)) {
      watchers.get(key).close();
      watchers.delete(key);
    }
  }
  const genDir = path.join(SDD_DIR, 'domains/_generated');
  const archDir = path.join(SDD_DIR, 'domains/_archived');
  fs.mkdirSync(archDir, { recursive: true });
  for (const suffix of ['blueprint.md', 'dna.md']) {
    const src = path.join(genDir, `${repoName}.${suffix}`);
    if (fs.existsSync(src)) {
      fs.renameSync(src, path.join(archDir, `${repoName}.${suffix}`));
    }
  }
  console.log(`[sdd-daemon] Repo detached cleanly: ${repoName} (watchers closed, blueprint & DNA archived)`);
}

export function startDaemon() {
  console.log(`[sdd-daemon] Starting Real-Time SDD v5+ Engine at ${WORKSPACE_ROOT}`);
  fs.mkdirSync(SDD_DIR, { recursive: true });

  runSyncQueued({ rebuildGraphify: false, autoInitCodegraph: true, recompileDomains: true });

  // Lane 1: SDD Markdown edits (400ms debounce, ignores _generated and _archived)
  watchers.set('sdd', fs.watch(SDD_DIR, { recursive: true }, (_event, filename) => {
    if (!filename || !filename.endsWith('.md') || filename.includes('_generated') || filename.includes('_archived')) return;
    clearTimeout(timerSdd);
    timerSdd = setTimeout(() => runSyncQueued({ rebuildGraphify: false }), 400);
  }));

  if (fs.existsSync(STEERING_DIR)) {
    watchers.set('steering', fs.watch(STEERING_DIR, { recursive: true }, (_event, filename) => {
      if (!filename || !filename.endsWith('.md')) return;
      clearTimeout(timerSdd);
      timerSdd = setTimeout(() => runSyncQueued({ rebuildGraphify: false }), 400);
    }));
  }

  watchers.set('schema-config', fs.watch(HUB_DIR, (_event, filename) => {
    if (filename !== 'sdd-schema.config.json') return;
    clearTimeout(timerSdd);
    timerSdd = setTimeout(() => runSyncQueued({ rebuildGraphify: false }), 400);
  }));

  const memoryDir = path.dirname(EPISODES_FILE);
  if (fs.existsSync(memoryDir)) {
    watchers.set('episodes', fs.watch(memoryDir, (_event, filename) => {
      if (filename !== 'episodes.jsonl') return;
      clearTimeout(timerSdd);
      timerSdd = setTimeout(() => runSyncQueued({ rebuildGraphify: false }), 400);
    }));
  }

  for (const r of discoverRepos()) attachRepoWatchers(r);

  // Repo Lifecycle Manager: Add / Remove / Re-add repos in WORKSPACE_ROOT
  watchers.set('workspace-root', fs.watch(WORKSPACE_ROOT, (_event, filename) => {
    if (!filename || IGNORE_DIRS.has(filename)) return;
    setTimeout(() => {
      const repoGit = path.join(WORKSPACE_ROOT, filename, '.git');
      const isPresent = fs.existsSync(repoGit);
      const isWatched = watchers.has(`repo:${filename}`);
      if (isPresent && !isWatched) {
        console.log(`[sdd-daemon] Repo attached/re-attached: ${filename} -> auto-attaching`);
        attachRepoWatchers(filename);
        runSyncQueued({ rebuildGraphify: true, autoInitCodegraph: true, recompileDomains: true });
      } else if (!isPresent && isWatched) {
        detachRepoWatchers(filename);
        runSyncQueued({ rebuildGraphify: true, autoInitCodegraph: false, recompileDomains: true });
      }
    }, 2000);
  }));

  process.on('SIGINT', () => { watchers.forEach(w => w.close()); process.exit(0); });
  process.on('SIGTERM', () => { watchers.forEach(w => w.close()); process.exit(0); });
}
