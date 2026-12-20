// tools/sdd-brain/mcp-server.mjs
// Pure Stdio JSON-RPC 2.0 MCP Server with <20ms Read-Time Freshness Barrier (7 tools)
// Zero external dependencies (Node.js 20+ pure ESM)
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import {
  SDD_DIR, EPISODES_FILE,
  checkStaleness, syncAll
} from './sdd-engine.mjs';
import { partitionFeature } from './domain-compiler.mjs';
import { createContinuityManager, VALID_PHASES } from './continuity.mjs';

export const TOOLS = [
  {
    name: 'sdd_get_context',
    description: 'Guaranteed-latest SDD business spec context (requirements/BRD+FSD, design/LLD, development/TASK, testing/TC, constitution, readiness gate status, uncommitted local impact). Always refreshes before returning if any .md, cited source file, or git HEAD changed.',
    inputSchema: {
      type: 'object',
      properties: {
        featureOrDomain: { type: 'string', description: 'Optional feature ID (e.g., SAMPLE-001), domain slug, or "constitution". Leave empty for full overview.' },
        includeRawMarkdown: { type: 'boolean', description: 'Set true to return full markdown content of matched SDD files.' }
      }
    }
  },
  {
    name: 'sdd_check_drift',
    description: 'Returns guaranteed-latest Spec-to-Code drift alerts, 10-point traceability gaps, PII alerts, detached repo notes, and memory status.',
    inputSchema: { type: 'object', properties: {} }
  },
  {
    name: 'sdd_traceability_matrix',
    description: 'Guaranteed-latest 10-point gap analysis & 4-layer traceability matrix (BRD -> FSD -> LLD -> TASK -> verified Code) with Pre-Code Readiness Gate status.',
    inputSchema: {
      type: 'object',
      properties: {
        featureId: { type: 'string', description: 'Optional feature ID filter. Leave empty for all features.' }
      }
    }
  },
  {
    name: 'sdd_partition_feature',
    description: '0-Token Vertical Slice Partitioner (<50ms). Maps raw BA FSD markdown (including Vietnamese text with no symbol tags) via bilingual ontology & code fingerprints to Top 1-4 target repos, Top 15 candidate classes/enums/routes, shared-primitives.md, and golden-references.md.',
    inputSchema: {
      type: 'object',
      required: ['featureId'],
      properties: {
        featureId: { type: 'string', description: 'Feature ID folder or prefix under sdd/requirements/.' }
      }
    }
  },
  {
    name: 'sdd_record_lesson',
    description: 'Appends ONE validated self-improving lesson to .kiro/memory/episodes.jsonl without mutating steering files (preserves Prompt Cache).',
    inputSchema: {
      type: 'object',
      required: ['domain', 'rule', 'severity'],
      properties: {
        domain: { type: 'string' },
        rule: { type: 'string' },
        evidence: { type: 'string' },
        severity: { type: 'string', enum: ['critical', 'normal'] }
      }
    }
  },
  {
    name: 'sdd_save_checkpoint',
    description: 'Saves a compact 0-token session checkpoint (.kiro/memory/checkpoints/<feature>.json + SESSION-HANDOFF.md <=600t) capturing phase, decisions, blockers, nextAction, pointers, SDD hashes, and repo HEADs.',
    inputSchema: {
      type: 'object',
      required: ['featureId', 'phase', 'nextAction'],
      properties: {
        featureId: { type: 'string' },
        phase: { type: 'string', enum: VALID_PHASES },
        completed: { type: 'array', items: { type: 'string' } },
        decisions: { type: 'array', items: { type: 'string' } },
        blockers: { type: 'array', items: { type: 'string' } },
        nextAction: { type: 'string' },
        pointers: { type: 'array', items: { type: 'string' } }
      }
    }
  },
  {
    name: 'sdd_resume_context',
    description: '0-re-ingest entrypoint for a brand-new chat. Runs <20ms freshness barrier, diffs SDD hashes & git state since the last checkpoint, and returns a compact Resume Packet (<=800 tokens).',
    inputSchema: {
      type: 'object',
      properties: {
        featureId: { type: 'string', description: 'Optional feature ID. Defaults to the most recently checkpointed feature.' }
      }
    }
  }
];

function ensureLatestState() {
  const { stale, reasons, state } = checkStaleness();
  if (!stale && state.lastSyncMs > 0) return { state, refreshed: false, reasons: [] };
  const fresh = syncAll({ rebuildGraphify: false, autoInitCodegraph: false });
  return { state: fresh, refreshed: true, reasons };
}

