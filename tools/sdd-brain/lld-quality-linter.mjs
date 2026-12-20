// tools/sdd-brain/lld-quality-linter.mjs
// Zero-dependency 0-Token Anti-Slop, Anti-Duplication & Token-Budget Linter for LLD files
// Node.js 20+ pure ESM
import fs from 'node:fs';

export const DEFAULT_LLD_QUALITY_OPTIONS = {
  maxTokens: 2000,
  maxCodeBlockLines: 15,
  minSentenceLen: 55,
  minFsdCopyLen: 65,
  minFsdCopyHits: 2
};

const SLOP_PHRASES = [
  /\b(seamlessly|robust and scalable|comprehensive solution|cutting-edge|best-in-class|holistic|leverage the power of|it is important to note that|in conclusion)\b/gi,
  /(một cách mượt mà|đảm bảo hiệu năng cao và dễ bảo trì|giải pháp toàn diện|tối ưu hóa trải nghiệm người dùng|tóm lại là|nhằm đảm bảo tính linh hoạt)/gi
];

const EXEMPT_CODE_LANGS = new Set(['mermaid', 'sql', 'diff']);

function stripFencedCodeBlocks(raw) {
  return String(raw || '').replace(/```[\s\S]*?```/g, '');
}

function cleanLine(line) {
  return line.replace(/^[#\-*|\s]+/, '').trim();
}

function normalizeForDupCheck(str) {
  return str
    .toLowerCase()
    .replace(/[^a-z0-9\u00C0-\u024F\u1E00-\u1EFF]+/g, ' ')
    .trim();
}

export function lintLldContent(rawInput, options = {}) {
  const raw = String(rawInput || '');
  const fsdTexts = Array.isArray(options.fsdTexts) ? options.fsdTexts : [];
  const maxTokens = options.maxTokens ?? DEFAULT_LLD_QUALITY_OPTIONS.maxTokens;
  const maxCodeBlockLines = options.maxCodeBlockLines ?? DEFAULT_LLD_QUALITY_OPTIONS.maxCodeBlockLines;
  const minSentenceLen = options.minSentenceLen ?? DEFAULT_LLD_QUALITY_OPTIONS.minSentenceLen;
  const minFsdCopyLen = options.minFsdCopyLen ?? DEFAULT_LLD_QUALITY_OPTIONS.minFsdCopyLen;
  const minFsdCopyHits = options.minFsdCopyHits ?? DEFAULT_LLD_QUALITY_OPTIONS.minFsdCopyHits;
  const allowMissingNonGoals = Boolean(options.allowMissingNonGoals);

  const findings = [];
  const tokens = Math.ceil(raw.length / 3.8);
  const prose = stripFencedCodeBlocks(raw);

  // 1. Token Budget Cap (prevents context bloat during codegen)
  if (tokens > maxTokens) {
    findings.push({
      type: 'LLD_TOKEN_BLOAT',
      severity: 'HIGH',
      detail: `LLD is ~${tokens} tokens (max ${maxTokens}). Compress prose or split into lld-index.md + repo slices.`
    });
  }

  // 2. AI Slop Phrase Detector (EN + VI filler phrases outside code blocks)
  const slopHits = [];
  for (const rx of SLOP_PHRASES) {
    for (const m of prose.matchAll(rx)) slopHits.push(m[0]);
  }
  if (slopHits.length > 0) {
    findings.push({
      type: 'LLD_AI_SLOP',
      severity: 'WARN',
      detail: `Detected ${slopHits.length} filler/slop phrase(s): ${[...new Set(slopHits)].slice(0, 5).join(', ')}`
    });
  }

  // 3. Pseudo-Code Bloat Detector (forbids long speculative code blocks, except mermaid/sql/diff)
  for (const m of raw.matchAll(/```(\w*)\r?\n([\s\S]*?)```/g)) {
    const lang = (m[1] || '').toLowerCase();
    if (EXEMPT_CODE_LANGS.has(lang)) continue;
    const trimmed = m[2].trim();
    if (!trimmed) continue;
    const lineCount = trimmed.split(/\r?\n/).length;
    if (lineCount > maxCodeBlockLines) {
      findings.push({
        type: 'LLD_PSEUDOCODE_BLOAT',
        severity: 'HIGH',
        detail: `Found ${lineCount}-line "${lang || 'text'}" code block (max ${maxCodeBlockLines}). Replace with [SYMBOL:], [OPERATION:], or 1-line method signature.`
      });
    }
  }

  // 4. Internal Duplication Detector (Single Fact, Single Home)
  const sentences = prose
    .split(/[\r\n]+/)
    .map(cleanLine)
    .filter(l => l.length >= minSentenceLen && !/^\|?:?---/.test(l));

  const seen = new Map();
  const dupes = [];
  for (const s of sentences) {
    const norm = normalizeForDupCheck(s);
    if (!norm) continue;
    if (seen.has(norm)) dupes.push(s.slice(0, 80));
    else seen.set(norm, true);
  }
  if (dupes.length > 0) {
    findings.push({
      type: 'LLD_INTERNAL_DUPLICATION',
      severity: 'HIGH',
      detail: `Repeated line(s) across sections (violates Single Fact, Single Home): "${dupes[0]}..."`
    });
  }

  // 5. FSD Copy-Paste Detector (prevents copying verbatim paragraphs from FSD)
  if (fsdTexts.length > 0) {
    const fsdNormLines = new Set();
    for (const fsdRaw of fsdTexts) {
      for (const line of String(fsdRaw || '').split(/[\r\n]+/)) {
        const cleaned = cleanLine(line);
        if (cleaned.length >= minFsdCopyLen && !/^\|?:?---/.test(cleaned)) {
          fsdNormLines.add(cleaned.toLowerCase());
        }
      }
    }
    const copied = sentences.filter(s => fsdNormLines.has(s.toLowerCase()));
    if (copied.length >= minFsdCopyHits) {
      findings.push({
        type: 'LLD_COPIED_FSD',
        severity: 'WARN',
        detail: `Copied ${copied.length} verbatim sentence(s) from FSD instead of referencing by (ref: FR-xx).`
      });
    }
  }

  // 6. Negative-Space Check (requires Out of Scope / Non-Goals to prevent scope creep)
  if (!allowMissingNonGoals && !/out of scope|non-goals|không bao gồm/i.test(raw)) {
    findings.push({
      type: 'LLD_MISSING_NON_GOALS',
      severity: 'WARN',
      detail: 'Missing "Out of Scope / Non-Goals" section (increases risk of AI scope creep during codegen).'
    });
  }

  return {
    tokens,
    passed: findings.every(f => f.severity !== 'HIGH'),
    findings
  };
}

export function lintLldQuality(lldPath, options = {}) {
  const {
    fsdPath = null,
    fsdPaths = null,
    maxTokens = DEFAULT_LLD_QUALITY_OPTIONS.maxTokens,
    maxCodeBlockLines = DEFAULT_LLD_QUALITY_OPTIONS.maxCodeBlockLines,
    allowMissingNonGoals = false
  } = options;

  const raw = fs.readFileSync(lldPath, 'utf8');
  const candidateFsdPaths = [];
  if (fsdPath) candidateFsdPaths.push(fsdPath);
  if (Array.isArray(fsdPaths)) candidateFsdPaths.push(...fsdPaths);

  const fsdTexts = candidateFsdPaths
    .filter(p => p && fs.existsSync(p))
    .map(p => fs.readFileSync(p, 'utf8'));

  return lintLldContent(raw, {
    fsdTexts,
    maxTokens,
    maxCodeBlockLines,
    allowMissingNonGoals
  });
}
