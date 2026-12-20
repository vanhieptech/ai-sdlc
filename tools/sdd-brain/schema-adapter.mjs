// tools/sdd-brain/schema-adapter.mjs
// Multi-dialect SDD Canonical IR adapter (phase-folders, kiro-ears, openspec, jira-hybrid)
// Zero external dependencies (Node.js 20+ pure ESM)
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const BOILERPLATE_FILES = new Set([
  'readme.md', 'changelog.md', 'contributing.md', 'license.md', 'licence.md'
]);

export const ADAPTER_IGNORE_DIRS = new Set([
  'node_modules', '.git', 'target', 'build', 'dist', '.angular',
  '.codegraph', 'graphify-out', 'coverage', '_generated', '_archived', '.detached'
]);

const SOURCE_FILE_EXT = 'java|ts|tsx|js|jsx|sql|yml|yaml|json|kt|xml';
const SOURCE_FILE_RX = new RegExp(`\\.(?:${SOURCE_FILE_EXT})$`, 'i');

export const DEFAULT_SCHEMA_CONFIG = {
  schemaVersion: '1.0',
  mode: 'auto',
  sources: [
    { id: 'hub-phase-sdd', root: './sdd', preset: 'phase-folders' },
    { id: 'repo-kiro-specs', root: '../**/.kiro/specs', preset: 'kiro-ears' },
    { id: 'repo-openspec', root: '../**/openspec/changes', preset: 'openspec' }
  ],
  customOverrides: {
    idPatterns: { BRD: [], FSD: [], LLD: [], DEV: [], TEST: [] },
    referencePatterns: [],
    implicitCodeAnchors: {
      enabled: true,
      extractBacktickFiles: true,
      extractMarkdownFileLinks: true,
      extractBacktickOperations: true
    },
    ambiguityMarkers: ['[AMBIGUOUS]', 'TBD', 'TBA', 'TODO', '???'],
    invariantPack: 'corporate-banking',
    lldQuality: {
      enabled: true,
      maxTokens: 2000,
      maxCodeBlockLines: 15
    }
  },
  gatePolicy: {
    enforcement: 'gradual',
    severityOverrides: {
      SCOPE_CREEP: 'WARN',
      UNANCHORED_LLD: 'WARN',
      UNMAPPED_LLD: 'INFO'
    },
    allowImplicitTaskToRequirement: true
  }
};

function isPlainObject(v) {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v);
}

function deepMerge(base, overlay) {
  if (!isPlainObject(base)) return overlay === undefined ? base : overlay;
  const out = { ...base };
  if (!isPlainObject(overlay)) return out;
  for (const [k, v] of Object.entries(overlay)) {
    if (Array.isArray(v)) out[k] = v.slice();
    else if (isPlainObject(v) && isPlainObject(base[k])) out[k] = deepMerge(base[k], v);
    else if (v !== undefined) out[k] = v;
  }
  return out;
}

export function schemaConfigPath(hubDir) {
  return path.join(hubDir, 'sdd-schema.config.json');
}

export function loadSchemaConfig(hubDir) {
  const cfgPath = schemaConfigPath(hubDir);
  if (!fs.existsSync(cfgPath)) return structuredClone(DEFAULT_SCHEMA_CONFIG);
  try {
    const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
    if (!isPlainObject(parsed)) {
      console.warn(`[sdd-brain] ${cfgPath} is not an object; falling back to defaults`);
      return structuredClone(DEFAULT_SCHEMA_CONFIG);
    }
    return deepMerge(structuredClone(DEFAULT_SCHEMA_CONFIG), parsed);
  } catch (err) {
    console.warn(`[sdd-brain] Malformed ${cfgPath}: ${err.message}; falling back to defaults`);
    return structuredClone(DEFAULT_SCHEMA_CONFIG);
  }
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
  return { clock: [...result.clock], seconds: [...result.seconds], percent: [...result.percent] };
}

function parseFrontmatter(raw) {
  const m = raw.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!m) return {};
  const meta = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = line.match(/^([\w-]+)\s*:\s*(.+)$/);
    if (kv) meta[kv[1].trim().toLowerCase()] = kv[2].trim().replace(/^['"]|['"]$/g, '');
  }
  return meta;
}

function slugify(name) {
  return String(name || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60) || 'item';
}

function toPosix(p) {
  return String(p || '').split(path.sep).join('/');
}

function shouldSkipDir(name, ignoreDirs) {
  if (name === '.kiro') return false;
  if (ADAPTER_IGNORE_DIRS.has(name)) return true;
  if (ignoreDirs && ignoreDirs.has(name)) return true;
  return false;
}

function isBoilerplate(fileName) {
  return BOILERPLATE_FILES.has(String(fileName || '').toLowerCase());
}