function handleToolCall(name, args = {}) {
  if (name === 'sdd_partition_feature') {
    ensureLatestState();
    return JSON.stringify(partitionFeature(args.featureId || ''), null, 2);
  }

  if (name === 'sdd_get_context') {
    const { state, refreshed, reasons } = ensureLatestState();
    const q = (args.featureOrDomain || '').toLowerCase();

    const matchedFeatures = Object.values(state.features).filter(f =>
      !q || f.id.toLowerCase().includes(q)
    );
    const matchedDomains = Object.entries(state.domains).filter(([k]) =>
      !q || k.toLowerCase().includes(q)
    );

    const constitutionPath = path.join(SDD_DIR, 'constitution.md');
    const payload = {
      freshness: { alwaysLatest: true, justRefreshed: refreshed, triggers: reasons, syncedAt: state.lastSyncIso },
      constitutionExists: fs.existsSync(constitutionPath),
      features: matchedFeatures,
      domains: Object.fromEntries(matchedDomains),
      driftCount: state.driftAlerts.length,
      traceabilityGapCount: (state.traceabilityGaps || []).length,
      activeDirtyRepos: Object.fromEntries(
        Object.entries(state.repos).filter(([, r]) => r.dirtyCount > 0)
      )
    };

    if (args.includeRawMarkdown) {
      payload.rawMarkdown = {};
      if ((!q || q.includes('constitution')) && fs.existsSync(constitutionPath)) {
        payload.rawMarkdown['constitution.md'] = fs.readFileSync(constitutionPath, 'utf8');
      }
      if (q) {
        for (const f of matchedFeatures) {
          for (const rel of f.files) {
            const fromState = state.docsByRel?.[rel];
            const abs = fromState?.absPath
              || (fs.existsSync(path.join(SDD_DIR, rel)) ? path.join(SDD_DIR, rel) : null);
            if (abs && fs.existsSync(abs)) payload.rawMarkdown[rel] = fs.readFileSync(abs, 'utf8');
          }
        }
        for (const [, d] of matchedDomains) {
          payload.rawMarkdown[d.rel] = fs.readFileSync(path.join(SDD_DIR, d.rel), 'utf8');
        }
      }
    }

    return JSON.stringify(payload, null, 2);
  }

  if (name === 'sdd_traceability_matrix') {
    const { state, refreshed } = ensureLatestState();
    const q = (args.featureId || '').toLowerCase();
    const matched = Object.values(state.features).filter(f => !q || f.id.toLowerCase().includes(q));
    return JSON.stringify({
      justRefreshed: refreshed,
      syncedAt: state.lastSyncIso,
      features: matched.map(f => ({
        id: f.id,
        readyForCode: f.readyForCode,
        gapSummary: f.gapSummary,
        phasesPresent: f.phasesPresent,
        counts: f.counts,
        coverage: f.coverage,
        lldQuality: f.lldQuality,
        gaps: f.gaps,
        codeDrift: f.codeDrift,
        matrixRows: f.matrixRows
      }))
    }, null, 2);
  }

  if (name === 'sdd_check_drift') {
    const { state, refreshed } = ensureLatestState();
    return JSON.stringify({
      justRefreshed: refreshed,
      syncedAt: state.lastSyncIso,
      driftAlerts: state.driftAlerts,
      detachedNotes: state.detachedNotes || [],
      traceabilityGaps: state.traceabilityGaps || [],
      piiAlerts: state.piiAlerts,
      memory: state.memory
    }, null, 2);
  }

  if (name === 'sdd_record_lesson') {
    const entry = {
      ts: new Date().toISOString(),
      domain: args.domain,
      rule: args.rule,
      evidence: args.evidence || 'manual',
      severity: args.severity,
      hits: 1
    };
    fs.mkdirSync(path.dirname(EPISODES_FILE), { recursive: true });
    fs.appendFileSync(EPISODES_FILE, JSON.stringify(entry) + '\n');
    return `Recorded lesson into episodes.jsonl (Prompt Cache untouched): ${JSON.stringify(entry)}`;
  }

  if (name === 'sdd_save_checkpoint') {
    const continuity = createContinuityManager();
    return JSON.stringify(continuity.saveCheckpoint(args || {}));
  }

  if (name === 'sdd_resume_context') {
    const continuity = createContinuityManager();
    return JSON.stringify(continuity.resumeContext(args || {}));
  }

  throw new Error(`Unknown tool: ${name}`);
}

export function startMcpServer() {
  const rl = readline.createInterface({ input: process.stdin, terminal: false });
  const send = (obj) => process.stdout.write(JSON.stringify(obj) + '\n');

  rl.on('line', (line) => {
    if (!line.trim()) return;
    let req;
    try { req = JSON.parse(line); } catch { return; }
    const { id, method, params } = req;

    try {
      if (method === 'initialize') {
        return send({
          jsonrpc: '2.0', id,
          result: {
            protocolVersion: params?.protocolVersion || '2024-11-05',
            capabilities: { tools: {} },
            serverInfo: { name: 'sdd-brain', version: '6.0.0' }
          }
        });
      }
      if (method === 'notifications/initialized') return;
      if (method === 'ping') return send({ jsonrpc: '2.0', id, result: {} });
      if (method === 'tools/list') return send({ jsonrpc: '2.0', id, result: { tools: TOOLS } });
      if (method === 'tools/call') {
        const text = handleToolCall(params.name, params.arguments);
        return send({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text }] } });
      }
      if (id !== undefined) {
        send({ jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } });
      }
    } catch (err) {
      if (id !== undefined) {
        send({ jsonrpc: '2.0', id, error: { code: -32000, message: err.message } });
      }
    }
  });
}
