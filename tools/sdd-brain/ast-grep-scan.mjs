// tools/sdd-brain/ast-grep-scan.mjs
// Zero-dependency ast-grep CLI resolver + changed-line scan helper (Node 20+ ESM)
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const LOCAL_BIN_CANDIDATES = [
  path.join(os.homedir(), '.local/bin/ast-grep'),
  path.join(os.homedir(), '.local/lib/ast-grep/node_modules/.bin/ast-grep')
];

function isExecutable(filePath) {
  try {
    fs.accessSync(filePath, fs.constants.X_OK);
    return fs.statSync(filePath).isFile() || fs.statSync(filePath).isSymbolicLink();
  } catch {
    try {
      return fs.existsSync(filePath);
    } catch {
      return false;
    }
  }
}

function whichOnPath(binName, envPath = process.env.PATH || '') {
  for (const dir of envPath.split(path.delimiter).filter(Boolean)) {
    const candidate = path.join(dir, binName);
    if (isExecutable(candidate)) return candidate;
  }
  return null;
}

export function resolveAstGrepBin(overrides = {}) {
  if (overrides.astGrepBin === null) return null;
  if (typeof overrides.astGrepBin === 'string' && overrides.astGrepBin) {
    return isExecutable(overrides.astGrepBin) ? overrides.astGrepBin : null;
  }
  const fromPath = whichOnPath('ast-grep', overrides.pathEnv || process.env.PATH || '');
  if (fromPath) return fromPath;
  for (const candidate of LOCAL_BIN_CANDIDATES) {
    if (isExecutable(candidate)) return candidate;
  }
  return null;
}

export function resolveSgConfigPath(hubDir) {
  const cfg = path.join(hubDir, 'sgconfig.yml');
  return fs.existsSync(cfg) ? cfg : null;
}

function parseJsonFindings(raw) {
  const text = String(raw || '').trim();
  if (!text) return [];
  try {
    const parsed = JSON.parse(text);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    const start = text.indexOf('[');
    const end = text.lastIndexOf(']');
    if (start >= 0 && end > start) {
      try {
        const parsed = JSON.parse(text.slice(start, end + 1));
        return Array.isArray(parsed) ? parsed : [];
      } catch {
        return [];
      }
    }
    return [];
  }
}

export function runAstGrep(bin, args, options = {}) {
  try {
    const stdout = execFileSync(bin, args, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      maxBuffer: 20 * 1024 * 1024,
      cwd: options.cwd,
      env: options.env || process.env
    });
    return { status: 0, stdout: stdout || '', stderr: '' };
  } catch (err) {
    return {
      status: typeof err.status === 'number' ? err.status : 1,
      stdout: err.stdout ? String(err.stdout) : '',
      stderr: err.stderr ? String(err.stderr) : String(err.message || err)
    };
  }
}

export function scanFilesWithAstGrep({ bin, configPath, files, cwd }) {
  if (!bin || !configPath || !files.length) return [];
  const existing = files.filter(f => fs.existsSync(f) && fs.statSync(f).isFile());
  if (existing.length === 0) return [];
  const result = runAstGrep(bin, ['scan', '-c', configPath, '--json=compact', ...existing], { cwd });
  return parseJsonFindings(result.stdout);
}

export function findingLineRange(finding) {
  const start = Number(finding?.range?.start?.line ?? 0) + 1;
  const end = Number(finding?.range?.end?.line ?? finding?.range?.start?.line ?? 0) + 1;
  return { start, end: Math.max(start, end) };
}

export function findingOverlapsLines(finding, lineSet, isNewFile) {
  if (isNewFile) return true;
  if (!lineSet || lineSet.size === 0) return false;
  const { start, end } = findingLineRange(finding);
  for (let line = start; line <= end; line++) {
    if (lineSet.has(line)) return true;
  }
  return false;
}

export function normalizeAstGrepSeverity(finding) {
  const sev = String(finding?.severity || 'error').toLowerCase();
  if (sev === 'warning' || sev === 'warn') return 'warning';
  if (sev === 'hint' || sev === 'info') return 'warning';
  return 'error';
}
