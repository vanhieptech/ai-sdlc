// tools/sdd-brain/repo-manager.mjs
// Zero-dependency Repo Lifecycle CLI commands (add-repo / remove-repo + .code-workspace sync)
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import {
  HUB_DIR, WORKSPACE_ROOT, SDD_DIR, ENRICHED_ENV,
  createEngine
} from './sdd-engine.mjs';
import { compileArchitecture } from './domain-compiler.mjs';

function runBin(bin, args, cwd, inherit = false) {
  return execFileSync(bin, args, {
    cwd,
    env: ENRICHED_ENV,
    encoding: 'utf8',
    stdio: inherit ? 'inherit' : ['ignore', 'pipe', 'pipe']
  });
}

function parseRepoName(source, explicitName) {
  if (explicitName) return explicitName.replace(/[^\w.-]/g, '');
  const cleaned = source.replace(/\/+$/, '').replace(/\.git$/i, '');
  const seg = cleaned.split(/[/:]/).filter(Boolean).pop();
  if (!seg) throw new Error(`Cannot derive repository name from "${source}"`);
  return seg;
}

function isGitUrl(source) {
  return /^(https?:\/\/|ssh:\/\/|git@|file:\/\/)/i.test(source) || /\.git$/i.test(source);
}

// ---------------------------------------------------------------------------
// Safely update Kiro .code-workspace files (preserves existing folders/settings)
// ---------------------------------------------------------------------------
function updateCodeWorkspace({ hubDir, workspaceName, repoName, action }) {
  const wsDir = path.join(hubDir, 'workspaces');
  fs.mkdirSync(wsDir, { recursive: true });

  const targetFiles = workspaceName
    ? [path.join(wsDir, workspaceName.endsWith('.code-workspace') ? workspaceName : `${workspaceName}.code-workspace`)]
    : fs.readdirSync(wsDir).filter(f => f.endsWith('.code-workspace')).map(f => path.join(wsDir, f));

  if (action === 'add' && targetFiles.length === 0) return [];

  const relRepoPath = `../../${repoName}`;
  const updated = [];

  for (const wsFile of targetFiles) {
    let wsObj = {
      folders: [{ name: 'AI-Brain (Steering & SDD)', path: '..' }],
      settings: {
        'git.autoRepositoryDetection': 'subfolders',
        'search.exclude': {
          '**/.codegraph': true,
          '**/graphify-out': true,
          '**/target': true,
          '**/dist': true
        }
      }
    };

    if (fs.existsSync(wsFile)) {
      wsObj = JSON.parse(fs.readFileSync(wsFile, 'utf8'));
      if (!Array.isArray(wsObj.folders)) wsObj.folders = [];
    }

    if (action === 'add') {
      const hasHub = wsObj.folders.some(f => f.path === '..');
      if (!hasHub) wsObj.folders.unshift({ name: 'AI-Brain (Steering & SDD)', path: '..' });

      const alreadyIn = wsObj.folders.some(f => f.path === relRepoPath || path.basename(f.path || '') === repoName);
      if (!alreadyIn) {
        wsObj.folders.push({ name: repoName, path: relRepoPath });
      }
      fs.writeFileSync(wsFile, JSON.stringify(wsObj, null, 2) + '\n');
      updated.push(path.relative(hubDir, wsFile));
    }

    if (action === 'remove' && fs.existsSync(wsFile)) {
      const before = wsObj.folders.length;
      wsObj.folders = wsObj.folders.filter(f => f.path !== relRepoPath && path.basename(f.path || '') !== repoName);
      if (wsObj.folders.length !== before) {
        fs.writeFileSync(wsFile, JSON.stringify(wsObj, null, 2) + '\n');
        updated.push(path.relative(hubDir, wsFile));
      }
    }
  }

  return updated;
}

