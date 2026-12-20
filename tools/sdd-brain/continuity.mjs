// tools/sdd-brain/continuity.mjs
// v6 Cross-Chat Session Continuity Layer (0-Token Checkpoints & <=800t Resume Packet)
// Zero external dependencies (Node.js 20+ pure ESM)
import fs from 'node:fs';
import path from 'node:path';
import {
  HUB_DIR, WORKSPACE_ROOT, SDD_DIR, MEMORY_DIR,
  atomicWrite, createEngine
} from './sdd-engine.mjs';

export const VALID_PHASES = [
  'DISCOVER',
  'GAP_CLOSE',
  'LLD_LOCK',
  'LLD_READY',
  'IMPLEMENTING',
  'VERIFY_DIFF',
  'DONE'
];

const MAX_HANDOFF_TOKENS = 600;
const MAX_RESUME_TOKENS = 800;
const RESUME_INSTRUCTION = 'Continue directly from nextAction using ONLY mustReadPointers and deltaSinceLastChat. Do NOT re-scan the repository from scratch.';

function estTokens(str) {
  return Math.ceil(String(str || '').length / 3.8);
}

function clipText(val, maxLen) {
  const s = String(val ?? '').replace(/\s+/g, ' ').trim();
  if (s.length <= maxLen) return s;
  return s.slice(0, Math.max(0, maxLen - 1)).trimEnd() + '…';
}

function clipList(list, maxItems, maxLen) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const raw of list) {
    const item = clipText(raw, maxLen);
    if (!item || seen.has(item)) continue;
    seen.add(item);
    out.push(item);
    if (out.length >= maxItems) break;
  }
  return out;
}

function safeFileSlug(featureId) {
  return String(featureId || '')
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'default';
}

function matchFeature(featuresMap, query) {
  const list = Object.values(featuresMap || {});
  if (!query) return null;
  const q = String(query).toLowerCase();
  return list.find(f => f.id.toLowerCase() === q)
    || list.find(f => f.id.toLowerCase().includes(q))
    || null;
}

function listCheckpoints(checkpointsDir) {
  if (!fs.existsSync(checkpointsDir)) return [];
  const items = [];
  for (const name of fs.readdirSync(checkpointsDir)) {
    if (!name.endsWith('.json')) continue;
    const full = path.join(checkpointsDir, name);
    try {
      const data = JSON.parse(fs.readFileSync(full, 'utf8'));
      if (data && data.featureId) items.push({ file: full, data });
    } catch {}
  }
  return items.sort((a, b) => (b.data.savedAtMs || 0) - (a.data.savedAtMs || 0));
}

function formatHandoffMarkdown(ckpt, gateStatus) {
  const lines = [
    '# Session Handoff (v6 Zero Re-Ingest)',
    `> Updated: ${ckpt.savedAtIso} | Feature: \`${ckpt.featureId}\` | Phase: **${ckpt.phase}**`,
    '',
    `- **Next Action:** ${ckpt.nextAction || 'Call sdd_resume_context and continue.'}`,
    gateStatus
      ? `- **Gate Status:** ${gateStatus.readyForCode ? 'PASS' : 'BLOCKED'} (B:${gateStatus.gapSummary?.blockers ?? 0} H:${gateStatus.gapSummary?.highs ?? 0} W:${gateStatus.gapSummary?.warns ?? 0} | LLD findings: ${gateStatus.lldLintFindings?.length ?? 0} | Drift: ${gateStatus.driftCount ?? 0})`
      : '- **Gate Status:** Pending sync',
    '',
    '## Key Decisions',
    ...(ckpt.decisions.length ? ckpt.decisions.map(d => `- ${d}`) : ['- _(None recorded)_']),
    '',
    '## Blockers',
    ...(ckpt.blockers.length ? ckpt.blockers.map(b => `- ${b}`) : ['- None']),
    '',
    '## Pointers (Open ONLY These Files)',
    ...(ckpt.pointers.length ? ckpt.pointers.map(p => `- \`${p}\``) : ['- _(Use sdd_resume_context)_']),
    '',
    `> Resume in new chat: \`Gọi sdd_resume_context cho ${ckpt.featureId} và tiếp tục bước tiếp theo.\``
  ];
  let md = lines.join('\n') + '\n';
  if (estTokens(md) > MAX_HANDOFF_TOKENS) {
    const maxChars = Math.floor(MAX_HANDOFF_TOKENS * 3.8) - 2;
    md = md.slice(0, maxChars).trimEnd() + '\n';
  }
  return md;
}

