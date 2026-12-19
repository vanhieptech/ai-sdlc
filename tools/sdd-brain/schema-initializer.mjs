// tools/sdd-brain/schema-initializer.mjs
// 0-Token Auto-Discovery: topology scan, dialect scoring, ID mining, safe config emit
// Zero external dependencies (Node.js 20+ pure ESM)
import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_SCHEMA_CONFIG,
  discoverSddDocuments,
  extractCodeAnchors,
  loadSchemaConfig,
  schemaConfigPath,
  BOILERPLATE_FILES,
  ADAPTER_IGNORE_DIRS
} from './schema-adapter.mjs';

const TICKET_PREFIX_BLACKLIST = new Set([
  'UTF', 'ISO', 'SHA', 'MD', 'AES', 'RSA', 'TLS', 'SSL', 'HTTP', 'HTTPS', 'REST',
  'JSON', 'YAML', 'HTML', 'CSS', 'SQL', 'JWT', 'UUID', 'ASCII', 'BASE', 'EC', 'ES',
  'JDK', 'JRE', 'LTS', 'RFC', 'CVE', 'CWE', 'OWASP', 'CORS', 'CSRF', 'XSS', 'SAML',
  'OIDC', 'OAUTH', 'LDAP', 'SMTP', 'MIME', 'POSIX', 'LINUX', 'MACOS', 'WIN', 'ARM',
  'X86', 'AMD', 'API', 'EVT', 'BR', 'FR', 'AC', 'US', 'REQ', 'LLD', 'HLD', 'TASK',
  'TC', 'QA', 'DES', 'BIZ', 'EPIC', 'VND', 'USD', 'EUR', 'GBP', 'JPY',
  'SAMPLE', 'CLEAN', 'PHASE', 'SYNTH', 'GAP', 'BA', 'TL', 'LG', 'CR', 'UAT'
]);

const BANKING_INDICATORS = [
  { id: 'cif', rx: /\bcif\b/i },
  { id: 'maker-checker', rx: /maker[- ]?checker/i },
  { id: 'fx', rx: /\bfx\b/i },
  { id: 'payroll', rx: /\bpayroll\b/i },
  { id: 'merchant', rx: /\bmerchant\b/i },
  { id: 'core banking', rx: /core[- ]banking/i },
  { id: 'cut-off', rx: /cut[- ]?off/i },
  { id: 'bigdecimal', rx: /\bbigdecimal\b/i },
  { id: 'onboarding', rx: /\bonboarding\b/i }
];

const SDD_SIGNAL_RX = /(\bWHEN\b.+\bSHALL\b|###\s+Requirement|####\s+Scenario|_Requirements?:|^\s*(?:[-*+]\s+|\*\*)?(?:BR|FR|AC|US|REQ|LLD|HLD)-\d+)/im;
const SDD_FILENAME_RX = /(^|[-_])(brd|fsd|lld|hld|design|requirements?|tasks?|proposal|spec)([-_.]|$)/i;
const NON_SDD_FILENAME_RX = /(report|playbook|effectiveness|readme|changelog|contributing|license)/i;

function toPosix(p) {
  return String(p || '').split(path.sep).join('/');
}

function listCandidateRepos(workspaceRoot, hubDir) {
  const hubBase = path.basename(hubDir);
  const repos = [];
  if (!fs.existsSync(workspaceRoot)) return repos;
  const considerDir = (dir) => {
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); }
    catch { return; }
    for (const e of entries) {
      if (!e.isDirectory() || e.name.startsWith('.') || e.name === hubBase) continue;
      if (ADAPTER_IGNORE_DIRS.has(e.name)) continue;
      const full = path.join(dir, e.name);
      if (fs.existsSync(path.join(full, '.git'))) repos.push(full);
      else {
        let nested;
        try { nested = fs.readdirSync(full, { withFileTypes: true }); }
        catch { continue; }
        for (const n of nested) {
          if (!n.isDirectory() || n.name.startsWith('.')) continue;
          const nestedFull = path.join(full, n.name);
          if (fs.existsSync(path.join(nestedFull, '.git'))) repos.push(nestedFull);
        }
      }
    }
  };
  considerDir(workspaceRoot);
  return [...new Set(repos)].sort();
}

