// tools/sdd-brain/sync-hub.mjs
// v6 Safe Framework-Only Sync (Preserves 100% of Target Hub Project Data with SHA-256 Verification)
// Zero external dependencies (Node.js 20+ pure ESM)
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { HUB_DIR, atomicWrite, sh } from './sdd-engine.mjs';

export const SYNC_VERSION = '6.0.0';

export const FRAMEWORK_ALLOWLIST = [
  'tools/sdd-brain/*.mjs',
  'rules/ast-grep/**',
  'rules/ast-grep-tests/**',
  'sgconfig.yml',
  '.kiro/workflows/*.md',
  '.kiro/steering/graph-first-policy.md',
  'install.sh'
];

export const PRESERVED_PATTERNS = [
  'sdd/requirements/**',
  'sdd/design/**',
  'sdd/development/**',
  'sdd/testing/**',
  'sdd/constitution.md',
  'sdd/ontology.json',
  'sdd/domains/golden-references.md',
  'sdd-schema.config.json',
  'workspaces/*.code-workspace',
  '.kiro/steering/domain-glossary.md',
  '.kiro/steering/domains/**',
  '.kiro/memory/**'
];

const EXECUTABLE_BASENAMES = new Set(['cli.mjs', 'install.sh']);

function sha256File(filePath) {
  return crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
}

function toPosix(p) {
  return String(p || '').split(path.sep).join('/');
}

function walkFiles(baseDir, relPrefix = '', out = []) {
  const dir = relPrefix ? path.join(baseDir, relPrefix) : baseDir;
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
    const full = path.join(baseDir, rel);
    if (entry.isDirectory()) walkFiles(baseDir, rel, out);
    else if (entry.isFile()) out.push(toPosix(rel));
  }
  return out;
}

function expandPattern(rootDir, pattern) {
  const norm = toPosix(pattern);
  if (norm.endsWith('/**')) {
    const prefix = norm.slice(0, -3);
    const full = path.join(rootDir, prefix);
    if (!fs.existsSync(full)) return [];
    return walkFiles(rootDir, prefix).sort();
  }
  if (norm.includes('/*.')) {
    const slash = norm.lastIndexOf('/');
    const dirRel = norm.slice(0, slash);
    const ext = norm.slice(slash + 2); // "*.mjs" -> ".mjs"
    const fullDir = path.join(rootDir, dirRel);
    if (!fs.existsSync(fullDir)) return [];
    return fs.readdirSync(fullDir, { withFileTypes: true })
      .filter(e => e.isFile() && e.name.endsWith(ext))
      .map(e => toPosix(`${dirRel}/${e.name}`))
      .sort();
  }
  const full = path.join(rootDir, norm);
  return fs.existsSync(full) && fs.statSync(full).isFile() ? [norm] : [];
}

function collectPreservedHashes(targetHubDir) {
  const map = new Map();
  for (const pat of PRESERVED_PATTERNS) {
    for (const rel of expandPattern(targetHubDir, pat)) {
      if (rel === '.kiro/memory/sync-manifest.json') continue;
      if (rel.startsWith('.kiro/memory/sync-backups/')) continue;
      const full = path.join(targetHubDir, rel);
      map.set(rel, sha256File(full));
    }
  }
  return map;
}

function checkMcpConfig(targetHubDir) {
  const mcpPath = path.join(os.homedir(), '.kiro/settings/mcp.json');
  if (!fs.existsSync(mcpPath)) {
    return { status: 'NOT_FOUND', path: mcpPath, pointsToTargetHub: false, collisions: [] };
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(mcpPath, 'utf8'));
    const servers = parsed.mcpServers || {};
    const names = Object.keys(servers);
    const collisions = names.filter(s => /(graphify|gitnexus|serena|ast-grep)/i.test(s));
    const sddEntry = servers['sdd-brain'];
    const argsStr = JSON.stringify(sddEntry?.args || []);
    const expectedCli = path.join(targetHubDir, 'tools/sdd-brain/cli.mjs');
    return {
      status: 'OK',
      path: mcpPath,
      servers: names,
      pointsToTargetHub: argsStr.includes(expectedCli),
      sddBrainArgs: sddEntry?.args || null,
      collisions
    };
  } catch (err) {
    return { status: 'UNREADABLE', path: mcpPath, error: err.message, pointsToTargetHub: false, collisions: [] };
  }
}