function enforceResumeBudget(packet) {
  const size = () => estTokens(JSON.stringify(packet));
  if (size() <= MAX_RESUME_TOKENS) return packet;

  // Step 1: Trim dirty file lists & lint findings progressively
  const d = packet.deltaSinceLastChat;
  if (d) {
    while (size() > MAX_RESUME_TOKENS && d.newLocalDirtyFiles.length > 3) d.newLocalDirtyFiles.pop();
    while (size() > MAX_RESUME_TOKENS && d.sddFilesAddedOrModified.length > 4) d.sddFilesAddedOrModified.pop();
    while (size() > MAX_RESUME_TOKENS && d.reposWithNewCommits.length > 3) d.reposWithNewCommits.pop();
    if (d.currentGateStatus && Array.isArray(d.currentGateStatus.lldLintFindings)) {
      while (size() > MAX_RESUME_TOKENS && d.currentGateStatus.lldLintFindings.length > 2) {
        d.currentGateStatus.lldLintFindings.pop();
      }
    }
  }
  // Step 2: Trim decisions / blockers / pointers lengths
  while (size() > MAX_RESUME_TOKENS && packet.decisions.length > 2) packet.decisions.pop();
  while (size() > MAX_RESUME_TOKENS && packet.blockers.length > 2) packet.blockers.pop();
  while (size() > MAX_RESUME_TOKENS && packet.mustReadPointers.length > 2) packet.mustReadPointers.pop();

  if (size() > MAX_RESUME_TOKENS) {
    packet.decisions = packet.decisions.map(x => clipText(x, 80));
    packet.blockers = packet.blockers.map(x => clipText(x, 80));
    packet.nextAction = clipText(packet.nextAction, 110);
  }
  if (size() > MAX_RESUME_TOKENS && d) {
    d.newLocalDirtyFiles = d.newLocalDirtyFiles.slice(0, 2);
    d.sddFilesAddedOrModified = d.sddFilesAddedOrModified.slice(0, 2);
    if (d.currentGateStatus) d.currentGateStatus.lldLintFindings = [];
  }
  while (size() > MAX_RESUME_TOKENS && packet.decisions.length > 0) packet.decisions.pop();
  while (size() > MAX_RESUME_TOKENS && packet.blockers.length > 0) packet.blockers.pop();
  if (size() > MAX_RESUME_TOKENS) {
    packet.nextAction = clipText(packet.nextAction, 72);
    packet.instruction = 'Continue from nextAction using mustReadPointers only.';
  }
  return packet;
}

