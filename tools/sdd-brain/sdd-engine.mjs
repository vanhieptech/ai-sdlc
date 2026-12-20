// tools/sdd-brain/sdd-engine.mjs
// v5+ 10-Point Gap Engine, 4-Layer Traceability, Repo Lifecycle, PII Scanner & Diff Verifier
// Zero external dependencies (Node.js 20+ pure ESM)
import { execSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  resolveAstGrepBin,
  resolveSgConfigPath,
  scanFilesWithAstGrep,
  findingOverlapsLines,
  findingLineRange,
  normalizeAstGrepSeverity
} from './ast-grep-scan.mjs';
import {
  loadSchemaConfig,
  discoverSddDocuments,
  adaptDocuments,
  schemaConfigPath
} from './schema-adapter.mjs';
import { lintLldContent } from './lld-quality-linter.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const HUB_DIR = process.env.SDD_HUB_DIR
  ? path.resolve(process.env.SDD_HUB_DIR)
  : path.resolve(__dirname, '../..');
export const WORKSPACE_ROOT = process.env.SDD_WORKSPACE_ROOT
  ? path.resolve(process.env.SDD_WORKSPACE_ROOT)
  : path.resolve(HUB_DIR, '..');
export const SDD_DIR = path.join(HUB_DIR, 'sdd');
export const STEERING_DIR = path.join(HUB_DIR, '.kiro/steering');
export const MEMORY_DIR = path.join(HUB_DIR, '.kiro/memory');
export const STATE_FILE = path.join(MEMORY_DIR, 'sdd-state.json');
export const DASHBOARD_FILE = path.join(MEMORY_DIR, 'LIVE-DASHBOARD.md');
export const TRACE_REPORT_FILE = path.join(MEMORY_DIR, 'TRACEABILITY-REPORT.md');
export const EPISODES_FILE = path.join(MEMORY_DIR, 'episodes.jsonl');
export const GRAPHIFY_JSON = path.join(WORKSPACE_ROOT, 'graphify-out/graph.json');

export const IGNORE_DIRS = new Set([
  'node_modules', '.git', 'target', 'build', 'dist', '.angular',
  '.codegraph', 'graphify-out', 'coverage', '_generated', '_archived', '.detached',
  path.basename(HUB_DIR)
]);

const EXTRA_PATHS = [
  path.dirname(process.execPath),
  path.join(os.homedir(), '.local/bin'),
  '/opt/homebrew/bin',
  '/usr/local/bin',
  '/usr/bin',
  '/bin'
];

const CLOUD_LLM_ENV_KEYS = ['OPENAI_API_KEY', 'ANTHROPIC_API_KEY', 'GEMINI_API_KEY', 'GOOGLE_API_KEY'];
const CLEAN_ENV = { ...process.env };
for (const key of CLOUD_LLM_ENV_KEYS) delete CLEAN_ENV[key];

export const ENRICHED_ENV = {
  ...CLEAN_ENV,
  PATH: [...new Set([...EXTRA_PATHS, ...(process.env.PATH || '').split(':').filter(Boolean)])].join(':')
};