// ---------------------------------------------------------------------------
// Injectable Factory (supports isolated os.tmpdir() unit tests)
// ---------------------------------------------------------------------------
export function createRepoManager(overrides = {}) {
  const hubDir = overrides.hubDir || HUB_DIR;
  const workspaceRoot = overrides.workspaceRoot || WORKSPACE_ROOT;
  const sddDir = overrides.sddDir || SDD_DIR;
  const memoryDir = overrides.memoryDir || path.join(hubDir, '.kiro/memory');
  const stateFile = overrides.stateFile || path.join(memoryDir, 'sdd-state.json');
  const detachedDir = path.join(workspaceRoot, '.detached');
  const generatedDir = path.join(sddDir, 'domains/_generated');
  const archivedDir = path.join(sddDir, 'domains/_archived');
  const engine = overrides.engine || createEngine({
    hubDir,
    workspaceRoot,
    sddDir,
    memoryDir,
    stateFile,
    skipAutoGraphify: overrides.skipExternalTools
  });

  function addRepo({ source, name, branch, workspace, skipExternalTools = false }) {
    if (!source) {
      throw new Error('Usage: cli.mjs add-repo <git-url | repo-name> [--workspace <domain>] [--branch <branch>] [--name <repo-name>]');
    }

    const repoName = parseRepoName(source, name);
    const targetDir = path.join(workspaceRoot, repoName);
    const detachedPath = path.join(detachedDir, repoName);
    const steps = [];

    // 1. Warm-restore from .detached/, attach existing repo, or clone new Git URL
    if (fs.existsSync(targetDir)) {
      if (!fs.existsSync(path.join(targetDir, '.git'))) {
        throw new Error(`Directory "${targetDir}" exists but is not a Git repository.`);
      }
      steps.push(`Attached existing repo at ${repoName}`);
    } else if (fs.existsSync(detachedPath)) {
      fs.renameSync(detachedPath, targetDir);
      steps.push(`Warm-restored "${repoName}" from .detached/ (0s clone)`);

      for (const suffix of ['.blueprint.md', '.dna.md']) {
        const archFile = path.join(archivedDir, `${repoName}${suffix}`);
        if (fs.existsSync(archFile)) {
          fs.mkdirSync(generatedDir, { recursive: true });
          fs.renameSync(archFile, path.join(generatedDir, `${repoName}${suffix}`));
        }
      }
    } else if (isGitUrl(source) || fs.existsSync(path.resolve(source))) {
      const cloneArgs = ['clone'];
      if (branch) cloneArgs.push('--branch', branch);
      cloneArgs.push(source, targetDir);
      runBin('git', cloneArgs, workspaceRoot, !overrides.quiet);
      steps.push(`Cloned "${repoName}" into ${workspaceRoot}`);
    } else {
      throw new Error(`Source "${source}" is neither a valid Git URL nor an existing/detached repo.`);
    }

    // 2. Initialize CodeGraph index (uses v0.9.3 non-interactive flag -i)
    if (!skipExternalTools && !fs.existsSync(path.join(targetDir, '.codegraph'))) {
      try {
        runBin('codegraph', ['init', '-i'], targetDir);
        steps.push('Initialized CodeGraph index (.codegraph/)');
      } catch {
        steps.push('Skipped CodeGraph init (CLI not found in PATH)');
      }
    }

    // 3. Compile Domain Blueprint + Repo DNA + Sync SDD Engine & Graphify
    compileArchitecture({ workspaceRoot, sddDir, memoryDir, stateFile });
    steps.push(`Compiled ${repoName}.blueprint.md, ${repoName}.dna.md & shared-primitives.md`);

    engine.syncAll({ rebuildGraphify: !skipExternalTools, autoInitCodegraph: false });
    steps.push('Synced SDD state & traceability');

    // 4. Update .code-workspace if --workspace was provided
    const updatedWorkspaces = workspace
      ? updateCodeWorkspace({ hubDir, workspaceName: workspace, repoName, action: 'add' })
      : [];
    if (updatedWorkspaces.length) {
      steps.push(`Updated Kiro workspace: ${updatedWorkspaces.join(', ')}`);
    }

    // 5. Verify clean working tree (global .gitignore blocks .codegraph/)
    let gitClean = true;
    try {
      const status = runBin('git', ['status', '--porcelain'], targetDir).trim();
      if (status) gitClean = false;
    } catch { /* ignore */ }

    return { repoName, targetDir, gitClean, updatedWorkspaces, steps };
  }

  function removeRepo({ repoName, workspace, purge = false, force = false, skipExternalTools = false }) {
    if (!repoName) {
      throw new Error('Usage: cli.mjs remove-repo <repo-name> [--workspace <domain>] [--delete] [--force]');
    }

    const cleanName = path.basename(repoName);
    const targetDir = path.join(workspaceRoot, cleanName);
    const steps = [];

    if (!fs.existsSync(targetDir)) {
      throw new Error(`Repo "${cleanName}" not found in ${workspaceRoot}`);
    }

    // 1. Safety guard: block removal if uncommitted changes exist unless --force
    if (fs.existsSync(path.join(targetDir, '.git')) && !force) {
      const dirty = runBin('git', ['status', '--porcelain'], targetDir).trim();
      if (dirty) {
        throw new Error(
          `ABORTED: "${cleanName}" has uncommitted changes (${dirty.split('\n').length} file(s)). Commit/stash first or pass --force.`
        );
      }
    }

    // 2. Archive Blueprint & DNA for instant re-attach later
    fs.mkdirSync(archivedDir, { recursive: true });
    for (const suffix of ['.blueprint.md', '.dna.md']) {
      const genFile = path.join(generatedDir, `${cleanName}${suffix}`);
      if (fs.existsSync(genFile)) {
        fs.renameSync(genFile, path.join(archivedDir, `${cleanName}${suffix}`));
      }
    }
    steps.push(`Archived ${cleanName}.blueprint.md & ${cleanName}.dna.md`);

    // 3. Remove from target or all .code-workspace files
    const updatedWorkspaces = updateCodeWorkspace({
      hubDir,
      workspaceName: workspace || null,
      repoName: cleanName,
      action: 'remove'
    });
    if (updatedWorkspaces.length) {
      steps.push(`Removed from Kiro workspace(s): ${updatedWorkspaces.join(', ')}`);
    }

    // 4. Detach to .detached/ or permanently delete (--delete)
    if (purge) {
      fs.rmSync(targetDir, { recursive: true, force: true });
      steps.push(`Deleted directory ${cleanName} from disk (--delete)`);
    } else {
      fs.mkdirSync(detachedDir, { recursive: true });
      const dest = path.join(detachedDir, cleanName);
      if (fs.existsSync(dest)) fs.rmSync(dest, { recursive: true, force: true });
      fs.renameSync(targetDir, dest);
      steps.push(`Detached "${cleanName}" to .detached/${cleanName} (instant warm-restore later)`);
    }

    // 5. Rebuild fingerprints & SDD state
    compileArchitecture({ workspaceRoot, sddDir, memoryDir, stateFile });
    engine.syncAll({ rebuildGraphify: !skipExternalTools, autoInitCodegraph: false });
    steps.push('Rebuilt fingerprints & marked repo DETACHED');

    return { repoName: cleanName, purged: purge, updatedWorkspaces, steps };
  }

  return { addRepo, removeRepo };
}