function walkMdLimited(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); }
  catch { return out; }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (e.name === '.kiro') {
        const specs = path.join(full, 'specs');
        if (fs.existsSync(specs)) walkMdLimited(specs, out);
        continue;
      }
      if (ADAPTER_IGNORE_DIRS.has(e.name)) continue;
      walkMdLimited(full, out);
    } else if (e.isFile() && e.name.endsWith('.md') && !BOILERPLATE_FILES.has(e.name.toLowerCase())) {
      out.push(full);
    }
  }
  return out;
}

function looksLikeSddDocs(files) {
  if (files.length === 0) return false;
  let hits = 0;
  for (const f of files) {
    const base = path.basename(f);
    if (NON_SDD_FILENAME_RX.test(base)) continue;
    if (SDD_FILENAME_RX.test(base)) { hits++; continue; }
    try {
      const raw = fs.readFileSync(f, 'utf8').slice(0, 4000);
      if (SDD_SIGNAL_RX.test(raw)) hits++;
    } catch {}
  }
  return hits > 0;
}

function scoreDialect(files, sourceKind) {
  const scores = { 'kiro-ears': 0, openspec: 0, 'phase-folders': 0, 'jira-hybrid': 0 };
  if (sourceKind === 'kiro') scores['kiro-ears'] += 8;
  if (sourceKind === 'openspec') scores.openspec += 8;
  if (sourceKind === 'phase') scores['phase-folders'] += 8;
  if (sourceKind === 'docs') scores['jira-hybrid'] += 3;

  for (const f of files) {
    let raw = '';
    try { raw = fs.readFileSync(f, 'utf8'); } catch { continue; }
    if (/\bWHEN\b.+\bTHE SYSTEM SHALL\b/i.test(raw) || /_Requirements?:\s*[\d.]+_/i.test(raw) || /^###\s+Requirement\s+\d+/im.test(raw)) {
      scores['kiro-ears'] += 5;
    }
    if (/^###\s+Requirement:\s+\S+/im.test(raw) || /^####\s+Scenario:\s+\S+/im.test(raw)) {
      scores.openspec += 5;
    }
    const posix = toPosix(f);
    if (/\/(requirements|design|development|testing)\//.test(posix)) scores['phase-folders'] += 3;
    if (/\b[A-Z]{2,10}-\d+\b/.test(raw) || /\/docs\//.test(posix)) scores['jira-hybrid'] += 2;
  }

  return Object.entries(scores).sort((a, b) => b[1] - a[1])[0][0];
}

function mineTicketPrefixes(texts) {
  const counts = new Map();
  const rx = /\b([A-Z]{2,10})-(\d+)\b/g;
  for (const text of texts) {
    for (const m of text.matchAll(rx)) {
      const prefix = m[1];
      if (TICKET_PREFIX_BLACKLIST.has(prefix)) continue;
      counts.set(prefix, (counts.get(prefix) || 0) + 1);
    }
  }
  return [...counts.entries()].filter(([, n]) => n >= 2).map(([p]) => p).sort();
}

function detectAnchors(texts) {
  let explicit = 0;
  let implicitFiles = 0;
  let markdownLinks = 0;
  let operations = 0;
  const probe = {
    customOverrides: {
      implicitCodeAnchors: {
        enabled: true,
        extractBacktickFiles: true,
        extractMarkdownFileLinks: true,
        extractBacktickOperations: true
      }
    }
  };
  for (const text of texts) {
    explicit += (text.match(/\[(?:VERIFIED|SYMBOL|NEW_SYMBOL|OPERATION):/g) || []).length;
    const anchors = extractCodeAnchors(text, probe);
    implicitFiles += anchors.filter(a => a.kind === 'file' && a.implicit).length;
    markdownLinks += (text.match(/\[[^\]]+\]\((?!\s*https?:)[^)]+\.(?:java|ts|tsx|js|yaml|yml)(?:#[^)]+)?\)/gi) || []).length;
    operations += (text.match(/\boperationId:\s*`?[A-Za-z_][\w$]*`?/g) || []).length;
  }
  const useImplicit = explicit === 0 || implicitFiles > explicit;
  return {
    enabled: useImplicit || implicitFiles > 0,
    extractBacktickFiles: useImplicit || implicitFiles > 0,
    extractMarkdownFileLinks: markdownLinks > 0 || useImplicit,
    extractBacktickOperations: operations > 0 || useImplicit,
    explicit,
    implicitFiles
  };
}

function detectInvariantPack(texts, repoNames) {
  const hay = `${texts.join('\n')}\n${repoNames.join('\n')}`.toLowerCase();
  const hits = BANKING_INDICATORS.filter(ind => ind.rx.test(hay)).map(ind => ind.id);
  return { pack: hits.length >= 2 ? 'corporate-banking' : 'none', hits };
}

function gradualPolicy() {
  return {
    enforcement: 'gradual',
    severityOverrides: {
      SCOPE_CREEP: 'WARN',
      UNANCHORED_LLD: 'WARN',
      UNMAPPED_LLD: 'INFO',
      CODE_DRIFT: 'BLOCKER',
      GHOST_REF: 'BLOCKER',
      UNCOVERED_BR: 'BLOCKER',
      UNCOVERED_FR: 'BLOCKER',
      NUMERIC_CONFLICT: 'HIGH',
      AMBIGUOUS_SPEC: 'HIGH'
    },
    allowImplicitTaskToRequirement: true
  };
}

function strictPolicy() {
  return {
    enforcement: 'strict',
    severityOverrides: {},
    allowImplicitTaskToRequirement: false
  };
}

function sourceRootForConfig(absRoot, hubDir) {
  const rel = path.relative(hubDir, absRoot);
  return toPosix(rel.startsWith('.') ? rel : `./${rel}`);
}

export function initSchema({ hubDir, workspaceRoot, dryRun = false, force = false, strict = false } = {}) {
  const started = Date.now();
  const repos = listCandidateRepos(workspaceRoot, hubDir);
  const detectedSources = [];

  const hubSdd = path.join(hubDir, 'sdd');
  if (fs.existsSync(hubSdd)) {
    const files = walkMdLimited(hubSdd);
    if (files.length > 0) {
      detectedSources.push({
        id: 'hub-phase-sdd',
        absRoot: hubSdd,
        root: './sdd',
        kind: 'phase',
        files,
        preset: scoreDialect(files, 'phase'),
        repoOwner: path.basename(hubDir)
      });
    }
  }

  for (const repoDir of repos) {
    const repoName = path.basename(repoDir);
    const kiroSpecs = path.join(repoDir, '.kiro/specs');
    if (fs.existsSync(kiroSpecs)) {
      const files = walkMdLimited(kiroSpecs);
      if (files.length > 0) {
        detectedSources.push({
          id: `repo-kiro-specs:${repoName}`,
          absRoot: kiroSpecs,
          root: sourceRootForConfig(kiroSpecs, hubDir),
          kind: 'kiro',
          files,
          preset: scoreDialect(files, 'kiro'),
          repoOwner: repoName
        });
      }
    }
    const openspec = path.join(repoDir, 'openspec/changes');
    if (fs.existsSync(openspec)) {
      const files = walkMdLimited(openspec);
      if (files.length > 0) {
        detectedSources.push({
          id: `repo-openspec:${repoName}`,
          absRoot: openspec,
          root: sourceRootForConfig(openspec, hubDir),
          kind: 'openspec',
          files,
          preset: scoreDialect(files, 'openspec'),
          repoOwner: repoName
        });
      }
    }
    const repoSdd = path.join(repoDir, 'sdd');
    if (fs.existsSync(repoSdd) && path.resolve(repoSdd) !== path.resolve(hubSdd)) {
      const files = walkMdLimited(repoSdd);
      if (looksLikeSddDocs(files)) {
        detectedSources.push({
          id: `repo-sdd:${repoName}`,
          absRoot: repoSdd,
          root: sourceRootForConfig(repoSdd, hubDir),
          kind: 'phase',
          files,
          preset: scoreDialect(files, 'phase'),
          repoOwner: repoName
        });
      }
    }
    for (const docsName of ['docs', 'doc', 'specs']) {
      const docsDir = path.join(repoDir, docsName);
      if (!fs.existsSync(docsDir)) continue;
      const files = walkMdLimited(docsDir);
      if (!looksLikeSddDocs(files)) continue;
      detectedSources.push({
        id: `repo-${docsName}:${repoName}`,
        absRoot: docsDir,
        root: sourceRootForConfig(docsDir, hubDir),
        kind: 'docs',
        files,
        preset: scoreDialect(files, 'docs'),
        repoOwner: repoName
      });
    }
  }

  const allFiles = detectedSources.flatMap(s => s.files);
  const texts = allFiles.map(f => {
    try { return fs.readFileSync(f, 'utf8'); } catch { return ''; }
  });
  const customTicketPrefixes = mineTicketPrefixes(texts);
  const anchors = detectAnchors(texts);
  const invariant = detectInvariantPack(texts, repos.map(r => path.basename(r)));
  const hasLegacy = detectedSources.some(s => s.preset !== 'phase-folders');
  const gatePolicy = strict ? strictPolicy() : (hasLegacy || detectedSources.length > 0 ? gradualPolicy() : structuredClone(DEFAULT_SCHEMA_CONFIG.gatePolicy));

  const idPatterns = { BRD: [], FSD: [], LLD: [], DEV: [], TEST: [] };
  for (const prefix of customTicketPrefixes) {
    idPatterns.BRD.push(`\\b${prefix}-\\d+\\b`);
  }

  const config = {
    schemaVersion: '1.0',
    mode: 'auto',
    sources: detectedSources.map(s => ({ id: s.id, root: s.root, preset: s.preset })),
    customOverrides: {
      idPatterns,
      referencePatterns: customTicketPrefixes.map(p => `\\b${p}-\\d+\\b`),
      implicitCodeAnchors: {
        enabled: anchors.enabled,
        extractBacktickFiles: anchors.extractBacktickFiles,
        extractMarkdownFileLinks: anchors.extractMarkdownFileLinks,
        extractBacktickOperations: anchors.extractBacktickOperations
      },
      ambiguityMarkers: [...DEFAULT_SCHEMA_CONFIG.customOverrides.ambiguityMarkers],
      invariantPack: invariant.pack
    },
    gatePolicy
  };

  if (config.sources.length === 0) {
    config.sources = structuredClone(DEFAULT_SCHEMA_CONFIG.sources);
  }

  const configPath = schemaConfigPath(hubDir);
  const exists = fs.existsSync(configPath);
  let written = false;
  let backedUpTo = null;
  let skippedReason = null;

  if (dryRun) {
    skippedReason = 'dry-run';
  } else if (exists && !force) {
    skippedReason = 'exists';
  } else {
    if (exists && force) {
      backedUpTo = `${configPath}.bak.${Date.now()}`;
      fs.copyFileSync(configPath, backedUpTo);
    }
    fs.writeFileSync(configPath, JSON.stringify(config, null, 2) + '\n');
    written = true;
  }

  return {
    configPath,
    written,
    backedUpTo,
    skippedReason,
    detectedSources: detectedSources.map(s => ({
      id: s.id, root: s.root, preset: s.preset, repoOwner: s.repoOwner, fileCount: s.files.length
    })),
    customTicketPrefixes,
    invariantPack: invariant.pack,
    invariantHits: invariant.hits,
    enforcement: gatePolicy.enforcement,
    implicitCodeAnchors: config.customOverrides.implicitCodeAnchors,
    durationMs: Date.now() - started,
    config,
    existingConfig: exists ? loadSchemaConfig(hubDir) : null
  };
}

export function formatInitSchemaReport(report) {
  const lines = [
    '=== sdd-brain init-schema (0-Token Auto-Discovery) ===',
    `Duration: ${report.durationMs}ms`,
    `Config: ${report.configPath}`,
    `Write: ${report.written ? 'YES' : `NO (${report.skippedReason || 'skipped'})`}`,
    report.backedUpTo ? `Backup: ${report.backedUpTo}` : null,
    `Enforcement: ${report.enforcement}`,
    `Invariant pack: ${report.invariantPack}${report.invariantHits?.length ? ` (${report.invariantHits.join(', ')})` : ''}`,
    `Custom ticket prefixes: ${report.customTicketPrefixes.join(', ') || '(none)'}`,
    `Implicit backtick files: ${report.implicitCodeAnchors?.extractBacktickFiles ? 'ON' : 'OFF'}`,
    '',
    'Discovered sources:'
  ].filter(x => x !== null);

  if (report.detectedSources.length === 0) {
    lines.push('  (none — defaults will keep hub ./sdd + sibling .kiro/specs + openspec/changes)');
  } else {
    for (const s of report.detectedSources) {
      lines.push(`  - ${s.id}  preset=${s.preset}  files=${s.fileCount}  root=${s.root}`);
    }
  }

  if (report.skippedReason === 'exists') {
    lines.push('', 'Existing sdd-schema.config.json left unchanged. Re-run with --force to overwrite (creates .bak.<timestamp>).');
  } else if (report.skippedReason === 'dry-run') {
    lines.push('', 'Dry-run only. Re-run without --dry-run (and --force if the file already exists) to write.');
  }

  lines.push('', 'Next: node tools/sdd-brain/cli.mjs sync');
  return lines.join('\n') + '\n';
}

// Keep discoverSddDocuments reachable for tests that import initializer only
export { discoverSddDocuments };