function walkMd(dir, ignoreDirs, out = [], allowKiroSpecs = false) {
  if (!fs.existsSync(dir)) return out;
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); }
  catch { return out; }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name === '.kiro') {
        const specs = path.join(full, 'specs');
        if (fs.existsSync(specs)) walkMd(specs, ignoreDirs, out, true);
        continue;
      }
      if (!allowKiroSpecs && shouldSkipDir(e.name, ignoreDirs)) continue;
      if (allowKiroSpecs && ADAPTER_IGNORE_DIRS.has(e.name)) continue;
      walkMd(full, ignoreDirs, out, allowKiroSpecs);
    } else if (e.isFile() && e.name.endsWith('.md') && !isBoilerplate(e.name)) {
      out.push(full);
    }
  }
  return out;
}

function listWorkspaceRepoDirs(workspaceRoot, hubDir, ignoreDirs) {
  if (!fs.existsSync(workspaceRoot)) return [];
  const hubBase = path.basename(hubDir);
  const found = [];
  const consider = (dir) => {
    if (!fs.existsSync(dir)) return;
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); }
    catch { return; }
    for (const e of entries) {
      if (!e.isDirectory()) continue;
      if (e.name === hubBase || e.name.startsWith('.')) continue;
      if (ADAPTER_IGNORE_DIRS.has(e.name) || (ignoreDirs && ignoreDirs.has(e.name))) continue;
      const full = path.join(dir, e.name);
      if (fs.existsSync(path.join(full, '.git'))) found.push(full);
      else {
        // Nested corporate layout: workspace/corp-banking/<repo>
        let nested;
        try { nested = fs.readdirSync(full, { withFileTypes: true }); }
        catch { continue; }
        for (const n of nested) {
          if (!n.isDirectory() || n.name.startsWith('.')) continue;
          if (ADAPTER_IGNORE_DIRS.has(n.name)) continue;
          const nestedFull = path.join(full, n.name);
          if (fs.existsSync(path.join(nestedFull, '.git'))) found.push(nestedFull);
        }
      }
    }
  };
  consider(workspaceRoot);
  return [...new Set(found)].sort();
}