export function createContinuityManager(overrides = {}) {
  const hubDir = overrides.hubDir || HUB_DIR;
  const workspaceRoot = overrides.workspaceRoot || WORKSPACE_ROOT;
  const sddDir = overrides.sddDir || path.join(hubDir, 'sdd');
  const memoryDir = overrides.memoryDir || path.join(hubDir, '.kiro/memory');
  const checkpointsDir = overrides.checkpointsDir || path.join(memoryDir, 'checkpoints');
  const handoffFile = overrides.handoffFile || path.join(memoryDir, 'SESSION-HANDOFF.md');
  const skipAutoGraphify = Boolean(overrides.skipAutoGraphify ?? (process.env.SDD_SKIP_AUTO_GRAPHIFY === '1'));
  const engine = overrides.engine || createEngine({
    hubDir,
    workspaceRoot,
    sddDir,
    memoryDir,
    skipAutoGraphify
  });

  function ensureFreshState() {
    const probe = engine.checkStaleness();
    if (!probe.stale && probe.state?.lastSyncMs > 0) return probe.state;
    return engine.syncAll({ rebuildGraphify: false, autoInitCodegraph: false });
  }

  function featureDocsHashes(state, feature) {
    const hashes = {};
    if (!feature) return hashes;
    const docsByRel = state.docsByRel || {};
    for (const rel of feature.files || []) {
      if (docsByRel[rel]?.hash) hashes[rel] = docsByRel[rel].hash;
    }
    return hashes;
  }

  function captureRepoHeads(state) {
    const repoHeads = {};
    for (const [repo, info] of Object.entries(state.repos || {})) {
      repoHeads[repo] = {
        head: info.head || 'unknown',
        dirtyFiles: Array.isArray(info.dirtyFiles) ? info.dirtyFiles.slice(0, 60) : []
      };
    }
    return repoHeads;
  }

  function buildGateStatus(state, feature) {
    return {
      readyForCode: Boolean(feature?.readyForCode),
      gapSummary: feature?.gapSummary || { total: 0, blockers: 0, highs: 0, warns: 0 },
      lldLintFindings: (feature?.lldQuality?.findings || []).map(f => ({
        type: f.type,
        severity: f.severity,
        id: f.id
      })),
      driftCount: feature?.codeDrift?.length ?? (state.driftAlerts?.length || 0)
    };
  }

  function saveCheckpoint({
    featureId,
    phase = 'DISCOVER',
    completed = [],
    decisions = [],
    blockers = [],
    nextAction = '',
    pointers = []
  } = {}) {
    const rawFeatId = String(featureId || '').trim();
    if (!rawFeatId) throw new Error('saveCheckpoint requires a non-empty featureId');

    const normPhase = String(phase || 'DISCOVER').trim().toUpperCase();
    if (!VALID_PHASES.includes(normPhase)) {
      throw new Error(`Invalid phase "${phase}". Expected one of: ${VALID_PHASES.join(', ')}`);
    }

    const state = ensureFreshState();
    const matched = matchFeature(state.features, rawFeatId);
    const resolvedId = matched ? matched.id : rawFeatId;
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();

    const sddHashes = featureDocsHashes(state, matched);
    const repoHeads = captureRepoHeads(state);

    const checkpoint = {
      version: '6.0.0',
      featureId: resolvedId,
      phase: normPhase,
      savedAtIso: nowIso,
      savedAtMs: nowMs,
      completed: clipList(completed, 8, 120),
      decisions: clipList(decisions, 5, 140),
      blockers: clipList(blockers, 5, 140),
      nextAction: clipText(nextAction, 180),
      pointers: clipList(pointers, 6, 140),
      sddHashes,
      repoHeads
    };

    const ckptFile = path.join(checkpointsDir, `${safeFileSlug(resolvedId)}.json`);
    atomicWrite(ckptFile, JSON.stringify(checkpoint, null, 2) + '\n');

    const gateStatus = buildGateStatus(state, matched);
    const handoffMd = formatHandoffMarkdown(checkpoint, gateStatus);
    atomicWrite(handoffFile, handoffMd);

    return {
      saved: true,
      featureId: resolvedId,
      phase: normPhase,
      checkpointFile: ckptFile,
      handoffFile,
      handoffTokens: estTokens(handoffMd),
      savedAtIso: nowIso,
      sddFilesTracked: Object.keys(sddHashes).length,
      reposTracked: Object.keys(repoHeads).length
    };
  }

  function resumeContext({ featureId } = {}) {
    const t0 = Date.now();
    const state = ensureFreshState();
    const checkpoints = listCheckpoints(checkpointsDir);

    let ckpt = null;
    if (featureId) {
      const q = String(featureId).toLowerCase();
      ckpt = checkpoints.find(c => c.data.featureId.toLowerCase() === q)?.data
        || checkpoints.find(c => c.data.featureId.toLowerCase().includes(q))?.data
        || null;
    } else if (checkpoints.length > 0) {
      ckpt = checkpoints[0].data;
    }

    let matched = matchFeature(state.features, ckpt?.featureId || featureId || '');
    if (!matched && !featureId) {
      const allFeats = Object.values(state.features || {});
      matched = allFeats.sort((a, b) => {
        const aMax = Math.max(0, ...(a.files || []).map(r => state.docsByRel?.[r]?.mtimeMs || 0));
        const bMax = Math.max(0, ...(b.files || []).map(r => state.docsByRel?.[r]?.mtimeMs || 0));
        return bMax - aMax;
      })[0] || null;
    }

    const resolvedId = ckpt?.featureId || matched?.id || String(featureId || 'UNKNOWN');

    const sddFilesAddedOrModified = [];
    const currentHashes = featureDocsHashes(state, matched);
    const prevHashes = ckpt?.sddHashes || {};
    if (ckpt) {
      for (const [rel, hash] of Object.entries(currentHashes)) {
        if (prevHashes[rel] !== hash) sddFilesAddedOrModified.push(rel);
      }
    }

    const reposWithNewCommits = [];
    const newLocalDirtyFiles = [];
    const prevRepos = ckpt?.repoHeads || {};
    if (ckpt) {
      for (const [repo, info] of Object.entries(state.repos || {})) {
        const prev = prevRepos[repo];
        const currHead = info.head || 'unknown';
        if (prev && prev.head && prev.head !== currHead) {
          reposWithNewCommits.push({ repo, fromHead: prev.head, toHead: currHead });
        }
        const prevDirtySet = new Set(prev?.dirtyFiles || []);
        for (const df of info.dirtyFiles || []) {
          if (!prevDirtySet.has(df)) newLocalDirtyFiles.push(`${repo}/${df}`);
        }
      }
    }

    const currentGateStatus = buildGateStatus(state, matched);

    const ptrSet = new Set();
    const addPtr = (p) => {
      const clean = clipText(p, 120);
      if (!clean || ptrSet.has(clean) || ptrSet.size >= 4) return;
      ptrSet.add(clean);
    };
    for (const f of sddFilesAddedOrModified) addPtr(f);
    for (const p of ckpt?.pointers || []) addPtr(p);
    for (const f of (matched?.files || []).filter(r => /\/(lld|fsd|tasks).*\.md$/i.test(r))) addPtr(f);

    const defaultNextAction = matched
      ? (matched.readyForCode
        ? `Continue implementation/verification for ${resolvedId} (gate PASS).`
        : `Close ${matched.gapSummary?.blockers ?? 0} blocker(s) / ${matched.gapSummary?.highs ?? 0} high(s) in ${resolvedId}.`)
      : `Feature "${resolvedId}" not found; run sdd_partition_feature or check sdd/.`;

    const packet = {
      featureId: resolvedId,
      phase: ckpt?.phase || (matched?.readyForCode ? 'LLD_READY' : 'DISCOVER'),
      lastSavedAt: ckpt?.savedAtIso || null,
      elapsedMs: Date.now() - t0,
      deltaSinceLastChat: {
        sddFilesAddedOrModified,
        reposWithNewCommits,
        newLocalDirtyFiles,
        currentGateStatus
      },
      decisions: ckpt?.decisions ? [...ckpt.decisions] : [],
      blockers: ckpt?.blockers ? [...ckpt.blockers] : [],
      nextAction: ckpt?.nextAction || defaultNextAction,
      mustReadPointers: [...ptrSet],
      instruction: RESUME_INSTRUCTION
    };

    return enforceResumeBudget(packet);
  }

  return {
    checkpointsDir,
    handoffFile,
    saveCheckpoint,
    resumeContext
  };
}

const defaultContinuity = createContinuityManager();
export const saveCheckpoint = defaultContinuity.saveCheckpoint;
export const resumeContext = defaultContinuity.resumeContext;