function restartActiveDaemon() {
  if (process.platform === 'darwin') {
    const uid = typeof process.getuid === 'function' ? process.getuid() : null;
    if (uid === null) return { active: false, restarted: false, reason: 'no uid' };
    const service = `gui/${uid}/com.vanhieptech.sdd-brain.daemon`;
    try {
      execFileSync('launchctl', ['print', service], { stdio: 'ignore' });
    } catch {
      return { active: false, restarted: false, manager: 'launchd' };
    }
    try {
      execFileSync('launchctl', ['kickstart', '-k', service], { stdio: 'ignore' });
      return { active: true, restarted: true, manager: 'launchd', service };
    } catch (err) {
      return { active: true, restarted: false, manager: 'launchd', service, error: err.message };
    }
  }
  if (process.platform === 'linux') {
    try {
      execFileSync('systemctl', ['--user', 'is-active', 'sdd-brain.service'], { stdio: 'ignore' });
    } catch {
      return { active: false, restarted: false, manager: 'systemd' };
    }
    try {
      execFileSync('systemctl', ['--user', 'restart', 'sdd-brain.service'], { stdio: 'ignore' });
      return { active: true, restarted: true, manager: 'systemd', service: 'sdd-brain.service' };
    } catch (err) {
      return { active: true, restarted: false, manager: 'systemd', service: 'sdd-brain.service', error: err.message };
    }
  }
  return { active: false, restarted: false, manager: process.platform };
}

export function syncHub({
  sourceHubDir = HUB_DIR,
  targetHubDir,
  dryRun = false,
  skipHostChecks = false
} = {}) {
  if (!targetHubDir) throw new Error('syncHub requires targetHubDir');
  const srcRoot = path.resolve(sourceHubDir);
  const dstRoot = path.resolve(targetHubDir);

  if (!fs.existsSync(dstRoot) || !fs.statSync(dstRoot).isDirectory()) {
    throw new Error(`Target hub directory does not exist: ${dstRoot}`);
  }
  if (srcRoot === dstRoot) {
    throw new Error(`Source and target hub directories must differ: ${dstRoot}`);
  }

  // Build framework file list strictly from FRAMEWORK_ALLOWLIST
  const frameworkRelSet = new Set();
  for (const pat of FRAMEWORK_ALLOWLIST) {
    for (const rel of expandPattern(srcRoot, pat)) {
      frameworkRelSet.add(rel);
    }
  }
  const frameworkFiles = [...frameworkRelSet].sort();

  // Safety barrier: verify no allowlisted file overlaps preserved project data
  const preservedBefore = collectPreservedHashes(dstRoot);
  for (const rel of frameworkFiles) {
    if (preservedBefore.has(rel)) {
      throw new Error(`Refusing to sync "${rel}" because it collides with preserved project data.`);
    }
  }

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const backupRoot = path.join(dstRoot, '.kiro/memory/sync-backups', stamp);
  const syncedFiles = [];
  const backedUpFiles = [];
  const unchangedFiles = [];

  for (const rel of frameworkFiles) {
    const srcPath = path.join(srcRoot, rel);
    const dstPath = path.join(dstRoot, rel);
    const srcHash = sha256File(srcPath);
    const exists = fs.existsSync(dstPath);
    const dstHash = exists ? sha256File(dstPath) : null;

    if (exists && dstHash === srcHash) {
      unchangedFiles.push(rel);
      continue;
    }

    if (!dryRun) {
      if (exists) {
        const bakPath = path.join(backupRoot, rel);
        fs.mkdirSync(path.dirname(bakPath), { recursive: true });
        fs.copyFileSync(dstPath, bakPath);
        backedUpFiles.push(rel);
      }
      fs.mkdirSync(path.dirname(dstPath), { recursive: true });
      fs.copyFileSync(srcPath, dstPath);
      if (EXECUTABLE_BASENAMES.has(path.basename(rel))) {
        fs.chmodSync(dstPath, 0o755);
      }
    } else if (exists) {
      backedUpFiles.push(rel);
    }
    syncedFiles.push(rel);
  }

  // Verify 100% SHA-256 integrity of every preserved file after sync
  const preservedAfter = collectPreservedHashes(dstRoot);
  const integrityErrors = [];
  for (const [rel, beforeHash] of preservedBefore.entries()) {
    const afterHash = preservedAfter.get(rel);
    if (afterHash !== beforeHash) {
      integrityErrors.push(`${rel}: before=${beforeHash.slice(0, 12)} after=${(afterHash || 'MISSING').slice(0, 12)}`);
    }
  }
  if (integrityErrors.length > 0) {
    throw new Error(`Preserved project data integrity check FAILED:\n${integrityErrors.join('\n')}`);
  }

  const sourceCommit = sh('git rev-parse --short HEAD', srcRoot) || 'unknown';
  const mcpCheck = !dryRun && !skipHostChecks ? checkMcpConfig(dstRoot) : null;
  const daemonStatus = !dryRun && !skipHostChecks ? restartActiveDaemon() : null;

  const manifest = {
    version: SYNC_VERSION,
    syncedAt: new Date().toISOString(),
    sourceCommit,
    dryRun: Boolean(dryRun),
    syncedFiles,
    unchangedFiles,
    backedUpFiles,
    backupDir: !dryRun && backedUpFiles.length > 0 ? backupRoot : null,
    preservedFilesVerified: preservedBefore.size,
    preservedIntegrityOk: true,
    mcpCheck,
    daemonRestarted: Boolean(daemonStatus?.restarted),
    daemonStatus
  };

  if (!dryRun) {
    const manifestPath = path.join(dstRoot, '.kiro/memory/sync-manifest.json');
    atomicWrite(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
  }

  return manifest;
}