function matchWildcardRoot(workspaceRoot, hubDir, pattern, ignoreDirs) {
  const posix = toPosix(pattern);
  const suffix = posix.replace(/^\.\.\/\*\*\//, '').replace(/^\*\*\//, '');
  const roots = [];
  const repoDirs = listWorkspaceRepoDirs(workspaceRoot, hubDir, ignoreDirs);
  const searchRoots = [workspaceRoot, ...repoDirs];
  const seen = new Set();
  for (const start of searchRoots) {
    if (!fs.existsSync(start)) continue;
    const target = path.join(start, suffix);
    if (fs.existsSync(target) && fs.statSync(target).isDirectory() && !seen.has(target)) {
      seen.add(target);
      roots.push(target);
    }
    // Direct repo match: <repo>/.kiro/specs
    for (const repo of repoDirs) {
      const candidate = path.join(repo, suffix);
      if (fs.existsSync(candidate) && fs.statSync(candidate).isDirectory() && !seen.has(candidate)) {
        seen.add(candidate);
        roots.push(candidate);
      }
    }
  }
  return roots;
}

function repoOwnerFor(absPath, workspaceRoot, hubDir) {
  const rel = path.relative(workspaceRoot, absPath);
  if (!rel || rel.startsWith('..')) {
    const hubRel = path.relative(hubDir, absPath);
    return hubRel.startsWith('..') ? null : path.basename(hubDir);
  }
  return rel.split(path.sep)[0] || path.basename(hubDir);
}

function detectPresetFromPath(absPath, sourceRoot, declared) {
  const posix = toPosix(absPath);
  if (declared && declared !== 'auto') return declared;
  if (posix.includes('/.kiro/specs/')) return 'kiro-ears';
  if (posix.includes('/openspec/changes/') || posix.includes('/openspec/')) return 'openspec';
  const rel = toPosix(path.relative(sourceRoot, absPath));
  const top = (rel.split('/')[0] || '').toLowerCase();
  if (['requirements', 'design', 'development', 'testing'].includes(top)) return 'phase-folders';
  return 'jira-hybrid';
}

export function discoverSddDocuments({ hubDir, workspaceRoot, repos = [], config, ignoreDirs } = {}) {
  const schema = config || loadSchemaConfig(hubDir);
  const ignore = ignoreDirs instanceof Set ? ignoreDirs : new Set(ignoreDirs || []);
  const docs = [];
  const seen = new Set();

  const pushFile = (absPath, source, sourceRoot) => {
    if (seen.has(absPath)) return;
    if (!absPath.endsWith('.md') || isBoilerplate(path.basename(absPath))) return;
    seen.add(absPath);
    const preset = detectPresetFromPath(absPath, sourceRoot, source.preset || schema.mode);
    const underHubSdd = absPath.startsWith(path.join(hubDir, 'sdd') + path.sep) || absPath === path.join(hubDir, 'sdd');
    const relPath = underHubSdd
      ? path.relative(path.join(hubDir, 'sdd'), absPath)
      : path.relative(workspaceRoot, absPath);
    docs.push({
      absPath,
      relPath,
      sourceId: source.id,
      preset,
      repoOwner: repoOwnerFor(absPath, workspaceRoot, hubDir),
      sourceRoot
    });
  };

  for (const source of schema.sources || []) {
    const rootPat = source.root || '';
    let roots = [];
    if (rootPat.includes('*')) {
      roots = matchWildcardRoot(workspaceRoot, hubDir, rootPat, ignore);
    } else {
      const abs = path.isAbsolute(rootPat) ? rootPat : path.resolve(hubDir, rootPat);
      if (fs.existsSync(abs)) roots = [abs];
    }
    for (const sourceRoot of roots) {
      const allowKiro = toPosix(sourceRoot).includes('/.kiro/specs') || source.preset === 'kiro-ears';
      for (const abs of walkMd(sourceRoot, ignore, [], allowKiro)) {
        pushFile(abs, source, sourceRoot);
      }
    }
  }

  // Always keep hub sdd domains/constitution even if a custom config omitted ./sdd
  const hubSdd = path.join(hubDir, 'sdd');
  if (fs.existsSync(hubSdd) && !(schema.sources || []).some(s => !String(s.root || '').includes('*') && path.resolve(hubDir, s.root) === hubSdd)) {
    for (const abs of walkMd(hubSdd, ignore)) {
      pushFile(abs, { id: 'hub-phase-sdd', preset: 'phase-folders' }, hubSdd);
    }
  }

  void repos;
  return docs.sort((a, b) => a.absPath.localeCompare(b.absPath));
}

function basenameFromAnchor(token) {
  const cleaned = String(token || '').replace(/\\/g, '/').split('#')[0].split('?')[0];
  const noLine = cleaned.replace(/:(\d+)$/, '');
  return path.basename(noLine);
}

function lineFromAnchor(token) {
  const m = String(token || '').match(/:(\d+)(?:\s*)$/) || String(token || '').match(/#L(\d+)/i);
  return m ? Number(m[1]) : null;
}

export function extractCodeAnchors(text, config) {
  const schema = config || DEFAULT_SCHEMA_CONFIG;
  const implicitCfg = schema.customOverrides?.implicitCodeAnchors || {};
  const anchors = [];
  const seen = new Set();
  const push = (anchor) => {
    const key = `${anchor.kind}:${anchor.file || ''}:${anchor.symbol || ''}:${anchor.operationId || ''}:${anchor.line || ''}:${anchor.implicit ? 1 : 0}`;
    if (seen.has(key)) return;
    seen.add(key);
    anchors.push(anchor);
  };

  for (const m of text.matchAll(/\[SYMBOL:\s*([A-Za-z_][\w$]*)\s*\]/g)) {
    push({ kind: 'symbol', symbol: m[1], implicit: false });
  }
  for (const m of text.matchAll(/\[NEW_SYMBOL:\s*([A-Za-z_][\w$]*)\s*\]/g)) {
    push({ kind: 'newSymbol', symbol: m[1], implicit: false });
  }
  for (const m of text.matchAll(/\[OPERATION:\s*([A-Za-z_][\w$]*)\s*\]/g)) {
    push({ kind: 'operation', operationId: m[1], implicit: false });
  }
  for (const m of text.matchAll(/\[VERIFIED:\s*([A-Za-z0-9_./\\-]+\.(?:java|ts|tsx|js|sql|yml|yaml))(?::(\d+))?\s*\]/g)) {
    push({ kind: 'file', file: path.basename(m[1]), line: m[2] ? Number(m[2]) : null, implicit: false, raw: m[1] });
  }

  if (implicitCfg.enabled) {
    if (implicitCfg.extractBacktickFiles !== false) {
      for (const m of text.matchAll(/`([^`\n]+)`/g)) {
        const token = m[1].trim();
        const fileToken = token.replace(/#L\d+$/i, '');
        if (!SOURCE_FILE_RX.test(fileToken.split(':')[0]) && !SOURCE_FILE_RX.test(fileToken)) continue;
        const base = basenameFromAnchor(fileToken);
        if (!SOURCE_FILE_RX.test(base)) continue;
        push({ kind: 'file', file: base, line: lineFromAnchor(token), implicit: true, raw: token });
      }
    }
    if (implicitCfg.extractMarkdownFileLinks !== false) {
      for (const m of text.matchAll(/\[([^\]]+)\]\(([^)]+)\)/g)) {
        const href = m[2].trim();
        if (/^https?:/i.test(href)) continue;
        const base = basenameFromAnchor(href);
        if (!SOURCE_FILE_RX.test(base)) continue;
        push({ kind: 'file', file: base, line: lineFromAnchor(href), implicit: true, raw: href });
      }
    }
    if (implicitCfg.extractBacktickOperations !== false) {
      for (const m of text.matchAll(/\boperationId:\s*`?([A-Za-z_][\w$]*)`?/g)) {
        push({ kind: 'operation', operationId: m[1], implicit: true });
      }
    }
  }

  return anchors;
}

function emptyItem(id, layer, line, text, done = null) {
  return {
    id, layer, line, text,
    quantifiers: extractQuantifiers(text),
    refs: [],
    symbols: [],
    newSymbols: [],
    operations: [],
    verifiedFiles: [],
    done
  };
}

function attachAnchorsToItem(item, text, config) {
  const anchors = extractCodeAnchors(text, config);
  if (!item.operations) item.operations = [];
  for (const a of anchors) {
    if (a.kind === 'symbol' && !item.symbols.includes(a.symbol)) item.symbols.push(a.symbol);
    if (a.kind === 'newSymbol' && !item.newSymbols.includes(a.symbol)) item.newSymbols.push(a.symbol);
    if (a.kind === 'operation' && !item.operations.includes(a.operationId)) item.operations.push(a.operationId);
    if (a.kind === 'file') item.verifiedFiles.push({ file: a.file, line: a.line, implicit: Boolean(a.implicit) });
  }
  return item;
}

function collectDocAnchors(raw, config) {
  const anchors = extractCodeAnchors(raw, config);
  return {
    symbols: [...new Set(anchors.filter(a => a.kind === 'symbol').map(a => a.symbol))],
    verifiedFiles: anchors.filter(a => a.kind === 'file').map(a => ({ file: a.file, line: a.line, implicit: Boolean(a.implicit) })),
    operations: [...new Set(anchors.filter(a => a.kind === 'operation').map(a => a.operationId))]
  };
}

function scanAmbiguous(raw, layer, config) {
  const markers = config?.customOverrides?.ambiguityMarkers || DEFAULT_SCHEMA_CONFIG.customOverrides.ambiguityMarkers;
  const ambiguous = [];
  if (layer === 'OTHER') return ambiguous;
  raw.split(/\r?\n/).forEach((line, idx) => {
    const hit = markers.some(m => line.toUpperCase().includes(String(m).toUpperCase()))
      || /(\[AMBIGUOUS\]|\bTBD\b|\bTBA\b|\bTODO\b|\?\?\?)/i.test(line);
    if (hit) ambiguous.push({ line: idx + 1, text: line.trim().slice(0, 140) });
  });
  return ambiguous;
}

function extractIds(text, extraPatterns = []) {
  const ids = new Set();
  for (const m of text.matchAll(/\b(BR|FR|AC|US|REQ|LLD|HLD|API|EVT|TASK|TC)-\d+(?:\.\d+)?\b/g)) ids.add(m[0]);
  for (const pat of extraPatterns) {
    try {
      const rx = new RegExp(pat, 'g');
      for (const m of text.matchAll(rx)) ids.add(m[0]);
    } catch {}
  }
  return [...ids];
}

function extraIdPatterns(config) {
  const pats = [];
  const idp = config?.customOverrides?.idPatterns || {};
  for (const list of Object.values(idp)) {
    for (const p of list || []) pats.push(p);
  }
  for (const p of config?.customOverrides?.referencePatterns || []) pats.push(p);
  return pats;
}

function kiroRequirementRefs(text) {
  const refs = new Set();
  for (const m of text.matchAll(/_Requirements?:\s*([0-9.,\s]+)_/gi)) {
    for (const part of m[1].split(/[,\s]+/).filter(Boolean)) {
      if (/^\d+\.\d+$/.test(part)) {
        refs.add(`REQ-${part}`);
        refs.add(`REQ-${part.split('.')[0]}`);
      } else if (/^\d+$/.test(part)) {
        refs.add(`REQ-${part}`);
      }
    }
  }
  for (const m of text.matchAll(/\bRequirements?\s+(\d+(?:\.\d+)?)/gi)) {
    const part = m[1];
    if (part.includes('.')) {
      refs.add(`REQ-${part}`);
      refs.add(`REQ-${part.split('.')[0]}`);
    } else refs.add(`REQ-${part}`);
  }
  return [...refs];
}

function finishDoc(docMeta, raw, partial, config) {
  const frontmatter = parseFrontmatter(raw);
  const layer = (frontmatter.layer && ['BRD', 'FSD', 'LLD', 'DEV', 'TEST', 'OTHER'].includes(frontmatter.layer.toUpperCase()))
    ? frontmatter.layer.toUpperCase()
    : partial.layer;
  const featureId = frontmatter.feature || partial.featureId;
  const preset = frontmatter.preset || partial.preset || docMeta.preset;
  const anchors = collectDocAnchors(raw, config);
  const definedItems = (partial.definedItems || []).map(item => {
    const next = { ...item, refs: [...(item.refs || [])] };
    attachAnchorsToItem(next, item.text || '', config);
    next.quantifiers = item.quantifiers || extractQuantifiers(next.text || '');
    return next;
  });

  const symbols = [...new Set([...(partial.symbols || []), ...anchors.symbols, ...definedItems.flatMap(i => i.symbols || [])])];
  const operations = [...new Set([...(partial.operations || []), ...anchors.operations, ...definedItems.flatMap(i => i.operations || [])])];
  const verifiedFiles = [];
  const seenFiles = new Set();
  for (const vf of [...(partial.verifiedFiles || []), ...anchors.verifiedFiles, ...definedItems.flatMap(i => i.verifiedFiles || [])]) {
    const key = `${vf.file}:${vf.line || ''}:${vf.implicit ? 1 : 0}`;
    if (seenFiles.has(key)) continue;
    seenFiles.add(key);
    verifiedFiles.push(vf);
  }
  const tasksDone = (raw.match(/^\s*-\s*\[[xX]\]/gm) || []).length;
  const tasksTodo = (raw.match(/^\s*-\s*\[\s\]/gm) || []).length;
  const endpoints = [...new Set([...raw.matchAll(/\b(GET|POST|PUT|DELETE|PATCH)\s+(\/[\w\-/{}:.]+)/g)].map(m => `${m[1]} ${m[2]}`))];
  const topics = [...new Set([...raw.matchAll(/topic:([a-zA-Z0-9._-]+)/g)].map(m => m[1]))];

  return {
    rel: docMeta.relPath,
    absPath: docMeta.absPath,
    phase: partial.phase,
    layer,
    featureId,
    preset,
    sourceId: docMeta.sourceId,
    repoOwner: docMeta.repoOwner,
    title: raw.match(/^#\s+(.+)$/m)?.[1]?.trim() || path.basename(docMeta.absPath, '.md'),
    hash: sha256(raw),
    rawLength: raw.length,
    rawText: raw,
    mtimeMs: fs.existsSync(docMeta.absPath) ? fs.statSync(docMeta.absPath).mtimeMs : Date.now(),
    tokens: Math.ceil(raw.length / 3.8),
    definedItems,
    docRefs: [...new Set([...(partial.docRefs || []), ...definedItems.flatMap(i => i.refs)])],
    symbols,
    operations,
    verifiedFiles,
    endpoints,
    topics,
    tasksDone,
    tasksTodo,
    ambiguous: scanAmbiguous(raw, layer, config)
  };
}

function parseKiroEars(docMeta, raw, config) {
  const base = path.basename(docMeta.absPath).toLowerCase();
  const featureId = path.basename(path.dirname(docMeta.absPath));
  const extra = extraIdPatterns(config);
  let layer = 'OTHER';
  let phase = 'general';
  if (base === 'requirements.md') { layer = 'FSD'; phase = 'requirements'; }
  else if (base === 'design.md') { layer = 'LLD'; phase = 'design'; }
  else if (base === 'tasks.md') { layer = 'DEV'; phase = 'development'; }

  const definedItems = [];
  const lines = raw.split(/\r?\n/);
  let current = null;
  let reqCount = 0;
  let lldCount = 0;
  let taskCount = 0;
  let currentReq = null;

  const flush = () => { if (current) definedItems.push(current); current = null; };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineNo = i + 1;
    if (layer === 'FSD') {
      const reqHead = line.match(/^#{2,3}\s+Requirement\s+(\d+)\b[:.\s-]*(.*)$/i);
      if (reqHead) {
        flush();
        currentReq = reqHead[1];
        current = emptyItem(`REQ-${currentReq}`, 'FSD', lineNo, line);
        continue;
      }
      const ears = line.match(/^\s*(\d+)\.\s+(WHEN|IF|WHILE|WHERE)\b.+\bSHALL\b/i);
      if (ears && currentReq) {
        flush();
        current = emptyItem(`REQ-${currentReq}.${ears[1]}`, 'FSD', lineNo, line);
        current.refs = [`REQ-${currentReq}`];
        continue;
      }
    } else if (layer === 'LLD') {
      const head = line.match(/^#{2,3}\s+(.+)$/);
      if (head && !/^requirements?$/i.test(head[1].trim())) {
        flush();
        lldCount++;
        current = emptyItem(`LLD-${lldCount}`, 'LLD', lineNo, line);
        current.refs = kiroRequirementRefs(line);
        continue;
      }
    } else if (layer === 'DEV') {
      const task = line.match(/^\s*[-*+]\s+\[([ xX])\]\s+(?:(\d+(?:\.\d+)?)[.:)]\s+)?(.+)$/);
      if (task) {
        flush();
        taskCount++;
        const id = task[2] ? `TASK-${task[2]}` : `TASK-${taskCount}`;
        current = emptyItem(id, 'DEV', lineNo, line, task[1].toLowerCase() === 'x');
        current.refs = kiroRequirementRefs(line);
        continue;
      }
    }
    if (current) {
      current.text += ' ' + line.trim();
      if (layer === 'LLD' || layer === 'DEV') {
        for (const r of kiroRequirementRefs(line)) {
          if (!current.refs.includes(r)) current.refs.push(r);
        }
      }
      for (const id of extractIds(line, extra)) {
        if (id !== current.id && !current.refs.includes(id)) current.refs.push(id);
      }
    }
  }
  flush();
  void reqCount;

  return finishDoc(docMeta, raw, {
    phase, layer, featureId, preset: 'kiro-ears', definedItems,
    docRefs: definedItems.flatMap(i => i.refs)
  }, config);
}

function parseOpenSpec(docMeta, raw, config) {
  const posix = toPosix(docMeta.absPath);
  const base = path.basename(docMeta.absPath).toLowerCase();
  const changeMatch = posix.match(/\/openspec\/changes\/([^/]+)\//);
  const featureId = changeMatch ? changeMatch[1] : path.basename(path.dirname(docMeta.absPath));
  const extra = extraIdPatterns(config);
  let layer = 'OTHER';
  let phase = 'general';
  if (base === 'proposal.md') { layer = 'BRD'; phase = 'requirements'; }
  else if (base === 'spec.md' || posix.includes('/specs/')) { layer = 'FSD'; phase = 'requirements'; }
  else if (base === 'design.md') { layer = 'LLD'; phase = 'design'; }
  else if (base === 'tasks.md') { layer = 'DEV'; phase = 'development'; }

  const definedItems = [];
  const titleToId = new Map();
  const lines = raw.split(/\r?\n/);
  let current = null;
  let brCount = 0;
  let lldCount = 0;
  let taskCount = 0;
  const flush = () => { if (current) definedItems.push(current); current = null; };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineNo = i + 1;
    if (layer === 'BRD') {
      const bullet = line.match(/^\s*[-*+]\s+(.+)$/);
      if (bullet) {
        flush();
        brCount++;
        current = emptyItem(`BR-${String(brCount).padStart(2, '0')}`, 'BRD', lineNo, line);
        continue;
      }
    } else if (layer === 'FSD') {
      const req = line.match(/^###\s+Requirement:\s*(.+)$/i);
      if (req) {
        flush();
        const id = `FR-${slugify(req[1])}`;
        current = emptyItem(id, 'FSD', lineNo, line);
        titleToId.set(req[1].trim().toLowerCase(), id);
        continue;
      }
      const sc = line.match(/^####\s+Scenario:\s*(.+)$/i);
      if (sc) {
        flush();
        const id = `AC-${slugify(sc[1])}`;
        current = emptyItem(id, 'FSD', lineNo, line);
        const parent = [...titleToId.values()].pop();
        if (parent) current.refs = [parent];
        titleToId.set(sc[1].trim().toLowerCase(), id);
        continue;
      }
    } else if (layer === 'LLD') {
      const head = line.match(/^#{2,3}\s+(.+)$/);
      if (head) {
        flush();
        lldCount++;
        current = emptyItem(`LLD-${lldCount}`, 'LLD', lineNo, line);
        continue;
      }
    } else if (layer === 'DEV') {
      const task = line.match(/^\s*[-*+]\s+\[([ xX])\]\s+(?:(\d+(?:\.\d+)?)[.:)]\s+)?(.+)$/);
      if (task) {
        flush();
        taskCount++;
        const id = task[2] ? `TASK-${task[2]}` : `TASK-${taskCount}`;
        current = emptyItem(id, 'DEV', lineNo, line, task[1].toLowerCase() === 'x');
        continue;
      }
    }
    if (current) {
      current.text += ' ' + line.trim();
      for (const id of extractIds(line, extra)) {
        if (id !== current.id && !current.refs.includes(id)) current.refs.push(id);
      }
    }
  }
  flush();

  return finishDoc(docMeta, raw, {
    phase, layer, featureId, preset: 'openspec', definedItems,
    docRefs: definedItems.flatMap(i => i.refs),
    titleIndex: Object.fromEntries(titleToId)
  }, config);
}

function jiraFeatureId(docMeta, raw, config) {
  const fm = parseFrontmatter(raw);
  if (fm.feature) return fm.feature;
  const parts = toPosix(docMeta.relPath).split('/');
  const docsIdx = parts.findIndex(p => p === 'docs' || p === 'doc' || p === 'specs');
  if (docsIdx >= 0 && parts[docsIdx + 1]) {
    const folder = parts[docsIdx + 1].replace(/\.md$/i, '');
    const ticket = folder.match(/^([A-Z]{2,10}-\d+)/);
    if (ticket) return ticket[1];
    if (parts.length > docsIdx + 2) return folder;
  }
  const base = path.basename(docMeta.absPath, '.md');
  const ticket = base.match(/^([A-Z]{2,10}-\d+)/);
  if (ticket) return ticket[1];
  const extra = extraIdPatterns(config);
  const ids = extractIds(raw, extra).filter(id => /^[A-Z]{2,10}-\d+$/.test(id) && !/^(BR|FR|AC|US|REQ|LLD|HLD|API|EVT|TASK|TC)-/.test(id));
  if (ids.length) return ids[0];
  return base.replace(/-(brd|fsd|lld|hld|design|tasks?|dev|test|req)$/i, '');
}

function jiraLayer(docMeta, raw) {
  const fm = parseFrontmatter(raw);
  if (fm.layer) return fm.layer.toUpperCase();
  const name = path.basename(docMeta.absPath, '.md').toLowerCase();
  if (/(^|[-_])brd($|[-_])|business/.test(name)) return 'BRD';
  if (/(^|[-_])(fsd|requirements?|req)($|[-_])/.test(name)) return 'FSD';
  if (/(^|[-_])(lld|hld|design)($|[-_])/.test(name)) return 'LLD';
  if (/(^|[-_])(tasks?|dev|development)($|[-_])/.test(name)) return 'DEV';
  if (/(^|[-_])(test|qa|tc)($|[-_])/.test(name)) return 'TEST';
  return 'FSD';
}

function parseJiraHybrid(docMeta, raw, config) {
  const layer = jiraLayer(docMeta, raw);
  const phase = layer === 'BRD' || layer === 'FSD' ? 'requirements'
    : layer === 'LLD' ? 'design'
      : layer === 'DEV' ? 'development'
        : layer === 'TEST' ? 'testing' : 'general';
  const featureId = jiraFeatureId(docMeta, raw, config);
  const extra = extraIdPatterns(config);
  const ownPrefixes = {
    BRD: ['BR'],
    FSD: ['FR', 'AC', 'US', 'REQ'],
    LLD: ['LLD', 'HLD', 'API', 'EVT'],
    DEV: ['TASK'],
    TEST: ['TC']
  }[layer] || [];

  const defined = new Map();
  const docRefs = new Set();
  const lines = raw.split(/\r?\n/);
  let currentId = null;
  const ownRx = ownPrefixes.length ? new RegExp(`\\b(?:${ownPrefixes.join('|')})-\\d+(?:\\.\\d+)?\\b`) : null;
  const allIdRx = /\b(BR|FR|AC|US|REQ|LLD|HLD|API|EVT|TASK|TC)-\d+(?:\.\d+)?\b/g;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const lineNo = i + 1;
    const isDefLine = /^\s*(?:#{1,6}\s+|[-*+]\s+(?:\[[ xX]\]\s+)?|\|\s*)\**(?:BR|FR|AC|US|REQ|LLD|HLD|API|EVT|TASK|TC)-\d+/.test(line);
    const ownMatch = isDefLine && ownRx ? line.match(ownRx) : null;
    if (ownMatch) {
      currentId = ownMatch[0];
      const isChecked = /^\s*[-*+]\s+\[[xX]\]/.test(line);
      const isUnchecked = /^\s*[-*+]\s+\[\s\]/.test(line);
      if (!defined.has(currentId)) {
        defined.set(currentId, emptyItem(currentId, layer, lineNo, line, isChecked ? true : (isUnchecked ? false : null)));
      }
    } else if (currentId && defined.has(currentId) && line.trim()) {
      defined.get(currentId).text += ' ' + line.trim();
    }
    for (const m of line.matchAll(allIdRx)) {
      const foundId = m[0];
      const prefix = foundId.split('-')[0];
      if (!ownPrefixes.includes(prefix)) {
        docRefs.add(foundId);
        if (currentId && defined.has(currentId) && !defined.get(currentId).refs.includes(foundId)) {
          defined.get(currentId).refs.push(foundId);
        }
      }
    }
    for (const id of extractIds(line, extra)) {
      if (currentId && defined.has(currentId) && id !== currentId && !defined.get(currentId).refs.includes(id)) {
        defined.get(currentId).refs.push(id);
      }
    }
    for (const m of line.matchAll(/\[[^\]]+\]\(([^)]+\.md)\)/g)) {
      docRefs.add(`file:${path.basename(m[1])}`);
    }
  }

  return finishDoc(docMeta, raw, {
    phase, layer, featureId, preset: 'jira-hybrid',
    definedItems: [...defined.values()],
    docRefs: [...docRefs]
  }, config);
}

function detectDialect(docMeta, raw, config) {
  if (docMeta.preset && docMeta.preset !== 'auto' && config.mode !== 'force-auto') return docMeta.preset;
  if (/###\s+Requirement\s+\d+/i.test(raw) || /\bWHEN\b.+\bTHE SYSTEM SHALL\b/i.test(raw) || /_Requirements?:\s*[\d.]+_/i.test(raw)) {
    return 'kiro-ears';
  }
  if (/###\s+Requirement:\s+\S+/i.test(raw) || /####\s+Scenario:\s+\S+/i.test(raw)) return 'openspec';
  const posix = toPosix(docMeta.absPath);
  if (posix.includes('/.kiro/specs/')) return 'kiro-ears';
  if (posix.includes('/openspec/')) return 'openspec';
  if (/\/(requirements|design|development|testing)\//.test(posix)) return 'phase-folders';
  return docMeta.preset || 'jira-hybrid';
}

function crossLinkOpenSpecDocs(docs) {
  const byFeature = new Map();
  for (const doc of docs) {
    if (doc.preset !== 'openspec' || !doc.featureId) continue;
    if (!byFeature.has(doc.featureId)) byFeature.set(doc.featureId, []);
    byFeature.get(doc.featureId).push(doc);
  }
  for (const group of byFeature.values()) {
    const titles = [];
    for (const doc of group.filter(d => d.layer === 'FSD' || d.layer === 'BRD')) {
      for (const item of doc.definedItems) {
        const title = (item.text.match(/Requirement:\s*(.+)$/i) || item.text.match(/Scenario:\s*(.+)$/i) || [])[1];
        if (title) titles.push({ title: title.trim().toLowerCase(), id: item.id });
        titles.push({ title: item.id.toLowerCase(), id: item.id });
      }
      const cap = path.basename(path.dirname(doc.absPath || '')).toLowerCase();
      if (cap && cap !== 'specs') {
        const fr = doc.definedItems.find(i => i.layer === 'FSD');
        if (fr) titles.push({ title: cap.replace(/-/g, ' '), id: fr.id });
      }
    }
    for (const doc of group.filter(d => d.layer === 'LLD' || d.layer === 'DEV')) {
      const hay = (doc.rawText || '').toLowerCase();
      for (const item of doc.definedItems) {
        for (const t of titles) {
          if (t.title && hay.includes(t.title) && !item.refs.includes(t.id)) item.refs.push(t.id);
        }
        if (item.refs.length === 0) {
          const firstFr = titles.find(t => t.id.startsWith('FR-'));
          if (firstFr) item.refs.push(firstFr.id);
        }
      }
      doc.docRefs = [...new Set([...(doc.docRefs || []), ...doc.definedItems.flatMap(i => i.refs)])];
    }
  }
}

export function adaptDocument(docMeta, raw, config, defaultPhaseParser) {
  const schema = config || DEFAULT_SCHEMA_CONFIG;
  const frontmatter = parseFrontmatter(raw);
  const preset = frontmatter.preset || detectDialect(docMeta, raw, schema);

  if (preset === 'phase-folders' && typeof defaultPhaseParser === 'function') {
    const parsed = defaultPhaseParser(docMeta, raw);
    const withAnchors = finishDoc(docMeta, raw, {
      phase: parsed.phase,
      layer: parsed.layer,
      featureId: parsed.featureId,
      preset: 'phase-folders',
      definedItems: parsed.definedItems,
      docRefs: parsed.docRefs,
      symbols: parsed.symbols,
      operations: parsed.operations,
      verifiedFiles: parsed.verifiedFiles
    }, schema);
    withAnchors.piiViolations = parsed.piiViolations;
    withAnchors.ambiguous = parsed.ambiguous || withAnchors.ambiguous;
    return withAnchors;
  }
  if (preset === 'kiro-ears') return parseKiroEars(docMeta, raw, schema);
  if (preset === 'openspec') return parseOpenSpec(docMeta, raw, schema);
  return parseJiraHybrid(docMeta, raw, schema);
}

export function adaptDocuments(docMetas, config, defaultPhaseParser) {
  const docs = [];
  for (const meta of docMetas) {
    const raw = fs.readFileSync(meta.absPath, 'utf8');
    docs.push(adaptDocument(meta, raw, config, defaultPhaseParser));
  }
  crossLinkOpenSpecDocs(docs);
  return docs;
}

export function isConfiguredSddPath(filename, config) {
  const posix = toPosix(filename).replace(/^\.\//, '');
  if (!posix) return false;
  if (posix.includes('.kiro/specs/') || posix.startsWith('.kiro/specs')) return true;
  if (posix.includes('openspec/') || posix.startsWith('openspec')) return true;
  const sources = config?.sources || DEFAULT_SCHEMA_CONFIG.sources;
  for (const s of sources) {
    const root = toPosix(s.root || '');
    const suffix = root.replace(/^\.\.\/\*\*\//, '').replace(/^\.\//, '').replace(/^\*\*\//, '');
    if (suffix && posix.includes(suffix.replace(/\/$/, ''))) return true;
  }
  return false;
}