const PII_PATTERNS = [
  { name: 'JWT', rx: /eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/ },
  { name: 'PrivateKey', rx: /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/ },
  { name: 'AwsAccessKey', rx: /\bAKIA[0-9A-Z]{16}\b/ },
  { name: 'Secret', rx: /\b(?:password|client_secret|api_key)\s*[:=]\s*["']?[^\s"']{8,}/i },
  { name: 'BankAccountOrCIF', rx: /\b(?:cif|account_number|stk|cccd)\s*[:=]\s*["']?\d{10,14}\b/i }
];

const LAYER_ID_PREFIXES = {
  BRD: ['BR'],
  FSD: ['FR', 'AC', 'US', 'REQ'],
  LLD: ['LLD', 'HLD', 'API', 'EVT'],
  DEV: ['TASK'],
  TEST: ['TC']
};

const BANKING_INVARIANT_CHECKS = [
  {
    name: 'Tenant Isolation (CIF / organizationId)',
    triggerRx: /\b(cif|organization|tenant|corporate|doanh nghiệp|merchant|payroll|fx|transfer)\b/i,
    requiredRx: /\b(organizationId|cifNumber|tenant|cif\s*isolation|corpId)\b/i
  },
  {
    name: 'Financial Precision (BigDecimal & RoundingMode)',
    triggerRx: /\b(fx|tỷ giá|amount|money|fee|salary|payroll|số tiền|phí|quote)\b/i,
    requiredRx: /\b(BigDecimal|RoundingMode|ISO-4217)\b/i
  },
  {
    name: 'Segregation of Duties (Maker-Checker)',
    triggerRx: /\b(approv|duyệt|checker|maker|authoriz|phê duyệt)\b/i,
    requiredRx: /\b(maker[- ]?checker|segregation|cannot approve own|ROLE_APPROVER|four[- ]?eyes|SoD)\b/i
  },
  {
    name: 'Idempotency & Core Timeout (SUSPECT state)',
    triggerRx: /\b(core banking|payment|transfer|hạch toán|disburse|payroll|posting|thanh toán|settlement)\b/i,
    requiredRx: /\b(idempotency|idempotencyKey|X-Idempotency-Key|SUSPECT|reconcil)\b/i
  },
  {
    name: 'Cut-off / TTL Timezone (Asia/Ho_Chi_Minh)',
    triggerRx: /\b(cut[- ]?off|ttl|expir|hết hạn|value date|schedule)\b/i,
    requiredRx: /\b(Asia\/Ho_Chi_Minh|UTC|Instant|OffsetDateTime|serverTime|X-Server-Time)\b/i
  }
];

export function sh(cmd, cwd = WORKSPACE_ROOT) {
  try {
    return execSync(cmd, { cwd, env: ENRICHED_ENV, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  } catch {
    return null;
  }
}

export function atomicWrite(targetPath, content) {
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  const tmp = `${targetPath}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, content);
  fs.renameSync(tmp, targetPath);
}

function makeIgnoreSet(hubDir) {
  const set = new Set(IGNORE_DIRS);
  if (hubDir) set.add(path.basename(hubDir));
  return set;
}

function walk(dir, pred, ignoreSet = IGNORE_DIRS, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (ignoreSet.has(e.name)) continue;
    const full = path.join(dir, e.name);
    if (e.isDirectory()) walk(full, pred, ignoreSet, out);
    else if (pred(e.name, full)) out.push(full);
  }
  return out;
}

function sha256(str) {
  return crypto.createHash('sha256').update(str).digest('hex').slice(0, 16);
}

function extractQuantifiers(text) {
  const result = { clock: new Set(), seconds: new Set(), percent: new Set() };
  for (const m of text.matchAll(/\b([01]?\d|2[0-3]):([0-5]\d)\b/g)) {
    result.clock.add(`${m[1].padStart(2, '0')}:${m[2]}`);
  }
  for (const m of text.matchAll(/\b(\d+)\s*(?:s\b|sec(?:onds?)?\b|giây\b)/gi)) {
    result.seconds.add(`${m[1]}s`);
  }
  for (const m of text.matchAll(/\b(\d+(?:\.\d+)?)\s*%/g)) {
    result.percent.add(`${m[1]}%`);
  }
  return {
    clock: [...result.clock],
    seconds: [...result.seconds],
    percent: [...result.percent]
  };
}

export function parseFrontmatter(raw) {
  const m = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!m) return {};
  const meta = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = line.match(/^([\w-]+)\s*:\s*(.+)$/);
    if (kv) meta[kv[1].trim().toLowerCase()] = kv[2].trim().replace(/^['"]|['"]$/g, '');
  }
  return meta;
}

function detectPhaseAndLayer(relPath, frontmatter) {
  const parts = relPath.split(path.sep);
  const topDir = (parts[0] || '').toLowerCase();
  const fileName = path.basename(relPath, '.md').toLowerCase();

  let phase = 'general';
  if (/^(\d+[-_])?(brd|business|requirements?|req|fsd)$/.test(topDir)) phase = 'requirements';
  else if (/^(\d+[-_])?(design|lld|hld|arch(itecture)?)$/.test(topDir)) phase = 'design';
  else if (/^(\d+[-_])?(development|dev|impl(ementation)?|tasks?)$/.test(topDir)) phase = 'development';
  else if (/^(\d+[-_])?(testing|tests?|qa)$/.test(topDir)) phase = 'testing';
  else if (topDir === 'domains') phase = 'domains';

  if (frontmatter.layer) {
    const explicit = frontmatter.layer.toUpperCase();
    if (['BRD', 'FSD', 'LLD', 'DEV', 'TEST', 'OTHER'].includes(explicit)) return { phase, layer: explicit };
  }

  if (phase === 'requirements') {
    if (/^(\d+[-_])?(brd|business)$/.test(topDir) || /(^|[-_])brd($|[-_])|business/.test(fileName)) {
      return { phase, layer: 'BRD' };
    }
    if (/gap[-_]?clarification/.test(fileName)) {
      return { phase, layer: 'OTHER' };
    }
    return { phase, layer: 'FSD' };
  }
  if (phase === 'design') return { phase, layer: 'LLD' };
  if (phase === 'development') return { phase, layer: 'DEV' };
  if (phase === 'testing') return { phase, layer: 'TEST' };
  return { phase, layer: 'OTHER' };
}

function detectFeatureId(relPath, phase, frontmatter) {
  if (frontmatter.feature) return frontmatter.feature;
  const parts = relPath.split(path.sep);
  if (['requirements', 'design', 'development', 'testing'].includes(phase) && parts.length >= 3) {
    return parts[1];
  }
  const base = path.basename(relPath, '.md');
  const ticketPrefix = base.match(/^([A-Z]{2,10}-\d+(?:-[a-z0-9-]+)?)/i);
  if (ticketPrefix) return ticketPrefix[1].replace(/-(brd|fsd|lld|hld|design|tasks?|dev|test|req)$/i, '');
  return base;
}

function extractLayerItems(raw, layer) {
  const ownPrefixes = LAYER_ID_PREFIXES[layer] || [];
  const allIdRx = /\b(BR|FR|AC|US|REQ|LLD|HLD|API|EVT|TASK|TC)-\d+\b/g;
  const defined = new Map();
  const docRefs = new Set();

  if (ownPrefixes.length === 0) return { defined: [], docRefs: [] };

  const ownRx = new RegExp(`\\b(?:${ownPrefixes.join('|')})-\\d+\\b`);
  const lines = raw.split(/\r?\n/);
  let currentId = null;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineNo = i + 1;
    const isDefLine = /^\s*(?:#{1,6}\s+|[-*+]\s+(?:\[[ xX]\]\s+)?|\|\s*)\**(?:BR|FR|AC|US|REQ|LLD|HLD|API|EVT|TASK|TC)-\d+\b/.test(line);
    const ownMatch = isDefLine ? line.match(ownRx) : null;

    if (ownMatch) {
      currentId = ownMatch[0];
      const isChecked = /^\s*[-*+]\s+\[[xX]\]/.test(line);
      const isUnchecked = /^\s*[-*+]\s+\[\s\]/.test(line);
      if (!defined.has(currentId)) {
        defined.set(currentId, {
          id: currentId, layer, line: lineNo,
          text: line,
          refs: new Set(), symbols: new Set(), newSymbols: new Set(), operations: new Set(),
          verifiedFiles: [],
          done: isChecked ? true : (isUnchecked ? false : null)
        });
      }
    } else if (/^\s*#{1,6}\s+/.test(line)) {
      currentId = null;
    } else if (currentId && defined.has(currentId) && line.trim()) {
      defined.get(currentId).text += ' ' + line.trim();
    }

    for (const m of line.matchAll(allIdRx)) {
      const foundId = m[0];
      const prefix = foundId.split('-')[0];
      if (!ownPrefixes.includes(prefix)) {
        docRefs.add(foundId);
        if (currentId && defined.has(currentId)) defined.get(currentId).refs.add(foundId);
      }
    }

    if (currentId && defined.has(currentId)) {
      const item = defined.get(currentId);
      for (const sm of line.matchAll(/\[SYMBOL:\s*([A-Za-z_][\w$]*)\s*\]/g)) item.symbols.add(sm[1]);
      for (const nm of line.matchAll(/\[NEW_SYMBOL:\s*([A-Za-z_][\w$]*)\s*\]/g)) item.newSymbols.add(nm[1]);
      for (const om of line.matchAll(/\[OPERATION:\s*([A-Za-z_][\w$]*)\s*\]/g)) item.operations.add(om[1]);
      for (const vm of line.matchAll(/\[VERIFIED:\s*([A-Za-z0-9_.-]+\.(?:java|ts|sql|yml|yaml))(?::(\d+))?\s*\]/g)) {
        item.verifiedFiles.push({ file: vm[1], line: vm[2] ? Number(vm[2]) : null });
      }
    }
  }

  return {
    defined: [...defined.values()].map(d => ({
      id: d.id, layer: d.layer, line: d.line,
      quantifiers: extractQuantifiers(d.text),
      refs: [...d.refs],
      symbols: [...d.symbols],
      newSymbols: [...d.newSymbols],
      operations: [...d.operations],
      verifiedFiles: d.verifiedFiles,
      done: d.done
    })),
    docRefs: [...docRefs]
  };
}

function scanPiiTypes(text) {
  const hits = [];
  for (const p of PII_PATTERNS) {
    if (p.rx.test(text)) hits.push(p.name);
  }
  return hits;
}

function parseSddFile(absPath, sddDir, rawIn) {
  const raw = rawIn ?? fs.readFileSync(absPath, 'utf8');
  const rel = path.relative(sddDir, absPath);
  const frontmatter = parseFrontmatter(raw);
  const { phase, layer } = detectPhaseAndLayer(rel, frontmatter);
  const featureId = ['requirements', 'design', 'development', 'testing'].includes(phase)
    ? detectFeatureId(rel, phase, frontmatter)
    : null;

  const { defined, docRefs } = extractLayerItems(raw, layer);
  const symbols = [...new Set([...raw.matchAll(/\[SYMBOL:\s*([A-Za-z_][\w$]*)\s*\]/g)].map(m => m[1]))];
  const operations = [...new Set([...raw.matchAll(/\[OPERATION:\s*([A-Za-z_][\w$]*)\s*\]/g)].map(m => m[1]))];
  const verifiedFiles = [...raw.matchAll(/\[VERIFIED:\s*([A-Za-z0-9_.-]+\.(?:java|ts|sql|yml|yaml))(?::(\d+))?\s*\]/g)]
    .map(m => ({ file: m[1], line: m[2] ? Number(m[2]) : null }));
  const endpoints = [...new Set([...raw.matchAll(/\b(GET|POST|PUT|DELETE|PATCH)\s+(\/[\w\-/{}:.]+)/g)].map(m => `${m[1]} ${m[2]}`))];
  const topics = [...new Set([...raw.matchAll(/topic:([a-zA-Z0-9._-]+)/g)].map(m => m[1]))];

  const tasksDone = (raw.match(/^\s*-\s*\[[xX]\]/gm) || []).length;
  const tasksTodo = (raw.match(/^\s*-\s*\[\s\]/gm) || []).length;

  const ambiguous = [];
  if (layer !== 'OTHER') {
    raw.split(/\r?\n/).forEach((line, idx) => {
      if (/(\[AMBIGUOUS\]|\bTBD\b|\bTBA\b|\bTODO\b|\?\?\?)/i.test(line)) {
        ambiguous.push({ line: idx + 1, text: line.trim().slice(0, 140) });
      }
    });
  }

  return {
    rel, phase, layer, featureId,
    title: raw.match(/^#\s+(.+)$/m)?.[1]?.trim() || path.basename(absPath, '.md'),
    hash: sha256(raw),
    rawLength: raw.length,
    rawText: raw,
    mtimeMs: fs.statSync(absPath).mtimeMs,
    tokens: Math.ceil(raw.length / 3.8),
    definedItems: defined,
    docRefs, symbols, operations, verifiedFiles, endpoints, topics,
    tasksDone, tasksTodo, ambiguous,
    piiViolations: scanPiiTypes(raw)
  };
}

function pct(covered, total) {
  return total === 0 ? null : Math.round((covered / total) * 100);
}

// ---------------------------------------------------------------------------
// Injectable Factory Engine (Real Workspace + Isolated os.tmpdir() Unit Tests)
// ---------------------------------------------------------------------------
export function createEngine(overrides = {}) {
  const hubDir = overrides.hubDir || HUB_DIR;
  const workspaceRoot = overrides.workspaceRoot || WORKSPACE_ROOT;
  const sddDir = overrides.sddDir || path.join(hubDir, 'sdd');
  const steeringDir = overrides.steeringDir || path.join(hubDir, '.kiro/steering');
  const memoryDir = overrides.memoryDir || path.join(hubDir, '.kiro/memory');
  const stateFile = overrides.stateFile || path.join(memoryDir, 'sdd-state.json');
  const dashboardFile = overrides.dashboardFile || path.join(memoryDir, 'LIVE-DASHBOARD.md');
  const traceReportFile = overrides.traceReportFile || path.join(memoryDir, 'TRACEABILITY-REPORT.md');
  const episodesFile = overrides.episodesFile || path.join(memoryDir, 'episodes.jsonl');
  const graphifyJson = overrides.graphifyJson || path.join(workspaceRoot, 'graphify-out/graph.json');
  const ignoreSet = makeIgnoreSet(hubDir);
  const schemaConfig = overrides.schemaConfig || loadSchemaConfig(hubDir);

  function listDiscoveredDocs() {
    return discoverSddDocuments({
      hubDir,
      workspaceRoot,
      repos: discoverReposLocal(),
      config: schemaConfig,
      ignoreDirs: ignoreSet
    });
  }

  function parsePhaseDoc(docMeta, raw) {
    return parseSddFile(docMeta.absPath, sddDir, raw);
  }

  function loadAdaptedDocs() {
    const metas = listDiscoveredDocs();
    const docs = adaptDocuments(metas, schemaConfig, parsePhaseDoc);
    for (const doc of docs) {
      if (!doc.piiViolations) doc.piiViolations = scanPiiTypes(doc.rawText || '');
    }
    return docs;
  }

  function discoverReposLocal() {
    if (!fs.existsSync(workspaceRoot)) return [];
    return fs.readdirSync(workspaceRoot, { withFileTypes: true })
      .filter(d => d.isDirectory() && !ignoreSet.has(d.name) && fs.existsSync(path.join(workspaceRoot, d.name, '.git')))
      .map(d => d.name)
      .sort();
  }

  function loadState() {
    const empty = { schemaVersion: 0, lastSyncMs: 0, fileHashes: {}, features: {}, domains: {}, repos: {}, repoRegistry: {}, citedAbsPaths: [] };
    if (!fs.existsSync(stateFile)) return empty;
    try { return JSON.parse(fs.readFileSync(stateFile, 'utf8')); }
    catch { return empty; }
  }

  function checkStalenessLocal() {
    const state = loadState();
    const lastSync = state.lastSyncMs || 0;
    const reasons = [];

    if (state.schemaVersion !== 5) reasons.push('schema:v5');

    const seenRels = new Set();
    for (const meta of listDiscoveredDocs()) {
      const rel = meta.relPath;
      seenRels.add(rel);
      if (fs.statSync(meta.absPath).mtimeMs > lastSync || !state.fileHashes?.[rel]) {
        reasons.push(`sdd:${rel}`);
      }
    }
    for (const prevRel of Object.keys(state.fileHashes || {})) {
      if (!seenRels.has(prevRel)) reasons.push(`sdd-deleted:${prevRel}`);
    }
    const cfgPath = schemaConfigPath(hubDir);
    if (fs.existsSync(cfgPath) && fs.statSync(cfgPath).mtimeMs > lastSync) {
      reasons.push('schema:sdd-schema.config.json');
    }
    const activeRepos = discoverReposLocal();
    const activeSet = new Set(activeRepos);
    for (const r of activeRepos) {
      const headLog = path.join(workspaceRoot, r, '.git/logs/HEAD');
      if (fs.existsSync(headLog) && fs.statSync(headLog).mtimeMs > lastSync) reasons.push(`git:${r}`);
      if (!state.repos?.[r]) reasons.push(`new-repo:${r}`);
    }
    for (const [prevRepo, entry] of Object.entries(state.repoRegistry || {})) {
      if (entry.status === 'ACTIVE' && !activeSet.has(prevRepo)) {
        reasons.push(`repo-detached:${prevRepo}`);
      }
    }
    for (const abs of (state.citedAbsPaths || [])) {
      if (!fs.existsSync(abs) || fs.statSync(abs).mtimeMs > lastSync) {
        reasons.push(`code:${path.basename(abs)}`);
      }
    }
    for (const f of walk(steeringDir, n => n.endsWith('.md'), ignoreSet)) {
      if (fs.statSync(f).mtimeMs > lastSync) {
        reasons.push(`steering:${path.relative(steeringDir, f)}`);
      }
    }
    if (fs.existsSync(episodesFile) && fs.statSync(episodesFile).mtimeMs > lastSync) {
      reasons.push('memory:episodes.jsonl');
    }
    return { stale: reasons.length > 0, reasons, state };
  }

  function verifyDocCodeAnchors(doc, fileIndex, graphSymbols, dirtyBasenames, citedAbsSet, detachedFiles = new Set(), detachedSymbols = new Set()) {
    let totalAnchors = 0;
    let validAnchors = 0;
    let touchedByLocalEdits = false;
    const codeDrift = [];
    const detachedNotes = [];

    for (const ref of doc.verifiedFiles) {
      totalAnchors++;
      if (dirtyBasenames.has(ref.file)) touchedByLocalEdits = true;
      const hits = fileIndex.get(ref.file);
      if (!hits || hits.length === 0) {
        if (detachedFiles.has(ref.file)) {
          detachedNotes.push({ type: 'REPO_DETACHED', severity: 'INFO', id: ref.file, doc: doc.rel, detail: `Cited file belongs to DETACHED repo (skipped): ${ref.file}` });
        } else {
          codeDrift.push({ type: 'CODE_DRIFT', severity: 'BLOCKER', id: ref.file, doc: doc.rel, reason: `Missing cited file: ${ref.file}` });
        }
        continue;
      }
      hits.forEach(h => citedAbsSet.add(h.abs));
      if (ref.line) {
        const okLine = hits.some(h => fs.readFileSync(h.abs, 'utf8').split('\n').length + 10 >= ref.line);
        if (!okLine) {
          codeDrift.push({ type: 'CODE_DRIFT', severity: 'HIGH', id: `${ref.file}:${ref.line}`, doc: doc.rel, reason: `Line drift: ${ref.file}:${ref.line}` });
          continue;
        }
      }
      validAnchors++;
    }
    if (graphSymbols.size > 0) {
      for (const sym of doc.symbols) {
        totalAnchors++;
        if (graphSymbols.has(sym)) validAnchors++;
        else if (detachedSymbols.has(sym)) {
          detachedNotes.push({ type: 'REPO_DETACHED', severity: 'INFO', id: sym, doc: doc.rel, detail: `Cited symbol belongs to DETACHED repo (skipped): ${sym}` });
        } else {
          codeDrift.push({ type: 'CODE_DRIFT', severity: 'BLOCKER', id: sym, doc: doc.rel, reason: `Missing symbol in codebase/Graphify: ${sym}` });
        }
      }
    }

    return { totalAnchors, validAnchors, touchedByLocalEdits, codeDrift, detachedNotes };
  }

  function buildFeatureTraceability(featId, docs, fileIndex, graphSymbols, dirtyBasenames, citedAbsSet, detachedFiles = new Set(), detachedSymbols = new Set()) {
    const byLayer = { BRD: [], FSD: [], LLD: [], DEV: [], TEST: [] };
    const itemById = new Map();
    const incomingRefs = new Map();

    const addEdge = (targetId, fromId, fromLayer, docRel) => {
      if (!incomingRefs.has(targetId)) incomingRefs.set(targetId, []);
      incomingRefs.get(targetId).push({ fromId, fromLayer, doc: docRel });
    };

    for (const doc of docs) {
      if (!byLayer[doc.layer]) continue;
      for (const item of doc.definedItems) {
        const enriched = { ...item, doc: doc.rel };
        byLayer[doc.layer].push(enriched);
        itemById.set(item.id, enriched);
        for (const target of item.refs) addEdge(target, item.id, doc.layer, doc.rel);
      }
      for (const target of doc.docRefs) {
        if (!doc.definedItems.some(it => it.refs.includes(target))) {
          addEdge(target, `file:${path.basename(doc.rel)}`, doc.layer, doc.rel);
        }
      }
    }

    const gaps = [];

    // [GAP 1] UNCOVERED_BR
    let brCovered = 0;
    for (const br of byLayer.BRD) {
      const links = (incomingRefs.get(br.id) || []).filter(e => e.fromLayer === 'FSD' || e.fromLayer === 'LLD');
      if (links.length > 0) brCovered++;
      else gaps.push({ type: 'UNCOVERED_BR', severity: 'BLOCKER', id: br.id, doc: br.doc, detail: 'BRD business rule not covered in FSD or LLD' });
    }

    // [GAP 2] UNCOVERED_FR
    const allowImplicitTaskToRequirement = Boolean(schemaConfig.gatePolicy?.allowImplicitTaskToRequirement);
    let frCovered = 0;
    for (const fr of byLayer.FSD) {
      const links = (incomingRefs.get(fr.id) || []).filter(e =>
        e.fromLayer === 'LLD' || (allowImplicitTaskToRequirement && e.fromLayer === 'DEV')
      );
      const childCovered = allowImplicitTaskToRequirement && byLayer.FSD.some(child =>
        child.id.startsWith(`${fr.id}.`) && (incomingRefs.get(child.id) || []).some(e => e.fromLayer === 'LLD' || e.fromLayer === 'DEV')
      );
      if (links.length > 0 || childCovered) frCovered++;
      else gaps.push({ type: 'UNCOVERED_FR', severity: 'BLOCKER', id: fr.id, doc: fr.doc, detail: 'FSD requirement/AC missing in design/ (LLD)' });
    }

    // [GAP 3] UNMAPPED_LLD + [GAP 10] UNANCHORED_LLD + [GAP 6] SCOPE_CREEP
    let lldCoveredByDev = 0;
    let lldAnchoredToCode = 0;
    for (const lld of byLayer.LLD) {
      const devLinks = (incomingRefs.get(lld.id) || []).filter(e => e.fromLayer === 'DEV');
      if (devLinks.length > 0) lldCoveredByDev++;
      else gaps.push({ type: 'UNMAPPED_LLD', severity: 'MEDIUM', id: lld.id, doc: lld.doc, detail: 'LLD item has no TASK in development/' });

      const hasAnchor = lld.symbols.length > 0 || lld.newSymbols.length > 0 || (lld.operations?.length || 0) > 0 || lld.verifiedFiles.length > 0;
      if (hasAnchor) lldAnchoredToCode++;
      else gaps.push({ type: 'UNANCHORED_LLD', severity: 'MEDIUM', id: lld.id, doc: lld.doc, detail: 'LLD item missing [SYMBOL:], [NEW_SYMBOL:], [OPERATION:], or [VERIFIED:] anchor' });

      if (lld.refs.length === 0 && (byLayer.BRD.length > 0 || byLayer.FSD.length > 0)) {
        gaps.push({ type: 'SCOPE_CREEP', severity: 'HIGH', id: lld.id, doc: lld.doc, detail: 'Orphan LLD design item with NO upstream BR/FR reference' });
      }
    }

    for (const task of byLayer.DEV) {
      const refsRequirement = (task.refs || []).some(r => /^(REQ|FR|AC|US)-/.test(r));
      if (task.refs.length === 0 && (byLayer.LLD.length > 0 || byLayer.FSD.length > 0)) {
        gaps.push({ type: 'SCOPE_CREEP', severity: 'HIGH', id: task.id, doc: task.doc, detail: 'Orphan DEV task with NO upstream LLD/FR reference' });
      } else if (!allowImplicitTaskToRequirement && refsRequirement && !(task.refs || []).some(r => /^(LLD|HLD|API|EVT)-/.test(r)) && byLayer.LLD.length > 0) {
        gaps.push({ type: 'SCOPE_CREEP', severity: 'HIGH', id: task.id, doc: task.doc, detail: 'DEV task references FSD directly without LLD mapping' });
      }
    }

    // [GAP 4] GHOST_REF
    for (const [targetId, sources] of incomingRefs.entries()) {
      if (!itemById.has(targetId)) {
        const first = sources[0];
        gaps.push({
          type: 'GHOST_REF', severity: 'BLOCKER', id: targetId, doc: first.doc,
          detail: `Referenced by ${first.fromId} (${first.fromLayer}) but ${targetId} is undefined in ${featId}`
        });
      }
    }

    // [GAP 7] AMBIGUOUS_SPEC
    for (const doc of docs) {
      for (const amb of doc.ambiguous) {
        gaps.push({
          type: 'AMBIGUOUS_SPEC', severity: 'HIGH', id: `${path.basename(doc.rel)}:${amb.line}`,
          doc: doc.rel, detail: `Unresolved ambiguity: ${amb.text}`
        });
      }
    }

    // [GAP 8] NUMERIC_CONFLICT
    for (const child of [...byLayer.FSD, ...byLayer.LLD]) {
      for (const refId of child.refs) {
        const parent = itemById.get(refId);
        if (!parent) continue;
        for (const kind of ['clock', 'seconds', 'percent']) {
          const pVals = parent.quantifiers?.[kind] || [];
          const cVals = child.quantifiers?.[kind] || [];
          if (pVals.length > 0 && cVals.length > 0) {
            const overlaps = cVals.some(v => pVals.includes(v));
            if (!overlaps) {
              gaps.push({
                type: 'NUMERIC_CONFLICT', severity: 'HIGH', id: `${parent.id}<->${child.id}`,
                doc: child.doc,
                detail: `Value conflict (${kind}): ${parent.id} specifies [${pVals.join(', ')}] vs ${child.id} specifies [${cVals.join(', ')}]`
              });
            }
          }
        }
      }
    }

    // [GAP 9] MISSING_BANKING_INVARIANT
    const invariantPack = schemaConfig.customOverrides?.invariantPack || 'corporate-banking';
    const reqText = docs.filter(d => d.layer === 'BRD' || d.layer === 'FSD').map(d => d.rawText || '').join('\n');
    const lldText = docs.filter(d => d.layer === 'LLD').map(d => d.rawText || '').join('\n');
    if (invariantPack === 'corporate-banking' && lldText.length > 0 && reqText.length > 0) {
      for (const inv of BANKING_INVARIANT_CHECKS) {
        if (inv.triggerRx.test(reqText) && !inv.requiredRx.test(lldText)) {
          gaps.push({
            type: 'MISSING_BANKING_INVARIANT', severity: 'HIGH', id: inv.name,
            doc: docs.find(d => d.layer === 'LLD')?.rel || 'design/',
            detail: `Requirements trigger banking rule "${inv.name}" but LLD does not address it`
          });
        }
      }
    }

    // [GAP 5] CODE_DRIFT (downgraded to INFO: REPO_DETACHED when file/symbol lives in a DETACHED repo)
    let totalAnchors = 0;
    let validAnchors = 0;
    let touchedByLocalEdits = false;
    const codeDrift = [];
    const detachedNotes = [];

    for (const doc of docs) {
      const res = verifyDocCodeAnchors(doc, fileIndex, graphSymbols, dirtyBasenames, citedAbsSet, detachedFiles, detachedSymbols);
      totalAnchors += res.totalAnchors;
      validAnchors += res.validAnchors;
      if (res.touchedByLocalEdits) touchedByLocalEdits = true;
      for (const alert of res.codeDrift) {
        codeDrift.push(alert);
        gaps.push({ ...alert, detail: alert.reason });
      }
      for (const note of res.detachedNotes) {
        detachedNotes.push(note);
        gaps.push(note);
      }
    }

    let brEndToEnd = 0;
    const matrixRows = [];
    for (const br of byLayer.BRD) {
      const fsdIds = (incomingRefs.get(br.id) || []).filter(e => e.fromLayer === 'FSD').map(e => e.fromId);
      const lldSet = new Set();
      const devSet = new Set();
      const testSet = new Set();
      (incomingRefs.get(br.id) || []).filter(e => e.fromLayer === 'LLD').forEach(e => lldSet.add(e.fromId));
      for (const fid of fsdIds) {
        (incomingRefs.get(fid) || []).filter(e => e.fromLayer === 'LLD').forEach(e => lldSet.add(e.fromId));
        (incomingRefs.get(fid) || []).filter(e => e.fromLayer === 'TEST').forEach(e => testSet.add(e.fromId));
      }
      for (const lid of lldSet) {
        (incomingRefs.get(lid) || []).filter(e => e.fromLayer === 'DEV').forEach(e => devSet.add(e.fromId));
        (incomingRefs.get(lid) || []).filter(e => e.fromLayer === 'TEST').forEach(e => testSet.add(e.fromId));
      }
      const isComplete = fsdIds.length > 0 && lldSet.size > 0 && devSet.size > 0;
      if (isComplete) brEndToEnd++;
      matrixRows.push({
        br: br.id, fsd: [...new Set(fsdIds)], lld: [...lldSet], dev: [...devSet], test: [...testSet],
        status: isComplete ? 'FULL' : (lldSet.size > 0 ? 'DESIGNED' : (fsdIds.length > 0 ? 'SPEC_ONLY' : 'ORPHAN'))
      });
    }

    // [GAP 11] LLD_QUALITY (Zero-Slop anti-bloat, anti-slop, single-home & non-goals linter)
    const lldDocs = docs.filter(d => d.layer === 'LLD');
    const fsdTexts = docs.filter(d => d.layer === 'FSD').map(d => d.rawText || '');
    const lldQualityCfg = schemaConfig.customOverrides?.lldQuality || {};
    const combinedLldText = lldDocs.map(d => d.rawText || '').join('\n');
    const featureHasNonGoals = /out of scope|non-goals|không bao gồm/i.test(combinedLldText);
    const lldQualityFiles = [];
    const lldQualityFindings = [];
    if (lldQualityCfg.enabled !== false && lldDocs.length > 0) {
      for (const lldDoc of lldDocs) {
        const res = lintLldContent(lldDoc.rawText || '', {
          fsdTexts,
          maxTokens: lldQualityCfg.maxTokens ?? 2000,
          maxCodeBlockLines: lldQualityCfg.maxCodeBlockLines ?? 15,
          allowMissingNonGoals: lldDocs.length > 1 || featureHasNonGoals
        });
        lldQualityFiles.push({
          doc: lldDoc.rel,
          tokens: res.tokens,
          passed: res.passed,
          findingsCount: res.findings.length
        });
        for (const f of res.findings) {
          const gap = {
            type: f.type,
            severity: f.severity,
            id: path.basename(lldDoc.rel),
            doc: lldDoc.rel,
            detail: f.detail
          };
          lldQualityFindings.push(gap);
          gaps.push(gap);
        }
      }
      if (lldDocs.length > 1 && !featureHasNonGoals) {
        const gap = {
          type: 'LLD_MISSING_NON_GOALS',
          severity: 'WARN',
          id: path.basename(lldDocs[0].rel),
          doc: lldDocs[0].rel,
          detail: 'Missing "Out of Scope / Non-Goals" section across split LLD files (increases risk of AI scope creep during codegen).'
        };
        lldQualityFindings.push(gap);
        gaps.push(gap);
      }
    } else {
      for (const lldDoc of lldDocs) {
        lldQualityFiles.push({
          doc: lldDoc.rel,
          tokens: lldDoc.tokens ?? Math.ceil((lldDoc.rawText || '').length / 3.8),
          passed: true,
          findingsCount: 0
        });
      }
    }

    const severityOverrides = schemaConfig.gatePolicy?.severityOverrides || {};
    if (schemaConfig.gatePolicy?.enforcement === 'gradual') {
      for (const gap of gaps) {
        if (severityOverrides[gap.type]) gap.severity = severityOverrides[gap.type];
      }
    } else if (schemaConfig.gatePolicy?.enforcement !== 'strict') {
      for (const gap of gaps) {
        if (severityOverrides[gap.type]) gap.severity = severityOverrides[gap.type];
      }
    }

    const tasksDone = docs.reduce((s, d) => s + d.tasksDone, 0);
    const tasksTodo = docs.reduce((s, d) => s + d.tasksTodo, 0);
    const blockers = gaps.filter(g => g.severity === 'BLOCKER').length;
    const highs = gaps.filter(g => g.severity === 'HIGH').length;
    const warns = gaps.filter(g => g.severity === 'WARN').length;
    const totalLldTokens = lldQualityFiles.reduce((s, f) => s + (f.tokens || 0), 0);
    const maxFileLldTokens = lldQualityFiles.reduce((m, f) => Math.max(m, f.tokens || 0), 0);

    return {
      id: featId,
      preset: docs.find(d => d.preset)?.preset || null,
      sourceId: docs.find(d => d.sourceId)?.sourceId || null,
      files: docs.map(d => d.rel).sort(),
      absFiles: docs.map(d => d.absPath).filter(Boolean).sort(),
      phasesPresent: [...new Set(docs.map(d => d.phase))],
      counts: { brd: byLayer.BRD.length, fsd: byLayer.FSD.length, lld: byLayer.LLD.length, dev: byLayer.DEV.length, test: byLayer.TEST.length },
      coverage: {
        brdToFsdPct: pct(brCovered, byLayer.BRD.length),
        fsdToLldPct: pct(frCovered, byLayer.FSD.length),
        lldToDevPct: pct(lldCoveredByDev, byLayer.LLD.length),
        lldCodeAnchorPct: pct(lldAnchoredToCode, byLayer.LLD.length),
        codeVerifiedPct: pct(validAnchors, totalAnchors),
        endToEndBrPct: pct(brEndToEnd, byLayer.BRD.length)
      },
      readyForCode: blockers === 0 && highs === 0 && byLayer.LLD.length > 0,
      gapSummary: { total: gaps.length, blockers, highs, warns },
      lldQuality: {
        totalTokens: totalLldTokens,
        maxFileTokens: maxFileLldTokens,
        files: lldQualityFiles,
        passed: lldQualityFindings.every(f => f.severity !== 'HIGH'),
        findings: lldQualityFindings
      },
      symbols: [...new Set(docs.flatMap(d => d.symbols))],
      endpoints: [...new Set(docs.flatMap(d => d.endpoints))],
      topics: [...new Set(docs.flatMap(d => d.topics))],
      tasksDone, tasksTodo,
      progressPct: (tasksDone + tasksTodo) > 0 ? Math.round((tasksDone / (tasksDone + tasksTodo)) * 100) : 0,
      touchedByLocalEdits,
      gaps, codeDrift, detachedNotes, matrixRows
    };
  }

  function syncAllLocal({ rebuildGraphify = false, autoInitCodegraph = false } = {}) {
    const startedAt = Date.now();
    const prevState = loadState();
    const repos = discoverReposLocal();
    const repoStates = {};
    const actions = [];

    let gitHeadChanged = false;
    for (const repo of repos) {
      const repoDir = path.join(workspaceRoot, repo);
      const head = sh('git rev-parse --short HEAD', repoDir) || 'unknown';
      const branch = sh('git rev-parse --abbrev-ref HEAD', repoDir) || 'unknown';
      const porcelain = sh('git status --porcelain', repoDir) || '';
      const dirtyFiles = porcelain.split('\n').filter(Boolean).map(l => l.slice(3).trim());
      if (prevState.repos?.[repo]?.head && prevState.repos[repo].head !== head) gitHeadChanged = true;
      if (!fs.existsSync(path.join(repoDir, '.codegraph')) && autoInitCodegraph) {
        if (sh('codegraph init -i', repoDir) !== null) actions.push(`Initialized CodeGraph in ${repo}`);
      }
      repoStates[repo] = {
        head, branch,
        dirtyCount: dirtyFiles.length,
        dirtyFiles: dirtyFiles.slice(0, 40),
        hasCodegraph: fs.existsSync(path.join(repoDir, '.codegraph'))
      };
    }

    const skipAutoGraphify = Boolean(overrides.skipAutoGraphify || process.env.SDD_SKIP_AUTO_GRAPHIFY === '1');
  if (repos.length > 0 && (rebuildGraphify || gitHeadChanged || (!skipAutoGraphify && !fs.existsSync(graphifyJson)))) {
      if (sh('graphify extract . --code-only && graphify cluster-only . --no-label', workspaceRoot) !== null) {
        actions.push('Rebuilt Graphify (--code-only --no-label)');
      }
    }

    const fileIndex = new Map();
    const repoRegistry = {};
    const prevRegistry = prevState.repoRegistry || {};
    const activeRepoSet = new Set(repos);

    for (const repo of repos) {
      const repoDir = path.join(workspaceRoot, repo);
      const knownFiles = new Set();
      const knownSymbols = new Set();
      for (const f of walk(repoDir, n => /\.(java|ts|sql|yml|yaml|json)$/.test(n), ignoreSet)) {
        const base = path.basename(f);
        knownFiles.add(base);
        if (!fileIndex.has(base)) fileIndex.set(base, []);
        fileIndex.get(base).push({ repo, abs: f, rel: path.relative(repoDir, f) });
        if (/\.(java|ts)$/.test(base)) {
          knownSymbols.add(base.replace(/\.(java|ts)$/, ''));
          try {
            const src = fs.readFileSync(f, 'utf8');
            for (const cm of src.matchAll(/\b(?:class|interface|enum|record)\s+([A-Za-z_][\w$]*)/g)) {
              knownSymbols.add(cm[1]);
            }
          } catch {}
        }
      }
      repoRegistry[repo] = {
        status: 'ACTIVE',
        lastHead: repoStates[repo].head,
        knownFiles: [...knownFiles],
        knownSymbols: [...knownSymbols],
        updatedAt: new Date().toISOString()
      };
    }

    const detachedFiles = new Set();
    const detachedSymbols = new Set();
    for (const [prevRepo, prevEntry] of Object.entries(prevRegistry)) {
      if (!activeRepoSet.has(prevRepo)) {
        repoRegistry[prevRepo] = {
          ...prevEntry,
          status: 'DETACHED',
          detachedAt: prevEntry.status === 'DETACHED' ? (prevEntry.detachedAt || new Date().toISOString()) : new Date().toISOString()
        };
        (prevEntry.knownFiles || []).forEach(f => detachedFiles.add(f));
        (prevEntry.knownSymbols || []).forEach(sym => detachedSymbols.add(sym));
      }
    }

    const graphSymbols = new Set();
    if (fs.existsSync(graphifyJson)) {
      try {
        const g = JSON.parse(fs.readFileSync(graphifyJson, 'utf8'));
        for (const n of (g.nodes || [])) {
          if (n.label) graphSymbols.add(n.label);
          if (n.id) graphSymbols.add(n.id);
        }
      } catch {}
    }

    const dirtyBasenames = new Set(Object.values(repoStates).flatMap(r => r.dirtyFiles.map(f => path.basename(f))));
    const parsedDocs = [];
    const nextHashes = {};
    const piiAlerts = [];
    const docsByFeature = new Map();
    const domains = {};
    const driftAlerts = [];
    const detachedNotes = [];
    const citedAbsSet = new Set();

    for (const doc of loadAdaptedDocs()) {
      const rel = doc.rel;
      nextHashes[rel] = doc.hash;
      parsedDocs.push(doc);
      if (doc.piiViolations.length) piiAlerts.push({ doc: rel, types: doc.piiViolations });
      if (doc.featureId) {
        if (!docsByFeature.has(doc.featureId)) docsByFeature.set(doc.featureId, []);
        docsByFeature.get(doc.featureId).push(doc);
      } else {
        const nonFeatRes = verifyDocCodeAnchors(doc, fileIndex, graphSymbols, dirtyBasenames, citedAbsSet, detachedFiles, detachedSymbols);
        driftAlerts.push(...nonFeatRes.codeDrift);
        detachedNotes.push(...nonFeatRes.detachedNotes);
        if (doc.phase === 'domains') {
          domains[path.basename(doc.rel, '.md')] = { rel: doc.rel, title: doc.title, tokens: doc.tokens };
        }
      }
    }

    const features = {};
    const traceabilityGaps = [];
    for (const [featId, docs] of docsByFeature.entries()) {
      const trace = buildFeatureTraceability(featId, docs, fileIndex, graphSymbols, dirtyBasenames, citedAbsSet, detachedFiles, detachedSymbols);
      features[featId] = trace;
      driftAlerts.push(...trace.codeDrift);
      detachedNotes.push(...trace.detachedNotes);
      traceabilityGaps.push(...trace.gaps.map(g => ({ feature: featId, ...g })));
    }

    let pendingEpisodes = 0;
    let criticalEpisodes = 0;
    let oldestEpisodeDays = 0;
    if (fs.existsSync(episodesFile)) {
      const lines = fs.readFileSync(episodesFile, 'utf8').split(/\r?\n/).filter(Boolean);
      pendingEpisodes = lines.length;
      for (const l of lines) {
        const piiHits = scanPiiTypes(l);
        if (piiHits.length) piiAlerts.push({ doc: '.kiro/memory/episodes.jsonl', types: piiHits });
        try {
          const obj = JSON.parse(l);
          if (obj.severity === 'critical') criticalEpisodes++;
          if (obj.ts) {
            const tsMs = new Date(obj.ts).getTime();
            if (!Number.isNaN(tsMs)) {
              const ageDays = Math.floor((Date.now() - tsMs) / 86400000);
              if (ageDays > oldestEpisodeDays) oldestEpisodeDays = ageDays;
            }
          }
        } catch {}
      }
    }
    const sleepCycleDue = pendingEpisodes >= 10 || criticalEpisodes >= 3 || (pendingEpisodes > 0 && oldestEpisodeDays >= 7);

    const docsByRel = Object.fromEntries(parsedDocs.map(({ rawText, ...rest }) => [rest.rel, rest]));
    const finishedAt = Date.now();
    const nextState = {
      schemaVersion: 5,
      lastSyncMs: finishedAt,
      lastSyncIso: new Date(finishedAt).toISOString(),
      durationMs: finishedAt - startedAt,
      repos: repoStates,
      repoRegistry,
      features, domains, docsByRel,
      fileHashes: nextHashes,
      citedAbsPaths: [...citedAbsSet],
      driftAlerts, detachedNotes, traceabilityGaps, piiAlerts,
      memory: { pendingEpisodes, criticalEpisodes, oldestEpisodeDays, sleepCycleDue },
      actions
    };

    atomicWrite(stateFile, JSON.stringify(nextState, null, 2));
    writeReports(nextState, dashboardFile, traceReportFile);
    return nextState;
  }

  return {
    discoverRepos: discoverReposLocal,
    checkStaleness: checkStalenessLocal,
    syncAll: syncAllLocal
  };
}

function fmtPct(v) { return v === null || v === undefined ? '—' : `${v}%`; }

function writeReports(s, dashboardFile, traceReportFile) {
  const featList = Object.values(s.features);
  const dashboard = [
    '# SDD Live Brain Dashboard (10-Point Gap & Readiness Gate)',
    `> Synced: ${s.lastSyncIso} (${s.durationMs}ms) | Gaps: **${s.traceabilityGaps.length}** | Drift: **${s.driftAlerts.length}** | PII: **${s.piiAlerts.length}**`,
    '',
    '## Feature Readiness Matrix',
    '| Feature | Preset | Ready for Code? | BRD->FSD | FSD->LLD | LLD->Dev | Code Verified | LLD Tokens | Blockers / Highs |',
    '| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |',
    ...(featList.length
      ? featList.map(f =>
          `| \`${f.id}\` | ${f.preset || '—'} | ${f.readyForCode ? '**PASS**' : '**BLOCKED**'} | ${fmtPct(f.coverage.brdToFsdPct)} | ${fmtPct(f.coverage.fsdToLldPct)} | ${fmtPct(f.coverage.lldToDevPct)} | ${fmtPct(f.coverage.codeVerifiedPct)} | ~${f.lldQuality?.totalTokens ?? 0}t | ${f.gapSummary.blockers} / ${f.gapSummary.highs} |`
        )
      : ['| _(No features yet)_ | | | | | | | | |']),
    '',
    '## Repositories (Live Working Tree)',
    '| Repo | Status | Branch | HEAD | Uncommitted Files | CodeGraph |',
    '| :--- | :--- | :--- | :--- | :--- | :--- |',
    ...Object.entries(s.repos).map(([name, r]) =>
      `| \`${name}\` | **ACTIVE** | \`${r.branch}\` | \`${r.head}\` | ${r.dirtyCount} | ${r.hasCodegraph ? 'OK' : 'MISSING'} |`
    ),
    ...Object.entries(s.repoRegistry || {})
      .filter(([, entry]) => entry.status === 'DETACHED')
      .map(([name, entry]) =>
        `| \`${name}\` | DETACHED | — | \`${entry.lastHead || '—'}\` | — | ARCHIVED |`
      ),
    ...(s.traceabilityGaps.length ? [
      '',
      '## Detected Gaps (Prioritized for Clarification)',
      ...s.traceabilityGaps.slice(0, 30).map(g => `- **[${g.severity} | ${g.type}]** \`${g.feature}\` (\`${g.id}\`): ${g.detail}`)
    ] : [])
  ].join('\n') + '\n';

  const traceMd = [
    '# End-to-End Traceability Matrix Report',
    `> Generated: ${s.lastSyncIso}`,
    ...featList.flatMap(f => [
      '',
      `## Feature: \`${f.id}\` [${f.preset || 'unknown'} / ${f.sourceId || '—'}] — ${f.readyForCode ? 'READY FOR CODE' : 'GAPS OPEN'}`,
      '| BRD | FSD (FR/AC) | Design (LLD/API/EVT) | Development (TASK) | Testing (TC) | Status |',
      '| :--- | :--- | :--- | :--- | :--- | :--- |',
      ...(f.matrixRows.length
        ? f.matrixRows.map(r => `| \`${r.br}\` | ${r.fsd.join(', ') || '—'} | ${r.lld.join(', ') || '—'} | ${r.dev.join(', ') || '—'} | ${r.test.join(', ') || '—'} | **${r.status}** |`)
        : ['| _(No BR-xx defined)_ | | | | | |'])
    ])
  ].join('\n') + '\n';

  atomicWrite(dashboardFile, dashboard);
  atomicWrite(traceReportFile, traceMd);
}

// ---------------------------------------------------------------------------
// 5-Layer Post-Codegen Diff Verifier (0-Token, Zero External Dependencies)
// ---------------------------------------------------------------------------
function parseReuseOnlyItems(sddDir, featureId) {
  const items = new Set();
  if (!featureId) return items;
  const designRoot = path.join(sddDir, 'design');
  if (!fs.existsSync(designRoot)) return items;

  const q = featureId.toLowerCase();
  const dirs = fs.readdirSync(designRoot, { withFileTypes: true })
    .filter(d => d.isDirectory() && (d.name.toLowerCase() === q || d.name.toLowerCase().includes(q)))
    .map(d => path.join(designRoot, d.name));

  for (const dir of dirs) {
    const lldFiles = fs.readdirSync(dir, { withFileTypes: true })
      .filter(e => e.isFile() && /^lld.*\.md$/i.test(e.name))
      .map(e => path.join(dir, e.name))
      .sort();
    for (const lldPath of lldFiles) {
      const raw = fs.readFileSync(lldPath, 'utf8');
      for (const line of raw.split(/\r?\n/)) {
        if (!/REUSE_ONLY/i.test(line)) continue;
        for (const m of line.matchAll(/`([A-Za-z0-9_.-]+)`/g)) {
          const token = m[1];
          if (!/^REUSE_ONLY$/i.test(token)) items.add(token);
        }
        for (const sm of line.matchAll(/\[SYMBOL:\s*([A-Za-z_][\w$]*)\s*\]/g)) {
          items.add(sm[1]);
        }
      }
    }
  }
  return items;
}

function collectUntrackedFiles(repoDir) {
  const out = sh('git ls-files --others --exclude-standard', repoDir);
  if (!out) return [];
  return out.split(/\r?\n/).filter(Boolean).map(f => f.trim());
}

function collectChangedFiles(repoDir) {
  const set = new Set();
  const diffUnstaged = sh('git diff --name-only', repoDir) || '';
  const diffStaged = sh('git diff --cached --name-only', repoDir) || '';
  for (const f of [...diffUnstaged.split(/\r?\n/), ...diffStaged.split(/\r?\n/), ...collectUntrackedFiles(repoDir)]) {
    if (f.trim()) set.add(f.trim());
  }
  return [...set].sort();
}

function matchFindingToChangedFile(findingFile, repoDir, addedByFile) {
  const raw = String(findingFile || '').replace(/\\/g, '/');
  const abs = path.resolve(path.isAbsolute(findingFile || '') ? findingFile : path.join(repoDir, findingFile || ''));
  if (addedByFile.has(abs)) return addedByFile.get(abs);
  for (const [full, meta] of addedByFile.entries()) {
    const rel = meta.rel.replace(/\\/g, '/');
    if (full === abs || raw === rel || raw.endsWith('/' + rel) || abs.endsWith(path.sep + rel.replace(/\//g, path.sep))) {
      return meta;
    }
  }
  return null;
}

function collectHeadChangedSourceFiles(repoDir) {
  const untracked = new Set(collectUntrackedFiles(repoDir));
  const headDiff = sh('git diff --name-only HEAD', repoDir) || '';
  const files = [];
  const seen = new Set();
  for (const raw of [...headDiff.split(/\r?\n/), ...untracked]) {
    const rel = raw.trim();
    if (!rel || seen.has(rel)) continue;
    if (!/\.(java|ts)$/.test(rel)) continue;
    const full = path.join(repoDir, rel);
    if (!fs.existsSync(full) || fs.statSync(full).isDirectory()) continue;
    seen.add(rel);
    files.push(rel);
  }
  return { files, untracked };
}

let astGrepFallbackLogged = false;

function logAstGrepFallback(reason) {
  if (astGrepFallbackLogged) return;
  astGrepFallbackLogged = true;
  console.log(`[INFO] ${reason}; falling back to regex banking invariant checks`);
}

function extractAddedLinesForFile(repoDir, relFile, isUntracked) {
  if (isUntracked) {
    const full = path.join(repoDir, relFile);
    if (!fs.existsSync(full) || fs.statSync(full).isDirectory()) return [];
    return fs.readFileSync(full, 'utf8').split(/\r?\n/).map((text, idx) => ({ lineNo: idx + 1, text }));
  }
  const diff = sh(`git diff -U0 HEAD -- "${relFile}"`, repoDir) || sh(`git diff -U0 -- "${relFile}"`, repoDir) || '';
  const added = [];
  let lineNo = 0;
  for (const line of diff.split(/\r?\n/)) {
    const hunk = line.match(/^@@ -\d+(?:,\d+)? \+(\d+)/);
    if (hunk) { lineNo = Number(hunk[1]); continue; }
    if (line.startsWith('+++') || line.startsWith('---')) continue;
    if (line.startsWith('+')) {
      added.push({ lineNo, text: line.slice(1) });
      lineNo++;
    }
  }
  return added;
}

export function verifyDiff(featureId = '', overrides = {}) {
  const hubDir = overrides.hubDir || HUB_DIR;
  const workspaceRoot = overrides.workspaceRoot || WORKSPACE_ROOT;
  const sddDir = overrides.sddDir || path.join(hubDir, 'sdd');
  const memoryDir = overrides.memoryDir || path.join(hubDir, '.kiro/memory');
  const fingerprintsFile = overrides.fingerprintsFile || path.join(memoryDir, 'code-fingerprints.json');
  const allowNoTests = Boolean(overrides.allowNoTests);
  const strict = Boolean(overrides.strict);

  const engine = createEngine({
    hubDir,
    workspaceRoot,
    sddDir,
    memoryDir,
    stateFile: overrides.stateFile || path.join(memoryDir, 'sdd-state.json'),
    graphifyJson: overrides.graphifyJson || path.join(workspaceRoot, 'graphify-out/graph.json'),
    skipAutoGraphify: true
  });

  const repos = engine.discoverRepos();
  const reuseOnlyTokens = parseReuseOnlyItems(sddDir, featureId);

  const sharedNames = new Set();
  if (fs.existsSync(fingerprintsFile)) {
    try {
      const fp = JSON.parse(fs.readFileSync(fingerprintsFile, 'utf8'));
      for (const list of Object.values(fp.sharedPrimitives || {})) {
        for (const item of (list || [])) {
          if (item.name) sharedNames.add(item.name.toLowerCase());
        }
      }
    } catch {}
  }

  const fails = [];
  const warns = [];
  const dirtyRepos = [];

  const moneyFloatRx = /\b(?:double|float|Double|Float)\s+\w*(?:amount|rate|fee|salary|balance|price|total|limit)\w*\b/i;
  const piiLogRx = /\b(?:log\.(?:info|debug|warn|error|trace)|System\.out\.print(?:ln)?)\s*\([^;]*\b(?:accountNumber|accountNo|iban|taxCode|cccd|salary|password|token|jwt)\b/i;
  const localStorageJwtRx = /localStorage\.getItem\s*\([^)]*(?:token|jwt|auth)/i;
  const siblingMfeImportRx = /from\s+['"][^'"]*mfe-[a-z0-9-]+/i;
  const explicitAnyRx = /:\s*any\b/;

  for (const repo of repos) {
    const repoDir = path.join(workspaceRoot, repo);
    const untrackedSet = new Set(collectUntrackedFiles(repoDir));
    const changedFiles = collectChangedFiles(repoDir);
    if (changedFiles.length === 0) continue;

    dirtyRepos.push({ repo, files: changedFiles });
    let prodServiceChanged = false;
    let testFileChanged = false;

    for (const relFile of changedFiles) {
      const norm = relFile.replace(/\\/g, '/');
      const base = path.basename(norm);
      const baseNoExt = base.replace(/\.(java|ts)$/, '');
      const isJava = norm.endsWith('.java');
      const isTs = norm.endsWith('.ts');
      const isTest = /\/test\//.test(norm) || /(?:Test|Tests|IT)\.java$/.test(base) || /\.spec\.ts$/.test(base);
      const isUntracked = untrackedSet.has(relFile);

      if (isTest) testFileChanged = true;

      for (const ro of reuseOnlyTokens) {
        if (base === ro || baseNoExt === ro || norm.endsWith(ro)) {
          fails.push({
            layer: 'WRITE_SCOPE', repo, file: norm,
            detail: `Modified file "${norm}" matches REUSE_ONLY item "${ro}" in lld.md`
          });
        }
      }

      if (isUntracked && !isTest && (isJava || isTs) && sharedNames.has(baseNoExt.toLowerCase())) {
        warns.push({
          layer: 'DUPLICATE_PRIMITIVE', repo, file: norm,
          detail: `New file "${base}" shares name with an existing primitive in shared-primitives.md`
        });
      }

      if (!isTest && ((isJava && /(?:Service|Validator)\.java$/.test(base)) || (isTs && /\.service\.ts$/.test(base)))) {
        prodServiceChanged = true;
      }

      if (!isTest && (isJava || isTs)) {
        const addedLines = extractAddedLinesForFile(repoDir, relFile, isUntracked);
        for (const { lineNo, text } of addedLines) {
          if (isJava) {
            if (moneyFloatRx.test(text)) {
              fails.push({ layer: 'BANKING_INVARIANT', repo, file: `${norm}:${lineNo}`, detail: `Forbidden floating-point monetary field: ${text.trim()}` });
            }
            if (piiLogRx.test(text) && !/\b(?:mask\w*|MaskingUtils\.\w+)\s*\(/.test(text)) {
              fails.push({ layer: 'BANKING_INVARIANT', repo, file: `${norm}:${lineNo}`, detail: `Potential PII/secret logged: ${text.trim()}` });
            }
          }
          if (isTs) {
            if (localStorageJwtRx.test(text)) {
              fails.push({ layer: 'BANKING_INVARIANT', repo, file: `${norm}:${lineNo}`, detail: `Forbidden direct localStorage token/JWT access in MFE: ${text.trim()}` });
            }
            if (siblingMfeImportRx.test(text)) {
              fails.push({ layer: 'BANKING_INVARIANT', repo, file: `${norm}:${lineNo}`, detail: `Forbidden cross-import from sibling Remote MFE: ${text.trim()}` });
            }
            if (explicitAnyRx.test(text)) {
              warns.push({ layer: 'TYPE_SAFETY', repo, file: `${norm}:${lineNo}`, detail: `Avoid explicit "any" type: ${text.trim()}` });
            }
          }
        }
      }
    }

    if (!allowNoTests && prodServiceChanged && !testFileChanged) {
      fails.push({
        layer: 'MISSING_TESTS', repo, file: repo,
        detail: `Production *Service/*Validator changed in ${repo} with no accompanying *Test.java or *.spec.ts`
      });
    }

    const astGrepBin = resolveAstGrepBin(overrides);
    const sgConfigPath = overrides.sgConfigPath || resolveSgConfigPath(hubDir) || resolveSgConfigPath(HUB_DIR);
    if (!astGrepBin) {
      logAstGrepFallback('ast-grep CLI not found');
    } else if (!sgConfigPath) {
      logAstGrepFallback('sgconfig.yml not found');
    } else {
      const { files: astFiles, untracked: astUntracked } = collectHeadChangedSourceFiles(repoDir);
      const absFiles = astFiles.map(rel => path.join(repoDir, rel));
      const findings = scanFilesWithAstGrep({
        bin: astGrepBin,
        configPath: sgConfigPath,
        files: absFiles,
        cwd: hubDir
      });
      const addedByFile = new Map();
      for (const rel of astFiles) {
        const isNew = astUntracked.has(rel);
        const added = extractAddedLinesForFile(repoDir, rel, isNew);
        addedByFile.set(path.resolve(repoDir, rel), {
          rel,
          isNew,
          lines: new Set(added.map(a => a.lineNo))
        });
      }
      for (const finding of findings) {
        const meta = matchFindingToChangedFile(finding.file, repoDir, addedByFile);
        if (!meta) continue;
        if (!findingOverlapsLines(finding, meta.lines, meta.isNew)) continue;
        const { start } = findingLineRange(finding);
        const severity = normalizeAstGrepSeverity(finding);
        const item = {
          layer: 'AST_GREP',
          repo,
          file: `${meta.rel}:${start}`,
          ruleId: finding.ruleId || 'unknown-rule',
          severity,
          detail: finding.message || finding.ruleId || 'ast-grep finding'
        };
        if (severity === 'error' || strict) fails.push(item);
        else warns.push(item);
      }
    }
  }

  const state = engine.syncAll({ rebuildGraphify: false, autoInitCodegraph: false });
  for (const d of (state.driftAlerts || [])) {
    fails.push({ layer: 'CODE_DRIFT', repo: 'sdd', file: d.doc, detail: d.reason });
  }

  return { passed: fails.length === 0, featureId: featureId || null, dirtyRepos, fails, warns };
}

const defaultEngine = createEngine();
export const discoverRepos = defaultEngine.discoverRepos;
export const checkStaleness = defaultEngine.checkStaleness;
export const syncAll = defaultEngine.syncAll;

export function notifyMac(title, msg) {
  if (os.platform() !== 'darwin') return;
  const safeTitle = String(title).replace(/"/g, '\\"');
  const safeMsg = String(msg).replace(/"/g, '\\"');
  sh(`osascript -e 'display notification "${safeMsg}" with title "${safeTitle}"'`);
}
