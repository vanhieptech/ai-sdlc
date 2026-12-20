#!/usr/bin/env node
// tools/sdd-brain/cli.mjs
// Unified CLI: daemon | mcp | sync | gate | verify-diff | test | status
import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';
import { startDaemon } from './daemon.mjs';
import { startMcpServer } from './mcp-server.mjs';
import {
  HUB_DIR, WORKSPACE_ROOT, SDD_DIR, STEERING_DIR,
  createEngine, discoverRepos, checkStaleness, syncAll, parseFrontmatter, verifyDiff, sh
} from './sdd-engine.mjs';
import { compileArchitecture, partitionFeature } from './domain-compiler.mjs';
import { createRepoManager } from './repo-manager.mjs';
import { resolveAstGrepBin, runAstGrep } from './ast-grep-scan.mjs';
import { initSchema, formatInitSchemaReport } from './schema-initializer.mjs';
import { discoverSddDocuments, loadSchemaConfig } from './schema-adapter.mjs';
import { lintLldQuality } from './lld-quality-linter.mjs';
import { createContinuityManager, saveCheckpoint, resumeContext } from './continuity.mjs';
import { syncHub } from './sync-hub.mjs';

const __filename = fileURLToPath(import.meta.url);
const cmd = process.argv[2] || 'status';

function parseFlags(argv) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token.startsWith('--')) {
      const key = token.slice(2);
      const next = argv[i + 1];
      const val = (!next || next.startsWith('--')) ? true : (i++, next);
      if (flags[key] === undefined) flags[key] = val;
      else if (Array.isArray(flags[key])) flags[key].push(val);
      else flags[key] = [flags[key], val];
    } else {
      positional.push(token);
    }
  }
  return { positional, flags };
}

function asFlagList(val) {
  if (!val || val === true) return [];
  const arr = Array.isArray(val) ? val : [val];
  return arr.flatMap(v => String(v).split(';').map(s => s.trim()).filter(Boolean));
}

// ===========================================================================
// SUITES 1-4: ISOLATED os.tmpdir() UNIT TESTS
// ===========================================================================
function runIsolatedUnitTests() {
  const results = [];
  const check = (name, fn) => {
    try {
      fn();
      results.push({ status: 'PASS', name });
    } catch (err) {
      results.push({ status: 'FAIL', name, error: err.message });
    }
  };

  // Suite 1: 10-Point Gap Engine + PII + CLEAN-100
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-brain-gap-'));
  try {
    const tmpHub = path.join(tmpRoot, 'ai-sdlc');
    const tmpSdd = path.join(tmpHub, 'sdd');
    const tmpMem = path.join(tmpHub, '.kiro/memory');
    const tmpRepo = path.join(tmpRoot, 'fx-payment-service');
    const tmpGraphDir = path.join(tmpRoot, 'graphify-out');

    fs.mkdirSync(path.join(tmpRepo, '.git'), { recursive: true });
    fs.mkdirSync(path.join(tmpRepo, 'src/main/java'), { recursive: true });
    fs.mkdirSync(tmpGraphDir, { recursive: true });
    fs.writeFileSync(
      path.join(tmpRepo, 'src/main/java/FxQuoteValidator.java'),
      'public class FxQuoteValidator {\n  // line 2\n  public void validate() {}\n}\n'
    );
    fs.writeFileSync(
      path.join(tmpGraphDir, 'graph.json'),
      JSON.stringify({ nodes: [{ id: 'FxQuoteValidator', label: 'FxQuoteValidator' }] })
    );

    const writeDoc = (rel, content) => {
      const full = path.join(tmpSdd, rel);
      fs.mkdirSync(path.dirname(full), { recursive: true });
      fs.writeFileSync(full, content);
    };

    writeDoc('requirements/SYNTH-999/brd.md', `
# BRD: FX Quote Lock
- **BR-01**: Corporate client locks FX quote up to 60s; reject after 16:30.
- **BR-02**: Every FX payment requires Maker-Checker limit authorization.
`);
    writeDoc('requirements/SYNTH-999/fsd.md', `
# FSD: FX Quote Lock
- **FR-01** (ref: BR-01): Lock quote up to 120s, cut-off at 17:00. [AMBIGUOUS] Error code TBD.
- **FR-02** (ref: BR-01): Display quote history for SME (retention policy TBA).
`);
    writeDoc('design/SYNTH-999/lld.md', `
# LLD: FX Quote Lock
- **LLD-01** (ref: FR-01, BR-99): Endpoint \`POST /api/v1/fx/lock\` [SYMBOL: FxQuoteValidator] [SYMBOL: DeletedGhostService] [VERIFIED: MissingFile.java:10] [VERIFIED: FxQuoteValidator.java:999]
- **LLD-02** (ref: FR-01): Background batch handler without anchor or dev task.
- **LLD-03**: Extra Redis cache not in FSD [NEW_SYMBOL: FxRedisCache].
`);
    writeDoc('development/SYNTH-999/tasks.md', `
- [x] **TASK-01** (ref: LLD-01): Update validator [VERIFIED: FxQuoteValidator.java:2]
- [ ] **TASK-02**: Unrequested refactor without LLD link.
`);

    // Deliberate PII fixture in episodes.jsonl (synthetic fake key)
    fs.mkdirSync(tmpMem, { recursive: true });
    fs.writeFileSync(
      path.join(tmpMem, 'episodes.jsonl'),
      JSON.stringify({ ts: new Date().toISOString(), domain: 'sec', rule: 'api_key=FakeTestSecret999999', severity: 'critical' }) + '\n'
    );

    writeDoc('requirements/CLEAN-100/brd.md', `
# BRD: Clean FX Quote
- **BR-01**: Lock FX quote for 60s under Maker-Checker control.
`);
    writeDoc('requirements/CLEAN-100/fsd.md', `
# FSD: Clean FX Quote
- **FR-01** (ref: BR-01): Validate TTL 60s and block expired approvals.
`);
    writeDoc('design/CLEAN-100/lld.md', `
# LLD: Clean FX Quote
- **Out of Scope:** Do NOT alter unrelated payment flows.
- **LLD-01** (ref: FR-01): Use \`BigDecimal\` with \`RoundingMode.HALF_UP\`, enforce \`organizationId\` (CIF isolation), enforce Maker-Checker SoD, evaluate TTL in \`Asia/Ho_Chi_Minh\` via \`X-Server-Time\`, send \`X-Idempotency-Key\` (timeout -> \`SUSPECT\`). [SYMBOL: FxQuoteValidator] [VERIFIED: FxQuoteValidator.java:2]
`);
    writeDoc('development/CLEAN-100/tasks.md', `
- [x] **TASK-01** (ref: LLD-01): Implement FX quote lock [VERIFIED: FxQuoteValidator.java:2]
`);

    const engine = createEngine({
      hubDir: tmpHub, workspaceRoot: tmpRoot, sddDir: tmpSdd, memoryDir: tmpMem,
      graphifyJson: path.join(tmpGraphDir, 'graph.json'), skipAutoGraphify: true
    });
    const state = engine.syncAll({ rebuildGraphify: false, autoInitCodegraph: false });
    const synth = state.features['SYNTH-999'];
    const clean = state.features['CLEAN-100'];
    const hasGap = (type, idPart = '') =>
      synth.gaps.some(g => g.type === type && (!idPart || g.id.includes(idPart) || g.detail.includes(idPart)));

    check('S1.01: UNCOVERED_BR (BR-02)', () => assert.ok(hasGap('UNCOVERED_BR', 'BR-02')));
    check('S1.02: UNCOVERED_FR (FR-02)', () => assert.ok(hasGap('UNCOVERED_FR', 'FR-02')));
    check('S1.03: UNMAPPED_LLD (LLD-02)', () => assert.ok(hasGap('UNMAPPED_LLD', 'LLD-02')));
    check('S1.04: GHOST_REF (BR-99)', () => assert.ok(hasGap('GHOST_REF', 'BR-99')));
    check('S1.05: CODE_DRIFT (missing file, line drift, missing symbol)', () => {
      assert.ok(hasGap('CODE_DRIFT', 'MissingFile.java'));
      assert.ok(hasGap('CODE_DRIFT', 'FxQuoteValidator.java:999'));
      assert.ok(hasGap('CODE_DRIFT', 'DeletedGhostService'));
    });
    check('S1.06: SCOPE_CREEP (orphan LLD-03 & TASK-02)', () => {
      assert.ok(hasGap('SCOPE_CREEP', 'LLD-03'));
      assert.ok(hasGap('SCOPE_CREEP', 'TASK-02'));
    });
    check('S1.07: AMBIGUOUS_SPEC ([AMBIGUOUS]/TBD/TBA)', () => assert.ok(hasGap('AMBIGUOUS_SPEC')));
    check('S1.08: NUMERIC_CONFLICT (60s/16:30 vs 120s/17:00)', () => assert.ok(hasGap('NUMERIC_CONFLICT', 'BR-01<->FR-01')));
    check('S1.09: MISSING_BANKING_INVARIANT (BigDecimal)', () => assert.ok(hasGap('MISSING_BANKING_INVARIANT', 'BigDecimal')));
    check('S1.10: UNANCHORED_LLD (LLD-02)', () => assert.ok(hasGap('UNANCHORED_LLD', 'LLD-02')));
    check('S1.11: PII scanner flags secret in episodes.jsonl', () => assert.ok(state.piiAlerts.some(p => p.doc.includes('episodes.jsonl'))));
    check('S1.12: SYNTH-999 blocked & CLEAN-100 passes with 0 gaps', () => {
      assert.equal(synth.readyForCode, false);
      assert.equal(clean.gaps.length, 0, `Unexpected gaps: ${JSON.stringify(clean.gaps)}`);
      assert.equal(clean.readyForCode, true);
      assert.equal(clean.coverage.endToEndBrPct, 100);
    });
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }

  // Suite 2: Domain Compiler + Vietnamese BA FSD Partitioner
  check('S2.01: domain-compiler generates blueprint, DNA, shared-primitives & slices VN FSD', () => {
    const dcRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-brain-dc-'));
    try {
      const dcHub = path.join(dcRoot, 'ai-sdlc');
      const dcSdd = path.join(dcHub, 'sdd');
      const dcMem = path.join(dcHub, '.kiro/memory');
      const javaRepo = path.join(dcRoot, 'fx-payment-service');
      const ngRepo = path.join(dcRoot, 'mfe-fx-transfer');
      const commonRepo = path.join(dcRoot, 'common-banking-lib');

      fs.mkdirSync(path.join(javaRepo, '.git'), { recursive: true });
      fs.mkdirSync(path.join(javaRepo, 'src/main/java/com/acme/fx/dto'), { recursive: true });
      fs.writeFileSync(path.join(javaRepo, 'pom.xml'), '<project><properties><java.version>21</java.version><spring-boot.version>3.3.5</spring-boot.version></properties></project>');
      fs.writeFileSync(path.join(javaRepo, 'src/main/java/com/acme/fx/dto/FxQuoteDto.java'), 'public record FxQuoteDto(String id) {}');
      fs.writeFileSync(path.join(javaRepo, 'src/main/java/com/acme/fx/FxQuoteController.java'), '@RestController\n@RequestMapping("/api/v1/fx")\npublic class FxQuoteController {}');

      fs.mkdirSync(path.join(commonRepo, '.git'), { recursive: true });
      fs.mkdirSync(path.join(commonRepo, 'src/main/java/com/acme/common'), { recursive: true });
      fs.writeFileSync(path.join(commonRepo, 'src/main/java/com/acme/common/MakerChecker.java'), 'public @interface MakerChecker {}');

      fs.mkdirSync(path.join(ngRepo, '.git'), { recursive: true });
      fs.mkdirSync(path.join(ngRepo, 'src/app'), { recursive: true });
      fs.writeFileSync(path.join(ngRepo, 'package.json'), JSON.stringify({ dependencies: { '@angular/core': '^19.0.0' }, devDependencies: { typescript: '~5.6.0' } }));
      fs.writeFileSync(path.join(ngRepo, 'src/app/fx.component.ts'), "import { inject, signal } from '@angular/core';\n@Component({ standalone: true, selector: 'corp-fx' })\nexport class FxQuoteComponent { count = signal(0); }");

      fs.mkdirSync(path.join(dcSdd, 'requirements/FX-200'), { recursive: true });
      fs.writeFileSync(path.join(dcSdd, 'ontology.json'), JSON.stringify({
        concepts: [{ domain: 'fx-payments', baTerms: ['khóa tỷ giá', 'ngoại tệ'], codeAnchors: ['fx-payment-service', 'mfe-fx-transfer', 'FxQuote'] }]
      }));
      fs.writeFileSync(path.join(dcSdd, 'requirements/FX-200/fsd-raw.md'), '# Yêu cầu\nKhách hàng doanh nghiệp khóa tỷ giá ngoại tệ trong 60s.\n');

      const opts = { workspaceRoot: dcRoot, sddDir: dcSdd, memoryDir: dcMem, stateFile: path.join(dcMem, 'sdd-state.json') };
      compileArchitecture(opts);
      const bp = fs.readFileSync(path.join(dcSdd, 'domains/_generated/fx-payment-service.blueprint.md'), 'utf8');
      const javaDna = fs.readFileSync(path.join(dcSdd, 'domains/_generated/fx-payment-service.dna.md'), 'utf8');
      const ngDna = fs.readFileSync(path.join(dcSdd, 'domains/_generated/mfe-fx-transfer.dna.md'), 'utf8');
      const prims = fs.readFileSync(path.join(dcSdd, 'domains/_generated/shared-primitives.md'), 'utf8');
      assert.ok(bp.includes('FxQuoteController'));
      assert.ok(javaDna.includes('Java `21`') && javaDna.includes('Java `record`'));
      assert.ok(ngDna.includes('Angular `^19.0.0`') && ngDna.includes('Standalone'));
      assert.ok(prims.includes('@MakerChecker'));

      const slice = partitionFeature('FX-200', opts);
      assert.ok(slice.matchedBusinessDomains.some(d => d.domain === 'fx-payments'));
      assert.ok(slice.partitionedRepos.some(r => r.repo === 'fx-payment-service'));
      assert.ok(slice.partitionedRepos.some(r => r.repo === 'mfe-fx-transfer'));
      assert.ok(slice.durationMs < 500);
    } finally {
      fs.rmSync(dcRoot, { recursive: true, force: true });
    }
  });

  // Suite 3: Repo Lifecycle ACTIVE -> DETACHED -> RE-ATTACHED (warm restore)
  check('S3.01: Repo lifecycle ACTIVE -> DETACHED (no false CODE_DRIFT) -> RE-ATTACHED warm restore', () => {
    const lcRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-brain-lc-'));
    const lcPark = fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-brain-park-'));
    const lcParkedRepo = path.join(lcPark, 'payroll-service');
    try {
      const lcHub = path.join(lcRoot, 'ai-sdlc');
      const lcSdd = path.join(lcHub, 'sdd');
      const lcMem = path.join(lcHub, '.kiro/memory');
      const lcRepo = path.join(lcRoot, 'payroll-service');
      fs.mkdirSync(path.join(lcRepo, 'src/main/java'), { recursive: true });
      fs.mkdirSync(path.join(lcRepo, '.codegraph'), { recursive: true });
      fs.writeFileSync(path.join(lcRepo, 'src/main/java/PayrollService.java'), 'public class PayrollService {}\n');
      sh('git init -b main', lcRepo);
      sh('git config user.name "Test"', lcRepo);
      sh('git config user.email "test@local"', lcRepo);
      sh('git add -A', lcRepo);
      sh('git commit -m "init"', lcRepo);

      const writeLc = (rel, body) => {
        const full = path.join(lcSdd, rel);
        fs.mkdirSync(path.dirname(full), { recursive: true });
        fs.writeFileSync(full, body);
      };
      writeLc('requirements/PAY-1/brd.md', '- **BR-01**: Batch payroll disbursement.\n');
      writeLc('requirements/PAY-1/fsd.md', '- **FR-01** (ref: BR-01): Validate payroll batch.\n');
      writeLc('design/PAY-1/lld.md', '- **LLD-01** (ref: FR-01): BigDecimal organizationId Maker-Checker idempotencyKey Asia/Ho_Chi_Minh [SYMBOL: PayrollService] [VERIFIED: PayrollService.java:1]\n');

      const opts = { hubDir: lcHub, workspaceRoot: lcRoot, sddDir: lcSdd, memoryDir: lcMem, stateFile: path.join(lcMem, 'sdd-state.json'), skipAutoGraphify: true };
      const lcEngine = createEngine(opts);
      compileArchitecture(opts);
      const sActive = lcEngine.syncAll({ rebuildGraphify: false });
      assert.equal(sActive.repoRegistry['payroll-service'].status, 'ACTIVE');
      assert.equal(sActive.driftAlerts.length, 0);

      fs.renameSync(lcRepo, lcParkedRepo);
      compileArchitecture(opts);
      const sDetached = lcEngine.syncAll({ rebuildGraphify: false });
      assert.equal(sDetached.repoRegistry['payroll-service'].status, 'DETACHED');
      assert.equal(sDetached.driftAlerts.length, 0);
      assert.ok(sDetached.detachedNotes.some(n => n.type === 'REPO_DETACHED' && n.id === 'PayrollService.java'));
      assert.equal(sDetached.features['PAY-1'].readyForCode, true);
      assert.ok(fs.existsSync(path.join(lcSdd, 'domains/_archived/payroll-service.blueprint.md')));

      fs.renameSync(lcParkedRepo, lcRepo);
      const recompiled = compileArchitecture(opts);
      assert.ok(recompiled.warmRestored.includes('payroll-service'));
      assert.ok(fs.existsSync(path.join(lcSdd, 'domains/_generated/payroll-service.blueprint.md')));
      assert.ok(fs.existsSync(path.join(lcSdd, 'domains/_generated/payroll-service.dna.md')));
    } finally {
      fs.rmSync(lcRoot, { recursive: true, force: true });
      fs.rmSync(lcPark, { recursive: true, force: true });
    }
  });

  // Suite 4: verifyDiff catches banking violations, REUSE_ONLY breach, missing tests
  check('S4.01: verifyDiff catches REUSE_ONLY, double money, PII log, localStorage JWT & missing tests', () => {
    const vdRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-brain-vd-'));
    try {
      const vdHub = path.join(vdRoot, 'ai-sdlc');
      const vdSdd = path.join(vdHub, 'sdd');
      const vdMem = path.join(vdHub, '.kiro/memory');
      const vdRepo = path.join(vdRoot, 'fx-svc');
      fs.mkdirSync(path.join(vdRepo, 'src/main/java'), { recursive: true });
      fs.mkdirSync(path.join(vdRepo, 'src/app'), { recursive: true });
      fs.writeFileSync(path.join(vdRepo, 'src/main/java/SharedGuard.java'), 'public class SharedGuard {}\n');
      fs.writeFileSync(path.join(vdRepo, 'src/main/java/FxService.java'), 'public class FxService {}\n');
      fs.writeFileSync(path.join(vdRepo, 'src/app/fx.service.ts'), 'export class FxService {}\n');
      sh('git init -b main', vdRepo);
      sh('git config user.name "Test"', vdRepo);
      sh('git config user.email "test@local"', vdRepo);
      sh('git add -A', vdRepo);
      sh('git commit -m "baseline"', vdRepo);

      fs.mkdirSync(path.join(vdSdd, 'design/FX-99'), { recursive: true });
      fs.writeFileSync(path.join(vdSdd, 'design/FX-99/lld.md'), '# LLD\n| **`REUSE_ONLY`** | Do not touch | `SharedGuard` |\n');

      fs.writeFileSync(path.join(vdRepo, 'src/main/java/SharedGuard.java'), 'public class SharedGuard { // edited\n}\n');
      fs.writeFileSync(path.join(vdRepo, 'src/main/java/FxService.java'), 'public class FxService {\n  double amount = 1.0;\n  void f(String accountNumber) { log.info("acct " + accountNumber); }\n}\n');
      fs.writeFileSync(path.join(vdRepo, 'src/app/fx.service.ts'), "export class FxService { t = localStorage.getItem('jwt_token'); }\n");

      const res = verifyDiff('FX-99', { hubDir: vdHub, workspaceRoot: vdRoot, sddDir: vdSdd, memoryDir: vdMem });
      assert.equal(res.passed, false);
      assert.ok(res.fails.some(f => f.layer === 'WRITE_SCOPE' && f.file.includes('SharedGuard.java')));
      assert.ok(res.fails.some(f => f.layer === 'BANKING_INVARIANT' && f.detail.includes('floating-point')));
      assert.ok(res.fails.some(f => f.layer === 'BANKING_INVARIANT' && f.detail.includes('PII')));
      assert.ok(res.fails.some(f => f.layer === 'BANKING_INVARIANT' && f.detail.includes('localStorage')));
      assert.ok(res.fails.some(f => f.layer === 'MISSING_TESTS'));
    } finally {
      fs.rmSync(vdRoot, { recursive: true, force: true });
    }
  });

  // Suite 4b: isolated verify-diff + ast-grep E2E sandbox
  check('S4.02: verifyDiff + ast-grep catches dirty banking edits then passes clean rewrite', () => {
    const astRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-brain-ast-'));
    try {
      const astHub = path.join(astRoot, 'ai-sdlc');
      const astSdd = path.join(astHub, 'sdd');
      const astMem = path.join(astHub, '.kiro/memory');
      const javaRepo = path.join(astRoot, 'fx-payment-service');
      const ngRepo = path.join(astRoot, 'mfe-fx-transfer');
      fs.mkdirSync(path.join(astHub, 'rules/ast-grep'), { recursive: true });
      fs.mkdirSync(path.join(javaRepo, 'src/main/java'), { recursive: true });
      fs.mkdirSync(path.join(javaRepo, 'src/test/java'), { recursive: true });
      fs.mkdirSync(path.join(ngRepo, 'src/app'), { recursive: true });
      fs.cpSync(path.join(HUB_DIR, 'sgconfig.yml'), path.join(astHub, 'sgconfig.yml'));
      fs.cpSync(path.join(HUB_DIR, 'rules/ast-grep'), path.join(astHub, 'rules/ast-grep'), { recursive: true });

      fs.writeFileSync(path.join(javaRepo, 'src/main/java/FxPaymentService.java'), 'public class FxPaymentService {\n  public void approvePayment(String id) {}\n}\n');
      fs.writeFileSync(path.join(javaRepo, 'src/test/java/FxPaymentServiceTest.java'), 'public class FxPaymentServiceTest {}\n');
      fs.writeFileSync(path.join(ngRepo, 'src/app/fx.service.ts'), 'export class FxService {}\n');
      for (const repo of [javaRepo, ngRepo]) {
        sh('git init -b main', repo);
        sh('git config user.name "Test"', repo);
        sh('git config user.email "test@local"', repo);
        sh('git add -A', repo);
        sh('git commit -m "baseline"', repo);
      }

      fs.writeFileSync(path.join(javaRepo, 'src/main/java/FxPaymentService.java'), [
        'public class FxPaymentService {',
        '  public void approvePayment(String id) {',
        '    double fxAmount = 100.5;',
        '    log.info("Acc: {}", accountNumber);',
        '  }',
        '}',
        ''
      ].join('\n'));
      fs.writeFileSync(path.join(javaRepo, 'src/test/java/FxPaymentServiceTest.java'), 'public class FxPaymentServiceTest { void t() {} }\n');
      fs.writeFileSync(path.join(ngRepo, 'src/app/fx.service.ts'), "export class FxService { t = localStorage.getItem('jwt_token'); }\n");

      const dirty = verifyDiff('', {
        hubDir: astHub, workspaceRoot: astRoot, sddDir: astSdd, memoryDir: astMem, allowNoTests: true
      });
      const dirtyIds = dirty.fails.filter(f => f.layer === 'AST_GREP').map(f => f.ruleId);
      assert.equal(dirty.passed, false);
      assert.ok(dirtyIds.includes('java-no-float-money'), `missing java-no-float-money in ${dirtyIds.join(',')}`);
      assert.ok(dirtyIds.includes('java-no-pii-logging'), `missing java-no-pii-logging in ${dirtyIds.join(',')}`);
      assert.ok(dirtyIds.includes('angular-mfe-no-localstorage-auth'), `missing angular-mfe-no-localstorage-auth in ${dirtyIds.join(',')}`);
      assert.ok(
        dirty.fails.concat(dirty.warns).some(f => f.ruleId === 'java-banking-service-require-transactional'),
        'missing java-banking-service-require-transactional'
      );

      fs.writeFileSync(path.join(javaRepo, 'src/main/java/FxPaymentService.java'), [
        'import java.math.BigDecimal;',
        'public class FxPaymentService {',
        '  @Transactional',
        '  public void approvePayment(String id) {',
        '    BigDecimal fxAmount = new BigDecimal("100.50");',
        '    log.info("Acc: {}", MaskingUtils.mask(accountNumber));',
        '  }',
        '}',
        ''
      ].join('\n'));
      fs.writeFileSync(path.join(ngRepo, 'src/app/fx.service.ts'), [
        "import { CorpContextService } from '@bank/corp-context';",
        'export class FxService {',
        '  constructor(private readonly ctx: CorpContextService) {}',
        '  cif() { return this.ctx.activeCif(); }',
        '}',
        ''
      ].join('\n'));

      const clean = verifyDiff('', {
        hubDir: astHub, workspaceRoot: astRoot, sddDir: astSdd, memoryDir: astMem, allowNoTests: true
      });
      const cleanAst = clean.fails.concat(clean.warns).filter(f => f.layer === 'AST_GREP');
      assert.equal(cleanAst.length, 0, `Unexpected ast-grep findings: ${JSON.stringify(cleanAst)}`);
      assert.equal(clean.fails.filter(f => f.layer === 'BANKING_INVARIANT' || f.layer === 'AST_GREP').length, 0);
    } finally {
      fs.rmSync(astRoot, { recursive: true, force: true });
    }
  });

  console.log('\n=== SUITES 1-4: ISOLATED UNIT TESTS ===');
  for (const r of results) {
    console.log(`[${r.status}] ${r.name}${r.error ? ` -> ${r.error}` : ''}`);
  }
  return results.filter(r => r.status === 'FAIL').length;
}

// ===========================================================================
// REPO MANAGER LIFECYCLE UNIT TESTS (Isolated os.tmpdir())
// ===========================================================================
function runRepoManagerUnitTests() {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-repo-mgr-'));
  const results = [];
  const check = (name, fn) => {
    try { fn(); results.push({ status: 'PASS', name }); }
    catch (err) { results.push({ status: 'FAIL', name, error: err.message }); }
  };

  try {
    const bareOrigin = path.join(tmpRoot, 'remote-origin/merchant-service.git');
    const seedDir = path.join(tmpRoot, 'seed-merchant');
    const wsRoot = path.join(tmpRoot, 'workspace');
    const hubDir = path.join(wsRoot, 'ai-sdlc');
    const sddDir = path.join(hubDir, 'sdd');

    fs.mkdirSync(bareOrigin, { recursive: true });
    fs.mkdirSync(path.join(seedDir, 'src/main/java'), { recursive: true });
    fs.mkdirSync(sddDir, { recursive: true });
    execFileSync('git', ['init', '--bare'], { cwd: bareOrigin, stdio: 'ignore' });
    execFileSync('git', ['init'], { cwd: seedDir, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.email', 'test@local'], { cwd: seedDir, stdio: 'ignore' });
    execFileSync('git', ['config', 'user.name', 'Test'], { cwd: seedDir, stdio: 'ignore' });
    fs.writeFileSync(
      path.join(seedDir, 'src/main/java/MerchantController.java'),
      '@RestController\n@RequestMapping("/api/v1/merchants")\npublic class MerchantController {}\n'
    );
    execFileSync('git', ['add', '.'], { cwd: seedDir, stdio: 'ignore' });
    execFileSync('git', ['commit', '-m', 'init'], { cwd: seedDir, stdio: 'ignore' });
    execFileSync('git', ['remote', 'add', 'origin', bareOrigin], { cwd: seedDir, stdio: 'ignore' });
    execFileSync('git', ['push', 'origin', 'HEAD:main'], { cwd: seedDir, stdio: 'ignore' });

    const mgr = createRepoManager({ hubDir, workspaceRoot: wsRoot, sddDir, skipExternalTools: true, quiet: true });

    check('RepoMgr 01: add-repo clones, compiles blueprint & updates .code-workspace', () => {
      const res = mgr.addRepo({ source: bareOrigin, workspace: 'merchant-domain', skipExternalTools: true });
      assert.equal(res.repoName, 'merchant-service');
      assert.ok(fs.existsSync(path.join(sddDir, 'domains/_generated/merchant-service.blueprint.md')));
      const wsJson = JSON.parse(fs.readFileSync(path.join(hubDir, 'workspaces/merchant-domain.code-workspace'), 'utf8'));
      assert.ok(wsJson.folders.some(f => f.path === '../../merchant-service'));
    });

    check('RepoMgr 02: remove-repo blocks when repo has uncommitted changes', () => {
      fs.writeFileSync(path.join(wsRoot, 'merchant-service/UNCOMMITTED.txt'), 'wip');
      assert.throws(() => mgr.removeRepo({ repoName: 'merchant-service', skipExternalTools: true }), /uncommitted changes/);
      fs.unlinkSync(path.join(wsRoot, 'merchant-service/UNCOMMITTED.txt'));
    });

    check('RepoMgr 03: remove-repo detaches, archives blueprint & cleans .code-workspace', () => {
      mgr.removeRepo({ repoName: 'merchant-service', skipExternalTools: true });
      assert.ok(!fs.existsSync(path.join(wsRoot, 'merchant-service')));
      assert.ok(fs.existsSync(path.join(wsRoot, '.detached/merchant-service')));
      assert.ok(fs.existsSync(path.join(sddDir, 'domains/_archived/merchant-service.blueprint.md')));
      const wsJson = JSON.parse(fs.readFileSync(path.join(hubDir, 'workspaces/merchant-domain.code-workspace'), 'utf8'));
      assert.ok(!wsJson.folders.some(f => f.path === '../../merchant-service'));
    });

    check('RepoMgr 04: add-repo warm-restores detached repo & blueprint instantaneously', () => {
      const res = mgr.addRepo({ source: 'merchant-service', workspace: 'merchant-domain', skipExternalTools: true });
      assert.ok(res.steps.some(s => s.includes('Warm-restored')));
      assert.ok(fs.existsSync(path.join(wsRoot, 'merchant-service/.git')));
      assert.ok(fs.existsSync(path.join(sddDir, 'domains/_generated/merchant-service.blueprint.md')));
    });
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }

  console.log('\n=== REPO MANAGER LIFECYCLE UNIT TESTS ===');
  for (const r of results) console.log(`[${r.status}] ${r.name}${r.error ? ` -> ${r.error}` : ''}`);
  return results.filter(r => r.status === 'FAIL').length;
}

function writeTreeFile(root, rel, content) {
  const full = path.join(root, rel);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content);
}

function runSchemaAdapterMultiDialectTests() {
  const results = [];
  const check = (name, fn) => {
    try { fn(); results.push({ status: 'PASS', name }); }
    catch (err) { results.push({ status: 'FAIL', name, error: err.message }); }
  };

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-brain-dialect-'));
  try {
    const hub = path.join(tmpRoot, 'corp-ai-brain');
    const mem = path.join(hub, '.kiro/memory');
    fs.mkdirSync(mem, { recursive: true });

    const fx = path.join(tmpRoot, 'fx-service');
    const payroll = path.join(tmpRoot, 'payroll-service');
    const mfe = path.join(tmpRoot, 'mfe-portal');
    for (const repo of [fx, payroll, mfe]) fs.mkdirSync(path.join(repo, '.git'), { recursive: true });

    writeTreeFile(fx, 'src/main/java/FxQuoteService.java', 'public class FxQuoteService {\n  public void lock() {}\n}\n');
    writeTreeFile(payroll, 'src/main/java/PayrollValidator.java', 'public class PayrollValidator {}\n');
    writeTreeFile(mfe, 'src/fx-quote.component.ts', 'export class FxQuoteComponent {}\n');
    writeTreeFile(mfe, 'src/auth-guard.ts', 'export class AuthGuard {}\n');

    writeTreeFile(hub, 'sdd/requirements/PHASE-01/brd.md', '# BRD\n- **BR-01**: Lock FX quote for 60s with Maker-Checker and CIF isolation.\n');
    writeTreeFile(hub, 'sdd/requirements/PHASE-01/fsd.md', '# FSD\n- **FR-01** (ref: BR-01): Expire locked quote after 60s.\n');
    writeTreeFile(hub, 'sdd/design/PHASE-01/lld.md', '# LLD\n- **LLD-01** (ref: FR-01): Guard TTL in service. BigDecimal organizationId Maker-Checker idempotencyKey Asia/Ho_Chi_Minh [VERIFIED: FxQuoteService.java:1]\n');
    writeTreeFile(hub, 'sdd/development/PHASE-01/tasks.md', '- [x] **TASK-01** (ref: LLD-01): Implement TTL [VERIFIED: FxQuoteService.java:1]\n');

    writeTreeFile(fx, '.kiro/specs/quote-lock/requirements.md', `# Quote Lock\n\n### Requirement 1: Quote TTL\n\n1. WHEN a CIB user locks a quote, THE SYSTEM SHALL expire it in 60s.\n`);
    writeTreeFile(fx, '.kiro/specs/quote-lock/design.md', `# Design\n\n## Quote Validation\nValidate TTL in \`FxQuoteService.java\` using BigDecimal, organizationId, Maker-Checker, idempotencyKey, Asia/Ho_Chi_Minh.\n\n_Requirements: 1.1_\n`);
    writeTreeFile(fx, '.kiro/specs/quote-lock/tasks.md', `# Tasks\n\n- [x] 1. Implement TTL guard in \`FxQuoteService.java\`\n\n_Requirements: 1.1_\n`);

    writeTreeFile(payroll, 'openspec/changes/batch-masking/proposal.md', '# Proposal\n\n- Mask payroll salary for non-HR users.\n- Keep CIF isolation.\n');
    writeTreeFile(payroll, 'openspec/changes/batch-masking/specs/salary-mask/spec.md', '# Salary Mask\n\n### Requirement: Mask Salary\nThe system SHALL mask salary.\n\n#### Scenario: Non-HR user views payroll\nGiven a non-HR user When payroll is opened Then salary is masked.\n');
    writeTreeFile(payroll, 'openspec/changes/batch-masking/design.md', '# Design\n\n## Masking Flow\nUse \`PayrollValidator.java\` for Mask Salary. BigDecimal organizationId Maker-Checker idempotencyKey Asia/Ho_Chi_Minh payroll.\n');
    writeTreeFile(payroll, 'openspec/changes/batch-masking/tasks.md', '# Tasks\n\n- [ ] 1. Implement Mask Salary in \`PayrollValidator.java\`\n');

    writeTreeFile(mfe, 'docs/CORP-456/brd.md', '# BRD CORP-456\n- **BR-01**: Portal shows locked FX quote.\n');
    writeTreeFile(mfe, 'docs/CORP-456/fsd.md', '# FSD CORP-456\n- **FR-01** (ref: BR-01): Render quote card.\n- **US-01** (ref: BR-01): As a CIB user I lock a quote.\n- **AC-01** (ref: FR-01): Quote card shows TTL.\n');
    writeTreeFile(mfe, 'docs/CORP-456/lld.md', '# LLD CORP-456\n- **LLD-01** (ref: FR-01, AC-01): Bind [FxQuoteComponent](../../src/fx-quote.component.ts). BigDecimal organizationId Maker-Checker idempotencyKey Asia/Ho_Chi_Minh.\n');
    writeTreeFile(mfe, 'docs/CORP-456/tasks.md', '- [ ] **TASK-01** (ref: LLD-01): Wire quote card.\n');

    writeTreeFile(mfe, 'docs/BROKEN-DRIFT/brd.md', '# BRD\n- **BR-01**: Detect missing helper.\n');
    writeTreeFile(mfe, 'docs/BROKEN-DRIFT/fsd.md', '# FSD\n- **FR-01** (ref: BR-01): Call helper.\n');
    writeTreeFile(mfe, 'docs/BROKEN-DRIFT/lld.md', '# LLD\n- **LLD-01** (ref: FR-01): Use \`DeletedLegacyHelper.java\`.\n');
    writeTreeFile(mfe, 'docs/BROKEN-DRIFT/tasks.md', '- [ ] **TASK-01** (ref: LLD-01): Implement helper.\n');

    writeTreeFile(hub, 'sdd-schema.config.json', JSON.stringify({
      schemaVersion: '1.0',
      mode: 'auto',
      sources: [
        { id: 'hub-phase-sdd', root: './sdd', preset: 'phase-folders' },
        { id: 'repo-kiro-specs', root: '../**/.kiro/specs', preset: 'kiro-ears' },
        { id: 'repo-openspec', root: '../**/openspec/changes', preset: 'openspec' },
        { id: 'repo-docs-mfe', root: '../mfe-portal/docs', preset: 'jira-hybrid' }
      ],
      customOverrides: {
        idPatterns: { BRD: ['\\bCORP-\\d+\\b'], FSD: [], LLD: [], DEV: [], TEST: [] },
        referencePatterns: ['\\bCORP-\\d+\\b'],
        implicitCodeAnchors: { enabled: true, extractBacktickFiles: true, extractMarkdownFileLinks: true, extractBacktickOperations: true },
        invariantPack: 'corporate-banking'
      },
      gatePolicy: {
        enforcement: 'gradual',
        severityOverrides: { SCOPE_CREEP: 'WARN', UNANCHORED_LLD: 'WARN', UNMAPPED_LLD: 'INFO' },
        allowImplicitTaskToRequirement: true
      }
    }, null, 2));

    const engine = createEngine({
      hubDir: hub, workspaceRoot: tmpRoot, sddDir: path.join(hub, 'sdd'), memoryDir: mem,
      stateFile: path.join(mem, 'sdd-state.json'), skipAutoGraphify: true
    });

    const discovered = discoverSddDocuments({
      hubDir: hub, workspaceRoot: tmpRoot, config: loadSchemaConfig(hub)
    });

    check('SA.01: discovers all 4 dialects with exact preset labels', () => {
      const presets = new Set(discovered.map(d => d.preset));
      assert.ok(presets.has('phase-folders'), `missing phase-folders in ${[...presets]}`);
      assert.ok(presets.has('kiro-ears'), `missing kiro-ears in ${[...presets]}`);
      assert.ok(presets.has('openspec'), `missing openspec in ${[...presets]}`);
      assert.ok(presets.has('jira-hybrid'), `missing jira-hybrid in ${[...presets]}`);
    });

    const state = engine.syncAll({ rebuildGraphify: false, autoInitCodegraph: false });

    check('SA.02: phase-folders PHASE-01 parsed', () => {
      assert.ok(state.features['PHASE-01'], 'PHASE-01 missing');
      assert.equal(state.features['PHASE-01'].preset, 'phase-folders');
    });

    check('SA.03: kiro-ears maps REQ-1/REQ-1.1, implicit anchor, 0 CODE_DRIFT, 0 SCOPE_CREEP', () => {
      const feat = state.features['quote-lock'];
      assert.ok(feat, `quote-lock missing: ${Object.keys(state.features)}`);
      assert.equal(feat.preset, 'kiro-ears');
      const ids = Object.values(state.docsByRel).flatMap(d => (d.definedItems || []).map(i => i.id));
      assert.ok(ids.includes('REQ-1'), `REQ-1 missing in ${ids}`);
      assert.ok(ids.includes('REQ-1.1'), `REQ-1.1 missing in ${ids}`);
      const design = Object.values(state.docsByRel).find(d => (d.rel || '').includes('quote-lock') && (d.rel || '').endsWith('design.md'));
      assert.ok(design, 'kiro design.md missing from state');
      assert.ok((design.definedItems || []).some(i => (i.refs || []).includes('REQ-1.1')), 'design.md missing REQ-1.1 ref');
      const tasks = Object.values(state.docsByRel).find(d => (d.rel || '').includes('quote-lock') && (d.rel || '').endsWith('tasks.md'));
      assert.ok((tasks.definedItems || []).some(i => (i.refs || []).includes('REQ-1.1')), 'tasks.md missing REQ-1.1 ref');
      assert.ok((design.verifiedFiles || []).some(v => v.file === 'FxQuoteService.java'), 'implicit FxQuoteService.java not extracted');
      assert.equal(feat.gaps.filter(g => g.type === 'CODE_DRIFT').length, 0, JSON.stringify(feat.gaps.filter(g => g.type === 'CODE_DRIFT')));
      assert.equal(feat.gaps.filter(g => g.type === 'SCOPE_CREEP').length, 0, JSON.stringify(feat.gaps.filter(g => g.type === 'SCOPE_CREEP')));
    });

    check('SA.04: openspec populates BRD/FSD/LLD/DEV without rewriting syntax', () => {
      const feat = state.features['batch-masking'];
      assert.ok(feat, `batch-masking missing: ${Object.keys(state.features)}`);
      assert.equal(feat.preset, 'openspec');
      assert.ok(feat.counts.brd > 0 && feat.counts.fsd > 0 && feat.counts.lld > 0 && feat.counts.dev > 0, JSON.stringify(feat.counts));
      const spec = fs.readFileSync(path.join(payroll, 'openspec/changes/batch-masking/specs/salary-mask/spec.md'), 'utf8');
      assert.ok(spec.includes('### Requirement: Mask Salary'));
      assert.ok(spec.includes('#### Scenario: Non-HR user views payroll'));
    });

    check('SA.05: jira-hybrid verifies markdown link; BROKEN-DRIFT still catches CODE_DRIFT', () => {
      const feat = state.features['CORP-456'];
      assert.ok(feat, `CORP-456 missing: ${Object.keys(state.features)}`);
      assert.equal(feat.preset, 'jira-hybrid');
      const lld = Object.values(state.docsByRel).find(d => (d.rel || '').includes('CORP-456') && (d.rel || '').endsWith('lld.md'));
      assert.ok((lld.verifiedFiles || []).some(v => v.file === 'fx-quote.component.ts'), 'markdown link anchor missing');
      assert.equal(feat.gaps.filter(g => g.type === 'CODE_DRIFT').length, 0, JSON.stringify(feat.codeDrift));
      const broken = state.features['BROKEN-DRIFT'];
      assert.ok(broken, 'BROKEN-DRIFT missing');
      assert.ok(broken.gaps.some(g => g.type === 'CODE_DRIFT' && (g.id.includes('DeletedLegacyHelper.java') || g.detail.includes('DeletedLegacyHelper.java'))), JSON.stringify(broken.gaps));
    });

    check('SA.06: checkStaleness detects kiro design.md edit in <100ms', () => {
      const designPath = path.join(fx, '.kiro/specs/quote-lock/design.md');
      const tWait = Date.now();
      while (Date.now() - tWait < 12) {}
      fs.appendFileSync(designPath, '\n<!-- stale probe -->\n');
      const t0 = Date.now();
      const probe = engine.checkStaleness();
      const elapsed = Date.now() - t0;
      assert.equal(probe.stale, true);
      assert.ok(probe.reasons.some(r => r.includes('design.md')), JSON.stringify(probe.reasons));
      assert.ok(elapsed < 100, `staleness took ${elapsed}ms`);
    });

    check('SA.07: invariantPack none suppresses MISSING_BANKING_INVARIANT', () => {
      const noneHub = path.join(tmpRoot, 'none-hub');
      fs.mkdirSync(path.join(noneHub, '.kiro/memory'), { recursive: true });
      fs.cpSync(path.join(hub, 'sdd'), path.join(noneHub, 'sdd'), { recursive: true });
      const cfg = loadSchemaConfig(hub);
      cfg.customOverrides.invariantPack = 'none';
      cfg.sources = [{ id: 'hub-phase-sdd', root: './sdd', preset: 'phase-folders' }];
      fs.writeFileSync(path.join(noneHub, 'sdd-schema.config.json'), JSON.stringify(cfg, null, 2));
      writeTreeFile(noneHub, 'sdd/design/PHASE-01/lld.md', '# LLD\n- **LLD-01** (ref: FR-01): Guard TTL only. [VERIFIED: FxQuoteService.java:1]\n');
      const noneEngine = createEngine({
        hubDir: noneHub, workspaceRoot: tmpRoot, sddDir: path.join(noneHub, 'sdd'),
        memoryDir: path.join(noneHub, '.kiro/memory'), skipAutoGraphify: true
      });
      const noneState = noneEngine.syncAll({ rebuildGraphify: false });
      const gaps = noneState.features['PHASE-01']?.gaps || [];
      assert.equal(gaps.filter(g => g.type === 'MISSING_BANKING_INVARIANT').length, 0, JSON.stringify(gaps));
    });
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }

  console.log('\n=== SUITE A: MULTI-DIALECT SCHEMA ADAPTER ===');
  for (const r of results) console.log(`[${r.status}] ${r.name}${r.error ? ` -> ${r.error}` : ''}`);
  return results.filter(r => r.status === 'FAIL').length;
}

function runInitSchemaUnitTests() {
  const results = [];
  const check = (name, fn) => {
    try { fn(); results.push({ status: 'PASS', name }); }
    catch (err) { results.push({ status: 'FAIL', name, error: err.message }); }
  };

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-brain-init-'));
  try {
    const hub = path.join(tmpRoot, 'corp-ai-brain');
    fs.mkdirSync(path.join(hub, 'sdd'), { recursive: true });
    fs.mkdirSync(path.join(hub, '.kiro/memory'), { recursive: true });
    const fx = path.join(tmpRoot, 'fx-service');
    const payroll = path.join(tmpRoot, 'payroll-service');
    const mfe = path.join(tmpRoot, 'mfe-portal');
    for (const repo of [fx, payroll, mfe]) fs.mkdirSync(path.join(repo, '.git'), { recursive: true });

    writeTreeFile(fx, 'src/FxQuoteService.java', 'public class FxQuoteService {}\n');
    writeTreeFile(fx, '.kiro/specs/quote-lock/requirements.md', '### Requirement 1: Quote TTL\n1. WHEN a user locks, THE SYSTEM SHALL expire in 60s.\n');
    writeTreeFile(fx, '.kiro/specs/quote-lock/design.md', '## Quote Validation\nUse `FxQuoteService.java`.\n_Requirements: 1.1_\n');
    writeTreeFile(fx, '.kiro/specs/quote-lock/tasks.md', '- [ ] 1. Implement TTL\n_Requirements: 1.1_\n');
    writeTreeFile(payroll, 'openspec/changes/batch-masking/proposal.md', '- Mask salary for payroll CIF tenants.\n');
    writeTreeFile(payroll, 'openspec/changes/batch-masking/specs/salary-mask/spec.md', '### Requirement: Mask Salary\n#### Scenario: Non-HR user views payroll\n');
    writeTreeFile(payroll, 'openspec/changes/batch-masking/design.md', '## Mask\n`PayrollValidator.java`\n');
    writeTreeFile(payroll, 'openspec/changes/batch-masking/tasks.md', '- [ ] 1. Mask salary\n');
    writeTreeFile(payroll, 'src/PayrollValidator.java', 'public class PayrollValidator {}\n');
    writeTreeFile(mfe, 'docs/CORP-456/brd.md', '# BRD\nTicket CORP-456 and CORP-457. Encoding UTF-8. Currency ISO-4217.\n- **BR-01**: Portal quote.\n');
    writeTreeFile(mfe, 'docs/CORP-456/fsd.md', '# FSD\n- **FR-01** (ref: BR-01): Show quote.\n');
    writeTreeFile(mfe, 'docs/CORP-456/lld.md', '# LLD\n- **LLD-01** (ref: FR-01): Use `fx-quote.component.ts`.\n');
    writeTreeFile(mfe, 'docs/README.md', '# Developer README\nThis is not an SDD spec.\n');
    writeTreeFile(mfe, 'src/fx-quote.component.ts', 'export class FxQuoteComponent {}\n');
    writeTreeFile(hub, 'sdd/requirements/PHASE-01/brd.md', '- **BR-01**: Hub phase folder sample.\n');

    const cfgPath = path.join(hub, 'sdd-schema.config.json');

    check('SB.01: dry-run detects sources, mines CORP, excludes UTF/ISO, ignores README, gradual + implicit anchors', () => {
      const report = initSchema({ hubDir: hub, workspaceRoot: tmpRoot, dryRun: true });
      assert.equal(report.written, false);
      assert.equal(fs.existsSync(cfgPath), false);
      const presets = report.detectedSources.map(s => s.preset);
      assert.ok(presets.includes('kiro-ears'), JSON.stringify(report.detectedSources));
      assert.ok(presets.includes('openspec'), JSON.stringify(report.detectedSources));
      assert.ok(presets.includes('jira-hybrid') || report.detectedSources.some(s => s.root.includes('docs')), JSON.stringify(report.detectedSources));
      assert.ok(report.customTicketPrefixes.includes('CORP'), JSON.stringify(report.customTicketPrefixes));
      assert.ok(!report.customTicketPrefixes.includes('UTF'));
      assert.ok(!report.customTicketPrefixes.includes('ISO'));
      assert.ok(!report.detectedSources.some(s => (s.root || '').toLowerCase().includes('readme')));
      assert.equal(report.implicitCodeAnchors.extractBacktickFiles, true);
      assert.equal(report.enforcement, 'gradual');
    });

    check('SB.02: force write produces valid config and syncAll succeeds', () => {
      const report = initSchema({ hubDir: hub, workspaceRoot: tmpRoot, dryRun: false, force: true });
      assert.equal(report.written, true);
      assert.ok(fs.existsSync(cfgPath));
      const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
      assert.equal(parsed.schemaVersion, '1.0');
      const engine = createEngine({
        hubDir: hub, workspaceRoot: tmpRoot, sddDir: path.join(hub, 'sdd'),
        memoryDir: path.join(hub, '.kiro/memory'), skipAutoGraphify: true
      });
      const state = engine.syncAll({ rebuildGraphify: false });
      assert.ok(state.features['quote-lock'] || state.features['PHASE-01'] || state.features['CORP-456']);
      assert.ok(Object.keys(state.features).length >= 3, JSON.stringify(Object.keys(state.features)));
    });

    check('SB.03: second --force creates .bak.<timestamp> backup', () => {
      const before = fs.readdirSync(hub).filter(n => n.startsWith('sdd-schema.config.json.bak.'));
      const report = initSchema({ hubDir: hub, workspaceRoot: tmpRoot, force: true });
      assert.equal(report.written, true);
      assert.ok(report.backedUpTo && fs.existsSync(report.backedUpTo), `backup missing: ${report.backedUpTo}`);
      const after = fs.readdirSync(hub).filter(n => n.startsWith('sdd-schema.config.json.bak.'));
      assert.ok(after.length >= before.length + 1);
    });
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }

  console.log('\n=== SUITE B: init-schema AUTO-DETECTION ===');
  for (const r of results) console.log(`[${r.status}] ${r.name}${r.error ? ` -> ${r.error}` : ''}`);
  return results.filter(r => r.status === 'FAIL').length;
}

function runAstGrepRuleSelfTests() {
  console.log('\n=== SUITE A: ast-grep RULE SELF-TESTS ===');
  const bin = resolveAstGrepBin();
  if (!bin) {
    console.log('[INFO] ast-grep CLI not found; skipping Suite A (regex fallback remains active)');
    return 0;
  }
  const cfg = path.join(HUB_DIR, 'sgconfig.yml');
  const result = runAstGrep(bin, ['test', '-c', cfg, '--color', 'never'], { cwd: HUB_DIR });
  if (result.stdout) process.stdout.write(result.stdout.endsWith('\n') ? result.stdout : `${result.stdout}\n`);
  if (result.status === 0) {
    console.log('[PASS] S-A.01: ast-grep test -c sgconfig.yml');
    return 0;
  }
  if (result.stderr) process.stderr.write(result.stderr.endsWith('\n') ? result.stderr : `${result.stderr}\n`);
  console.log(`[FAIL] S-A.01: ast-grep test exited ${result.status}`);
  return 1;
}

// ===========================================================================
// SUITE C: ZERO-SLOP LLD QUALITY LINTER & PROGRESSIVE SPLITTING
// ===========================================================================
function runLldQualityLinterUnitTests() {
  const results = [];
  const check = (name, fn) => {
    try { fn(); results.push({ status: 'PASS', name }); }
    catch (err) { results.push({ status: 'FAIL', name, error: err.message }); }
  };

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-lld-lint-'));
  try {
    const hub = path.join(tmpRoot, 'ai-sdlc');
    const sdd = path.join(hub, 'sdd');
    const mem = path.join(hub, '.kiro/memory');
    const repo = path.join(tmpRoot, 'fx-payment-service');
    fs.mkdirSync(path.join(repo, 'src/main/java'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'src/main/java/SharedGuard.java'), 'public class SharedGuard {}\n');
    fs.writeFileSync(path.join(repo, 'src/main/java/FxQuoteValidator.java'), 'public class FxQuoteValidator {}\n');
    sh('git init -b main', repo);
    sh('git config user.name "Test"', repo);
    sh('git config user.email "test@local"', repo);
    sh('git add -A', repo);
    sh('git commit -m "baseline"', repo);

    const makeCase = (featId, files) => {
      for (const [rel, body] of Object.entries(files)) {
        writeTreeFile(sdd, rel.replaceAll('{{F}}', featId), body);
      }
    };

    const baseBrd = '# BRD\n- **BR-01**: Lock FX quote for 60s.\n';
    const baseFsd = [
      '# FSD',
      '- **FR-01** (ref: BR-01): Validate quote TTL 60s using server clock for all corporate clients.',
      '- **FR-02** (ref: BR-01): Block expired approvals immediately with an explicit conflict error code.'
    ].join('\n') + '\n';
    const baseTasks = '- [ ] **TASK-01** (ref: LLD-01): Implement quote lock [NEW_SYMBOL: FxQuoteLock]\n';
    const baseInv = 'Applied Baseline: constitution.md (CIF Isolation, BigDecimal/RoundingMode, Maker-Checker SoD, Asia/Ho_Chi_Minh, Idempotency/SUSPECT).';

    // SC.01: Token bloat (>2000 tokens -> HIGH, blocks readyForCode)
    const bloatLines = Array.from({ length: 140 }, (_, i) => `- Detail note ${i}: unique rule delta for case ${i * 17 + 3} in FX processing path.`).join('\n');
    makeCase('SC-BLOAT', {
      'requirements/{{F}}/brd.md': baseBrd,
      'requirements/{{F}}/fsd.md': '# FSD\n- **FR-01** (ref: BR-01): Lock FX quote for 60s.\n',
      'design/{{F}}/lld.md': `# LLD\n## Out of Scope\n- None.\n- **LLD-01** (ref: FR-01): ${baseInv} [NEW_SYMBOL: FxQuoteLock]\n${bloatLines}\n`,
      'development/{{F}}/tasks.md': baseTasks
    });

    // SC.02: AI Slop (EN + VI -> WARN, does not block)
    makeCase('SC-SLOP', {
      'requirements/{{F}}/brd.md': baseBrd,
      'requirements/{{F}}/fsd.md': '# FSD\n- **FR-01** (ref: BR-01): Lock FX quote for 60s.\n',
      'design/{{F}}/lld.md': `# LLD\n## Out of Scope\n- None.\n- **LLD-01** (ref: FR-01): This comprehensive solution seamlessly runs và đảm bảo hiệu năng cao và dễ bảo trì. ${baseInv} [NEW_SYMBOL: FxQuoteLock]\n`,
      'development/{{F}}/tasks.md': baseTasks
    });

    // SC.03: Pseudo-code bloat (>15 lines java -> HIGH; >15 lines mermaid/sql -> allowed)
    const java18 = ['```java', ...Array.from({ length: 18 }, (_, i) => `int v${i} = ${i};`), '```'].join('\n');
    const mermaid18 = ['```mermaid', 'sequenceDiagram', ...Array.from({ length: 18 }, (_, i) => `A->>B: msg${i}`), '```'].join('\n');
    const sql18 = ['```sql', ...Array.from({ length: 18 }, (_, i) => `SELECT ${i} FROM fx_quote;`), '```'].join('\n');
    makeCase('SC-PSEUDO', {
      'requirements/{{F}}/brd.md': baseBrd,
      'requirements/{{F}}/fsd.md': '# FSD\n- **FR-01** (ref: BR-01): Lock FX quote for 60s.\n',
      'design/{{F}}/lld.md': `# LLD\n## Out of Scope\n- None.\n- **LLD-01** (ref: FR-01): ${baseInv} [NEW_SYMBOL: FxQuoteLock]\n${java18}\n`,
      'development/{{F}}/tasks.md': baseTasks
    });
    makeCase('SC-EXEMPT', {
      'requirements/{{F}}/brd.md': baseBrd,
      'requirements/{{F}}/fsd.md': '# FSD\n- **FR-01** (ref: BR-01): Lock FX quote for 60s.\n',
      'design/{{F}}/lld.md': `# LLD\n## Out of Scope\n- None.\n- **LLD-01** (ref: FR-01): ${baseInv} [NEW_SYMBOL: FxQuoteLock]\n${mermaid18}\n${sql18}\n`,
      'development/{{F}}/tasks.md': baseTasks
    });

    // SC.04: Internal duplication (Vietnamese diacritics >=55 chars -> HIGH)
    const dupLine = 'Quy tắc khóa tỷ giá ngoại tệ cho doanh nghiệp lớn phải kiểm tra thời gian hết hạn.';
    makeCase('SC-DUP', {
      'requirements/{{F}}/brd.md': baseBrd,
      'requirements/{{F}}/fsd.md': '# FSD\n- **FR-01** (ref: BR-01): Lock FX quote for 60s.\n',
      'design/{{F}}/lld.md': `# LLD\n## Out of Scope\n- None.\n## A\n- **LLD-01** (ref: FR-01): ${baseInv} [NEW_SYMBOL: FxQuoteLock]\n- ${dupLine}\n## B\n- ${dupLine}\n`,
      'development/{{F}}/tasks.md': baseTasks
    });

    // SC.05: Copied FSD (>=2 verbatim >=65 char lines -> WARN)
    makeCase('SC-COPY', {
      'requirements/{{F}}/brd.md': baseBrd,
      'requirements/{{F}}/fsd.md': baseFsd,
      'design/{{F}}/lld.md': `# LLD\n## Out of Scope\n- None.\n- **LLD-01** (ref: FR-01, FR-02): ${baseInv} [NEW_SYMBOL: FxQuoteLock]\n- **FR-01** (ref: BR-01): Validate quote TTL 60s using server clock for all corporate clients.\n- **FR-02** (ref: BR-01): Block expired approvals immediately with an explicit conflict error code.\n`,
      'development/{{F}}/tasks.md': baseTasks
    });

    // SC.06: Missing Non-Goals (WARN)
    makeCase('SC-NONG', {
      'requirements/{{F}}/brd.md': baseBrd,
      'requirements/{{F}}/fsd.md': '# FSD\n- **FR-01** (ref: BR-01): Lock FX quote for 60s.\n',
      'design/{{F}}/lld.md': `# LLD\n- **LLD-01** (ref: FR-01): ${baseInv} [NEW_SYMBOL: FxQuoteLock]\n`,
      'development/{{F}}/tasks.md': baseTasks
    });

    // SC.07: Progressive splitting (lld-index + lld-be-fx + lld-mfe-fx) + [OPERATION:] + REUSE_ONLY in slice
    makeCase('SC-SPLIT', {
      'requirements/{{F}}/brd.md': baseBrd,
      'requirements/{{F}}/fsd.md': baseFsd,
      'design/{{F}}/lld-index.md': `# LLD Index\n## Out of Scope\n- Do NOT change settlement batch.\n- **LLD-01** (ref: FR-01): ${baseInv} [SYMBOL: FxQuoteValidator] [VERIFIED: FxQuoteValidator.java:1]\n`,
      'design/{{F}}/lld-be-fx.md': `# LLD BE\n| \`REUSE_ONLY\` | Import only | \`SharedGuard\` |\n- **API-01** (ref: FR-02): \`POST /api/v1/fx/quotes/lock\` [OPERATION: lockFxQuote]\n`,
      'design/{{F}}/lld-mfe-fx.md': `# LLD MFE\n- **LLD-02** (ref: FR-01): Countdown bound to X-Server-Time. [NEW_SYMBOL: FxCountdown]\n`,
      'development/{{F}}/tasks.md': '- [ ] **TASK-01** (ref: LLD-01, API-01, LLD-02): Implement split FX quote lock\n'
    });

    const engine = createEngine({
      hubDir: hub, workspaceRoot: tmpRoot, sddDir: sdd, memoryDir: mem, skipAutoGraphify: true
    });
    const state = engine.syncAll({ rebuildGraphify: false, autoInitCodegraph: false });

    check('SC.01: LLD_TOKEN_BLOAT (>2000 tokens -> HIGH, blocks readyForCode)', () => {
      const f = state.features['SC-BLOAT'];
      assert.equal(f.readyForCode, false);
      assert.ok(f.gaps.some(g => g.type === 'LLD_TOKEN_BLOAT' && g.severity === 'HIGH'));
    });

    check('SC.02: LLD_AI_SLOP (EN + VI filler phrases -> WARN, does not block)', () => {
      const f = state.features['SC-SLOP'];
      assert.equal(f.readyForCode, true, JSON.stringify(f.gaps));
      assert.ok(f.gaps.some(g => g.type === 'LLD_AI_SLOP' && g.severity === 'WARN' && g.detail.includes('seamlessly') && g.detail.includes('đảm bảo hiệu năng cao')));
    });

    check('SC.03: LLD_PSEUDOCODE_BLOAT (>15 java lines -> HIGH; mermaid/sql exempt)', () => {
      const bad = state.features['SC-PSEUDO'];
      const good = state.features['SC-EXEMPT'];
      assert.equal(bad.readyForCode, false);
      assert.ok(bad.gaps.some(g => g.type === 'LLD_PSEUDOCODE_BLOAT' && g.severity === 'HIGH'));
      assert.equal(good.readyForCode, true, JSON.stringify(good.gaps));
      assert.equal(good.gaps.filter(g => g.type === 'LLD_PSEUDOCODE_BLOAT').length, 0);
    });

    check('SC.04: LLD_INTERNAL_DUPLICATION (VI diacritics duplicate -> HIGH)', () => {
      const f = state.features['SC-DUP'];
      assert.equal(f.readyForCode, false);
      assert.ok(f.gaps.some(g => g.type === 'LLD_INTERNAL_DUPLICATION' && g.severity === 'HIGH'));
    });

    check('SC.05: LLD_COPIED_FSD (>=2 verbatim >=65-char FSD lines -> WARN)', () => {
      const f = state.features['SC-COPY'];
      assert.ok(f.gaps.some(g => g.type === 'LLD_COPIED_FSD' && g.severity === 'WARN'), JSON.stringify(f.gaps));
    });

    check('SC.06: LLD_MISSING_NON_GOALS (missing Out of Scope -> WARN)', () => {
      const f = state.features['SC-NONG'];
      assert.equal(f.readyForCode, true, JSON.stringify(f.gaps));
      assert.ok(f.gaps.some(g => g.type === 'LLD_MISSING_NON_GOALS' && g.severity === 'WARN'));
    });

    check('SC.07: Split LLDs pass 0 gaps, [OPERATION:] anchors, and verifyDiff guards REUSE_ONLY in slice', () => {
      const f = state.features['SC-SPLIT'];
      assert.equal(f.readyForCode, true, JSON.stringify(f.gaps));
      assert.equal(f.gaps.length, 0, JSON.stringify(f.gaps));
      assert.equal(f.coverage.lldCodeAnchorPct, 100);
      fs.writeFileSync(path.join(repo, 'src/main/java/SharedGuard.java'), 'public class SharedGuard { /* dirty */ }\n');
      const vd = verifyDiff('SC-SPLIT', { hubDir: hub, workspaceRoot: tmpRoot, sddDir: sdd, memoryDir: mem, allowNoTests: true });
      assert.equal(vd.passed, false);
      assert.ok(vd.fails.some(x => x.layer === 'WRITE_SCOPE' && x.file.includes('SharedGuard.java')));
      fs.writeFileSync(path.join(repo, 'src/main/java/SharedGuard.java'), 'public class SharedGuard {}\n');
    });

    check('SC.08: gatePolicy.severityOverrides downgrades LLD_TOKEN_BLOAT to WARN', () => {
      const cfg = loadSchemaConfig(hub);
      cfg.gatePolicy = { enforcement: 'gradual', severityOverrides: { LLD_TOKEN_BLOAT: 'WARN' } };
      const overrideEngine = createEngine({
        hubDir: hub, workspaceRoot: tmpRoot, sddDir: sdd, memoryDir: mem, skipAutoGraphify: true, schemaConfig: cfg
      });
      const s = overrideEngine.syncAll({ rebuildGraphify: false, autoInitCodegraph: false });
      const f = s.features['SC-BLOAT'];
      assert.equal(f.readyForCode, true, JSON.stringify(f.gaps));
      assert.ok(f.gaps.some(g => g.type === 'LLD_TOKEN_BLOAT' && g.severity === 'WARN'));
    });
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }

  console.log('\n=== SUITE C: ZERO-SLOP LLD QUALITY LINTER & SPLITTING ===');
  for (const r of results) console.log(`[${r.status}] ${r.name}${r.error ? ` -> ${r.error}` : ''}`);
  return results.filter(r => r.status === 'FAIL').length;
}

// ===========================================================================
// SUITE D: CROSS-CHAT SESSION CONTINUITY E2E (Fresh MCP Process)
// ===========================================================================
async function runCrossChatContinuityTests() {
  const results = [];
  const check = async (name, fn) => {
    try { await fn(); results.push({ status: 'PASS', name }); }
    catch (err) { results.push({ status: 'FAIL', name, error: err.message }); }
  };

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-continuity-'));
  let child = null;
  let rl = null;
  try {
    const tmpHub = path.join(tmpRoot, 'ai-sdlc');
    const tmpSdd = path.join(tmpHub, 'sdd');
    const tmpMem = path.join(tmpHub, '.kiro/memory');
    const tmpRepo = path.join(tmpRoot, 'fx-payment-service');
    const tmpGraphDir = path.join(tmpRoot, 'graphify-out');

    fs.mkdirSync(path.join(tmpRepo, 'src/main/java'), { recursive: true });
    fs.mkdirSync(tmpGraphDir, { recursive: true });
    fs.writeFileSync(
      path.join(tmpRepo, 'src/main/java/FxQuoteValidator.java'),
      'public class FxQuoteValidator {\n  public boolean ok() { return true; }\n}\n'
    );
    fs.writeFileSync(
      path.join(tmpGraphDir, 'graph.json'),
      JSON.stringify({ nodes: [{ id: 'FxQuoteValidator', label: 'FxQuoteValidator' }] })
    );
    sh('git init -b main', tmpRepo);
    sh('git config user.name "Test"', tmpRepo);
    sh('git config user.email "test@local"', tmpRepo);
    sh('git add -A', tmpRepo);
    sh('git commit -m "baseline"', tmpRepo);

    writeTreeFile(tmpSdd, 'requirements/CONT-01/brd.md', '# BRD\n- **BR-01**: Lock FX quote for 60s.\n');
    writeTreeFile(tmpSdd, 'requirements/CONT-01/fsd.md', '# FSD\n- **FR-01** (ref: BR-01): Validate quote TTL 60s.\n');
    writeTreeFile(tmpSdd, 'design/CONT-01/lld.md', '# LLD\n## Out of Scope\n- Do NOT touch batch.\n- **LLD-01** (ref: FR-01): Enforce CIF isolation, BigDecimal, Maker-Checker, Asia/Ho_Chi_Minh, X-Idempotency-Key/SUSPECT. [SYMBOL: FxQuoteValidator] [VERIFIED: FxQuoteValidator.java:1]\n');
    writeTreeFile(tmpSdd, 'development/CONT-01/tasks.md', '- [ ] **TASK-01** (ref: LLD-01): Implement validator.\n');

    const continuity = createContinuityManager({
      hubDir: tmpHub, workspaceRoot: tmpRoot, sddDir: tmpSdd, memoryDir: tmpMem, skipAutoGraphify: true
    });

    const saved = continuity.saveCheckpoint({
      featureId: 'CONT-01',
      phase: 'LLD_READY',
      completed: ['Closed FR-01 gaps', 'Generated Zero-Slop LLD'],
      decisions: ['Use Strategy pattern for TTL check', 'No Flyway migration needed'],
      blockers: [],
      nextAction: 'Run @sdd-implement-task.md for TASK-01',
      pointers: ['sdd/design/CONT-01/lld.md', 'sdd/development/CONT-01/tasks.md']
    });

    await check('SD.01: saveCheckpoint writes JSON + SESSION-HANDOFF.md <= 600 tokens', () => {
      assert.equal(saved.saved, true);
      assert.ok(fs.existsSync(saved.checkpointFile));
      assert.ok(fs.existsSync(saved.handoffFile));
      assert.ok(saved.handoffTokens <= 600, `Handoff too large: ${saved.handoffTokens} tokens`);
    });

    // Simulate closing chat, editing 1 FSD file + 1 Java file on disk
    const tWait = Date.now();
    while (Date.now() - tWait < 15) {}
    fs.writeFileSync(
      path.join(tmpSdd, 'requirements/CONT-01/fsd.md'),
      '# FSD\n- **FR-01** (ref: BR-01): Validate quote TTL 60s with server UTC clock.\n'
    );
    fs.writeFileSync(
      path.join(tmpRepo, 'src/main/java/FxQuoteValidator.java'),
      'public class FxQuoteValidator {\n  public boolean ok() { return false; }\n}\n'
    );

    // Spawn a brand-new cli.mjs mcp process simulating a fresh chat
    child = spawn(process.execPath, [__filename, 'mcp'], {
      env: { ...process.env, SDD_HUB_DIR: tmpHub, SDD_WORKSPACE_ROOT: tmpRoot, SDD_SKIP_AUTO_GRAPHIFY: '1' },
      stdio: ['pipe', 'pipe', 'pipe']
    });
    const pending = new Map();
    rl = readline.createInterface({ input: child.stdout, terminal: false });
    rl.on('line', (line) => {
      try {
        const msg = JSON.parse(line);
        if (msg.id !== undefined && pending.has(msg.id)) {
          pending.get(msg.id)(msg);
          pending.delete(msg.id);
        }
      } catch {}
    });
    const rpc = (id, method, params = {}) => new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`Timeout waiting for ${method}`)), 5000);
      pending.set(id, (msg) => { clearTimeout(timer); resolve(msg); });
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
    });

    await rpc(1, 'initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'new-chat', version: '1.0' } });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
    const callRes = await rpc(2, 'tools/call', { name: 'sdd_resume_context', arguments: { featureId: 'CONT-01' } });
    const rawText = callRes.result?.content?.[0]?.text || '{}';
    const packet = JSON.parse(rawText);
    const packetTokens = Math.ceil(rawText.length / 3.8);

    await check('SD.02: fresh MCP process detects post-checkpoint FSD + Java deltas in <100ms', () => {
      assert.ok(packet.deltaSinceLastChat.sddFilesAddedOrModified.some(f => f.includes('fsd.md')), JSON.stringify(packet.deltaSinceLastChat));
      assert.ok(packet.deltaSinceLastChat.newLocalDirtyFiles.some(f => f.includes('FxQuoteValidator.java')), JSON.stringify(packet.deltaSinceLastChat));
      assert.ok(packet.elapsedMs < 100, `elapsedMs=${packet.elapsedMs}ms (expected <100ms)`);
    });

    await check('SD.03: Resume Packet preserves exact nextAction/decisions and stays <= 800 tokens', () => {
      assert.equal(packet.phase, 'LLD_READY');
      assert.equal(packet.nextAction, 'Run @sdd-implement-task.md for TASK-01');
      assert.ok(packet.decisions.includes('Use Strategy pattern for TTL check'));
      assert.ok(packetTokens <= 800, `Resume packet too large: ${packetTokens} tokens`);
    });
  } finally {
    if (rl) rl.close();
    if (child) {
      child.stdin.end();
      child.kill('SIGTERM');
    }
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }

  console.log('\n=== SUITE D: CROSS-CHAT SESSION CONTINUITY E2E ===');
  for (const r of results) console.log(`[${r.status}] ${r.name}${r.error ? ` -> ${r.error}` : ''}`);
  return results.filter(r => r.status === 'FAIL').length;
}

// ===========================================================================
// SUITE E: SAFE HUB SYNC (Framework Allowlist + SHA-256 Preserve Guarantee)
// ===========================================================================
function runSafeSyncUnitTests() {
  const results = [];
  const check = (name, fn) => {
    try { fn(); results.push({ status: 'PASS', name }); }
    catch (err) { results.push({ status: 'FAIL', name, error: err.message }); }
  };

  const tmpTarget = fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-safe-sync-'));
  try {
    const preservedContents = {
      'sdd/requirements/FX-900/fsd.md': '# FSD FX-900\nDo NOT overwrite.\n',
      'sdd/design/FX-900/lld.md': '# LLD FX-900\nKeep exact project design.\n',
      'sdd/development/FX-900/tasks.md': '- [ ] TASK-01\n',
      'sdd/testing/FX-900/test-matrix.md': '# Test Matrix\n',
      'sdd/constitution.md': '# Bank Constitution vCustom\n',
      'sdd/ontology.json': '{"concepts":[{"domain":"fx"}]}\n',
      'sdd/domains/golden-references.md': '# Custom Golden Refs\n',
      'sdd-schema.config.json': '{"schemaVersion":"1.0","mode":"manual"}\n',
      'workspaces/fx.code-workspace': '{"folders":[]}\n',
      '.kiro/steering/domain-glossary.md': '---\ninclusion: always\n---\n# Custom Glossary\n',
      '.kiro/steering/domains/fx.md': '# Custom FX Domain\n',
      '.kiro/memory/episodes.jsonl': '{"ts":"2026-12-01","rule":"Keep me"}\n'
    };
    for (const [rel, body] of Object.entries(preservedContents)) {
      writeTreeFile(tmpTarget, rel, body);
    }
    writeTreeFile(tmpTarget, 'tools/sdd-brain/cli.mjs', '// old v5 cli.mjs\n');

    const manifest = syncHub({ sourceHubDir: HUB_DIR, targetHubDir: tmpTarget, skipHostChecks: true });

    check('SE.01: sync-hub updates framework files to v6 & writes sync-manifest.json', () => {
      assert.equal(manifest.version, '6.0.0');
      assert.equal(manifest.preservedIntegrityOk, true);
      for (const rel of [
        'tools/sdd-brain/lld-quality-linter.mjs',
        'tools/sdd-brain/continuity.mjs',
        'tools/sdd-brain/sync-hub.mjs',
        'tools/sdd-brain/cli.mjs',
        'sgconfig.yml',
        '.kiro/workflows/sdd-generate-lld.md',
        '.kiro/steering/graph-first-policy.md',
        'install.sh'
      ]) {
        assert.ok(fs.existsSync(path.join(tmpTarget, rel)), `Missing synced file: ${rel}`);
      }
      const mFile = path.join(tmpTarget, '.kiro/memory/sync-manifest.json');
      assert.ok(fs.existsSync(mFile));
      assert.equal(JSON.parse(fs.readFileSync(mFile, 'utf8')).version, '6.0.0');
    });

    check('SE.02: 100% of preserved project files retain identical contents & SHA-256', () => {
      assert.equal(manifest.preservedFilesVerified, Object.keys(preservedContents).length);
      for (const [rel, expected] of Object.entries(preservedContents)) {
        const actual = fs.readFileSync(path.join(tmpTarget, rel), 'utf8');
        assert.equal(actual, expected, `Preserved file mutated: ${rel}`);
      }
    });

    check('SE.03: overwritten framework file backed up under .kiro/memory/sync-backups/', () => {
      assert.ok(manifest.backedUpFiles.includes('tools/sdd-brain/cli.mjs'));
      assert.ok(manifest.backupDir && fs.existsSync(path.join(manifest.backupDir, 'tools/sdd-brain/cli.mjs')));
    });
  } finally {
    fs.rmSync(tmpTarget, { recursive: true, force: true });
  }

  console.log('\n=== SUITE E: SAFE HUB SYNC ===');
  for (const r of results) console.log(`[${r.status}] ${r.name}${r.error ? ` -> ${r.error}` : ''}`);
  return results.filter(r => r.status === 'FAIL').length;
}

// ===========================================================================
// SUITE 5: MCP JSON-RPC PROTOCOL SMOKE TEST
// ===========================================================================
async function runMcpSmokeTest() {
  const tmpWs = fs.mkdtempSync(path.join(os.tmpdir(), 'sdd-brain-mcp-'));
  const expectedTools = [
    'sdd_get_context',
    'sdd_check_drift',
    'sdd_traceability_matrix',
    'sdd_partition_feature',
    'sdd_record_lesson',
    'sdd_save_checkpoint',
    'sdd_resume_context'
  ];

  const child = spawn(process.execPath, [__filename, 'mcp'], {
    env: { ...process.env, SDD_WORKSPACE_ROOT: tmpWs, SDD_SKIP_AUTO_GRAPHIFY: '1' },
    stdio: ['pipe', 'pipe', 'pipe']
  });

  const pending = new Map();
  const rl = readline.createInterface({ input: child.stdout, terminal: false });
  rl.on('line', (line) => {
    try {
      const msg = JSON.parse(line);
      if (msg.id !== undefined && pending.has(msg.id)) {
        pending.get(msg.id)(msg);
        pending.delete(msg.id);
      }
    } catch {}
  });

  const rpc = (id, method, params = {}) => new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`Timeout waiting for ${method}`)), 5000);
    pending.set(id, (msg) => { clearTimeout(timer); resolve(msg); });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
  });

  let failed = 0;
  console.log('\n=== SUITE 5: MCP JSON-RPC SMOKE TEST ===');
  try {
    const initRes = await rpc(1, 'initialize', { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'smoke-test', version: '1.0' } });
    assert.equal(initRes.result?.serverInfo?.name, 'sdd-brain');
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
    console.log('[PASS] S5.01: MCP initialize handshake OK');

    const listRes = await rpc(2, 'tools/list');
    const names = (listRes.result?.tools || []).map(t => t.name).sort();
    assert.deepEqual(names, [...expectedTools].sort(), `Expected 7 tools, got: ${names.join(', ')}`);
    console.log(`[PASS] S5.02: MCP tools/list returned exact 7 tools (${names.join(', ')})`);

    const callRes = await rpc(3, 'tools/call', { name: 'sdd_get_context', arguments: { featureOrDomain: 'SAMPLE-001' } });
    const parsed = JSON.parse(callRes.result?.content?.[0]?.text || '{}');
    assert.equal(parsed.freshness?.alwaysLatest, true);
    console.log('[PASS] S5.03: MCP tools/call sdd_get_context returned fresh JSON payload');
  } catch (err) {
    failed++;
    console.log(`[FAIL] S5: MCP smoke test failed -> ${err.message}`);
  } finally {
    rl.close();
    child.stdin.end();
    child.kill('SIGTERM');
    fs.rmSync(tmpWs, { recursive: true, force: true });
  }
  return failed;
}

// ===========================================================================
// SUITE 6: LIVE WORKSPACE HEALTH CHECKS
// ===========================================================================
function runWorkspaceHealthTests() {
  const checks = [];
  const ok = (name, detail = '') => checks.push({ status: 'PASS', name, detail });
  const fail = (name, detail = '') => checks.push({ status: 'FAIL', name, detail });

  // Global gitignore
  const ignoreFile = sh('git config --global core.excludesfile')?.replace(/^~/, os.homedir());
  if (ignoreFile && fs.existsSync(ignoreFile) && fs.readFileSync(ignoreFile, 'utf8').includes('.codegraph/')) {
    ok('S6.01: Global Gitignore', `Covers .codegraph/ (${ignoreFile})`);
  } else {
    fail('S6.01: Global Gitignore', 'Missing .codegraph/ entry in core.excludesfile');
  }

  // Clean sibling repos
  const repos = discoverRepos();
  const leakRx = /(?:^|\/)(?:\.codegraph|graphify-out|\.kiro)\//;
  const leaked = repos.filter(r => {
    const tracked = sh('git ls-files', path.join(WORKSPACE_ROOT, r)) || '';
    return tracked.split(/\r?\n/).some(line => leakRx.test(line));
  });
  if (leaked.length === 0) ok('S6.02: Clean Sibling Repos', `${repos.length} sibling repo(s) clean`);
  else fail('S6.02: Clean Sibling Repos', `Tracked AI artifacts in: ${leaked.join(', ')}`);

  // Steering YAML & token budget (always <= 2000, domain <= 1200)
  let steeringErr = null;
  let alwaysTokens = 0;
  if (fs.existsSync(STEERING_DIR)) {
    for (const f of fs.readdirSync(STEERING_DIR).filter(n => n.endsWith('.md'))) {
      const raw = fs.readFileSync(path.join(STEERING_DIR, f), 'utf8');
      const fm = parseFrontmatter(raw);
      if (!fm.inclusion) { steeringErr = `${f} missing frontmatter inclusion`; break; }
      const tokens = Math.ceil(raw.length / 3.8);
      if (fm.inclusion === 'always') alwaysTokens += tokens;
    }
  }
  if (!steeringErr && alwaysTokens <= 2000) ok('S6.03: Steering YAML & Token Budget', `inclusion:always total ~${alwaysTokens} tokens (<=2000)`);
  else fail('S6.03: Steering YAML & Token Budget', steeringErr || `always tokens ${alwaysTokens} exceeds 2000`);

  // <100ms freshness probe
  const probeFile = path.join(SDD_DIR, '.freshness-probe.md');
  try {
    syncAll({ rebuildGraphify: false });
    const tWait = Date.now();
    while (Date.now() - tWait < 12) {}
    fs.writeFileSync(probeFile, '# Probe\n');
    const t0 = Date.now();
    const probe = checkStaleness();
    const elapsed = Date.now() - t0;
    if (probe.stale && probe.reasons.some(r => r.includes('.freshness-probe.md')) && elapsed < 100) {
      ok('S6.04: Real-Time Freshness Barrier', `Detected edit in ${elapsed}ms (<100ms)`);
    } else {
      fail('S6.04: Real-Time Freshness Barrier', `stale=${probe.stale}, elapsed=${elapsed}ms`);
    }
  } finally {
    if (fs.existsSync(probeFile)) fs.unlinkSync(probeFile);
    syncAll({ rebuildGraphify: false });
  }

  // Sample / Live feature gate check (portable across template ai-sdlc and live project hubs)
  const sampleState = syncAll({ rebuildGraphify: false });
  const sample = sampleState.features['SAMPLE-001-fx-quote-lock'];
  if (sample) {
    if (sample.readyForCode && sampleState.piiAlerts.length === 0) {
      ok('S6.05: Sample Feature Gate (SAMPLE-001)', `READY (Blockers:${sample.gapSummary.blockers}, Highs:${sample.gapSummary.highs})`);
    } else {
      fail('S6.05: Sample Feature Gate (SAMPLE-001)', JSON.stringify(sample.gaps));
    }
  } else {
    const allFeats = Object.values(sampleState.features || {});
    const readyCount = allFeats.filter(f => f.readyForCode).length;
    if (allFeats.length > 0 && readyCount >= 1 && sampleState.piiAlerts.length === 0) {
      ok('S6.05: Live Feature Gate', `${readyCount}/${allFeats.length} ready, 0 PII alerts`);
    } else {
      fail('S6.05: Live Feature Gate', `features=${allFeats.length}, ready=${readyCount}, pii=${sampleState.piiAlerts.length}`);
    }
  }

  // Kiro MCP Dual-Server Hygiene check (no colliding graphify/gitnexus/serena MCP)
  const mcpPath = path.join(os.homedir(), '.kiro/settings/mcp.json');
  if (!fs.existsSync(mcpPath)) {
    ok('S6.06: Kiro MCP Dual-Server Hygiene', 'mcp.json not installed yet');
  } else {
    try {
      const mcp = JSON.parse(fs.readFileSync(mcpPath, 'utf8'));
      const servers = Object.keys(mcp.mcpServers || {});
      const hasCg = servers.some(s => /codegraph/i.test(s));
      const hasSdd = servers.some(s => /sdd-brain/i.test(s));
      const collisions = servers.filter(s => /(graphify|gitnexus|serena|ast-grep)/i.test(s));
      if (hasCg && hasSdd && collisions.length === 0) {
        ok('S6.06: Kiro MCP Dual-Server Hygiene', `Dual MCP clean (${servers.join(', ')})`);
      } else {
        const problems = [];
        if (!hasCg) problems.push('missing codegraph');
        if (!hasSdd) problems.push('missing sdd-brain');
        if (collisions.length > 0) problems.push(`colliding MCP(s): ${collisions.join(', ')}`);
        fail('S6.06: Kiro MCP Dual-Server Hygiene', problems.join('; '));
      }
    } catch (err) {
      fail('S6.06: Kiro MCP Dual-Server Hygiene', `Invalid JSON in ${mcpPath}: ${err.message}`);
    }
  }

  console.log('\n=== SUITE 6: LIVE WORKSPACE HEALTH CHECKS ===');
  for (const c of checks) console.log(`[${c.status}] ${c.name} — ${c.detail}`);
  return checks.filter(c => c.status === 'FAIL').length;
}

// ===========================================================================
// PRE-CODE READINESS GATE
// ===========================================================================
function runPreCodeGate(featureId) {
  const state = syncAll({ rebuildGraphify: false, autoInitCodegraph: false });
  if (state.piiAlerts.length > 0) {
    console.error('[GATE BLOCKED] PII/Secret detected:', state.piiAlerts);
    process.exit(1);
  }

  const q = (featureId || '').toLowerCase();
  const targets = q
    ? Object.values(state.features).filter(f => f.id.toLowerCase() === q || f.id.toLowerCase().includes(q))
    : Object.values(state.features);

  if (targets.length === 0) {
    console.error(`[GATE ERROR] Feature "${featureId || '*'}" not found in sdd/.`);
    process.exit(1);
  }

  let blocked = false;
  let hasLldBlock = false;
  console.log('\n=== PRE-CODE READINESS GATE ===');
  for (const f of targets) {
    console.log(`[${f.readyForCode ? 'PASS' : 'BLOCKED'}] ${f.id} | BRD->FSD:${f.coverage.brdToFsdPct ?? '—'}% | FSD->LLD:${f.coverage.fsdToLldPct ?? '—'}% | LLD:~${f.lldQuality?.totalTokens ?? 0}t | Blockers:${f.gapSummary.blockers} | Highs:${f.gapSummary.highs} | Warns:${f.gapSummary.warns ?? 0}`);
    const warns = f.gaps.filter(x => x.severity === 'WARN');
    for (const w of warns) {
      console.log(`   - [WARN | ${w.type}] ${w.id}: ${w.detail}`);
    }
    if (!f.readyForCode) {
      blocked = true;
      for (const g of f.gaps.filter(x => x.severity === 'BLOCKER' || x.severity === 'HIGH')) {
        if (String(g.type || '').startsWith('LLD_')) hasLldBlock = true;
        console.log(`   - [${g.severity} | ${g.type}] ${g.id}: ${g.detail}`);
      }
    }
  }

  if (blocked) {
    console.log('\n=> Action: Run @sdd-gap-closer.md in Kiro to resolve gaps before generating code.');
    if (hasLldBlock) {
      console.log('=> LLD Quality Action: Apply the 4-question Anti-Slop pass, remove pseudo-code/duplication, or split into lld-index.md + lld-<slice>.md.');
    }
    process.exit(1);
  }
  console.log('\n=> ALL CLEAR: Spec & LLD aligned. Safe to generate tasks/code.');
  process.exit(0);
}

// ===========================================================================
// COMMAND ROUTER
// ===========================================================================
if (cmd === 'daemon') {
  startDaemon();
} else if (cmd === 'mcp') {
  startMcpServer();
} else if (cmd === 'compile') {
  const c = compileArchitecture();
  console.log(`[sdd-brain] Compiled ${c.repos.length} blueprints & ${c.symbols.length} symbols in ${c.durationMs}ms`);
} else if (cmd === 'partition') {
  const feat = process.argv[3];
  if (!feat) {
    console.error('Usage: cli.mjs partition <FEATURE_ID>');
    process.exit(1);
  }
  console.log(JSON.stringify(partitionFeature(feat), null, 2));
} else if (cmd === 'sync') {
  if (process.argv.includes('--compile')) {
    const c = compileArchitecture();
    console.log(`[sdd-brain] Compiled ${c.repos.length} blueprints & ${c.symbols.length} symbols in ${c.durationMs}ms`);
  }
  const s = syncAll({ rebuildGraphify: process.argv.includes('--graphify'), autoInitCodegraph: process.argv.includes('--init-codegraph') });
  console.log(`[sdd-brain] Synced in ${s.durationMs}ms | Gaps:${s.traceabilityGaps.length} | Drift:${s.driftAlerts.length} | PII:${s.piiAlerts.length}`);
} else if (cmd === 'gate') {
  runPreCodeGate(process.argv[3]);
} else if (cmd === 'resume') {
  const { positional, flags } = parseFlags(process.argv.slice(3));
  const packet = resumeContext({ featureId: positional[0] });
  if (flags.json) {
    console.log(JSON.stringify(packet, null, 2));
  } else {
    const tokens = Math.ceil(JSON.stringify(packet).length / 3.8);
    console.log(`\n=== SESSION RESUME PACKET (~${tokens} tokens | ${packet.elapsedMs}ms) ===`);
    console.log(`Feature: ${packet.featureId} | Phase: ${packet.phase} | Last Saved: ${packet.lastSavedAt || 'none'}`);
    console.log(`Next Action: ${packet.nextAction}`);
    console.log(`SDD Changed Since Checkpoint: ${packet.deltaSinceLastChat.sddFilesAddedOrModified.join(', ') || 'none'}`);
    console.log(`Repos w/ New Commits: ${packet.deltaSinceLastChat.reposWithNewCommits.map(r => `${r.repo}(${r.fromHead}->${r.toHead})`).join(', ') || 'none'}`);
    console.log(`New Local Dirty Files: ${packet.deltaSinceLastChat.newLocalDirtyFiles.join(', ') || 'none'}`);
    console.log(`Gate: ${packet.deltaSinceLastChat.currentGateStatus.readyForCode ? 'PASS' : 'BLOCKED'} | B:${packet.deltaSinceLastChat.currentGateStatus.gapSummary.blockers} H:${packet.deltaSinceLastChat.currentGateStatus.gapSummary.highs} W:${packet.deltaSinceLastChat.currentGateStatus.gapSummary.warns ?? 0}`);
    if (packet.decisions.length) console.log(`Decisions: ${packet.decisions.join(' | ')}`);
    if (packet.blockers.length) console.log(`Blockers: ${packet.blockers.join(' | ')}`);
    console.log(`Open ONLY: ${packet.mustReadPointers.join(', ') || 'none'}`);
  }
} else if (cmd === 'checkpoint') {
  const { positional, flags } = parseFlags(process.argv.slice(3));
  const featId = positional[0];
  if (!featId || !flags.phase || !flags.next) {
    console.error('Usage: cli.mjs checkpoint <featureId> --phase <PHASE> --next "<action>" [--decision "<d>"] [--completed "<c>"] [--blocker "<b>"] [--pointer "<p>"] [--json]');
    process.exit(1);
  }
  const res = saveCheckpoint({
    featureId: featId,
    phase: flags.phase,
    nextAction: flags.next,
    completed: asFlagList(flags.completed),
    decisions: asFlagList(flags.decision),
    blockers: asFlagList(flags.blocker),
    pointers: asFlagList(flags.pointer)
  });
  if (flags.json) console.log(JSON.stringify(res, null, 2));
  else console.log(`[CHECKPOINT SAVED] ${res.featureId} (${res.phase}) -> ${res.checkpointFile} | handoff ~${res.handoffTokens}t`);
} else if (cmd === 'sync-to') {
  const { positional, flags } = parseFlags(process.argv.slice(3));
  const target = positional[0];
  if (!target) {
    console.error('Usage: cli.mjs sync-to <target-hub-dir> [--dry-run] [--json]');
    process.exit(1);
  }
  const manifest = syncHub({ targetHubDir: target, dryRun: Boolean(flags['dry-run']) });
  if (flags.json) {
    console.log(JSON.stringify(manifest, null, 2));
  } else {
    console.log(`\n=== SAFE HUB SYNC v${manifest.version}${manifest.dryRun ? ' (DRY-RUN)' : ''} ===`);
    console.log(`Target: ${path.resolve(target)}`);
    console.log(`Synced: ${manifest.syncedFiles.length} | Unchanged: ${manifest.unchangedFiles.length} | Backed up: ${manifest.backedUpFiles.length}`);
    console.log(`Preserved project files verified (SHA-256): ${manifest.preservedFilesVerified} (OK=${manifest.preservedIntegrityOk})`);
    if (manifest.mcpCheck) console.log(`MCP check: ${manifest.mcpCheck.status} | pointsToTargetHub=${manifest.mcpCheck.pointsToTargetHub} | collisions=${manifest.mcpCheck.collisions.length}`);
    if (manifest.daemonStatus) console.log(`Daemon: active=${manifest.daemonStatus.active} restarted=${manifest.daemonStatus.restarted}`);
  }
} else if (cmd === 'lint-lld') {
  const { positional, flags } = parseFlags(process.argv.slice(3));
  const lldPath = positional[0];
  if (!lldPath || !fs.existsSync(lldPath)) {
    console.error('Usage: cli.mjs lint-lld <lldPath> [--fsd <fsdPath>] [--max-tokens <N>] [--max-code-lines <N>] [--json]');
    process.exit(1);
  }
  const opts = {};
  if (flags.fsd) opts.fsdPath = flags.fsd;
  if (flags['max-tokens']) opts.maxTokens = Number(flags['max-tokens']);
  if (flags['max-code-lines']) opts.maxCodeBlockLines = Number(flags['max-code-lines']);
  const res = lintLldQuality(lldPath, opts);
  if (flags.json) {
    console.log(JSON.stringify(res, null, 2));
  } else {
    console.log(`\n=== ZERO-SLOP LLD LINTER ===`);
    console.log(`[${res.passed ? 'PASS' : 'BLOCKED'}] ${lldPath} | ~${res.tokens} tokens | Findings: ${res.findings.length}`);
    for (const f of res.findings) {
      console.log(`   - [${f.severity} | ${f.type}] ${f.detail}`);
    }
  }
  process.exit(res.passed ? 0 : 1);
} else if (cmd === 'verify-diff') {
  const feat = process.argv[3] && !process.argv[3].startsWith('--') ? process.argv[3] : '';
  const allowNoTests = process.argv.includes('--allow-no-tests');
  const strict = process.argv.includes('--strict');
  const res = verifyDiff(feat, { allowNoTests, strict });
  console.log(`\n=== POST-CODEGEN DIFF VERIFIER${feat ? ` (${feat})` : ''} ===`);
  console.log(`Dirty repos: ${res.dirtyRepos.map(r => `${r.repo}(${r.files.length})`).join(', ') || 'none'}`);
  for (const w of res.warns) {
    if (w.layer === 'AST_GREP') console.log(`[AST-GREP | WARN] ${w.ruleId} at ${w.repo}/${w.file} — ${w.detail}`);
    else console.log(`[WARN | ${w.layer}] ${w.repo}/${w.file}: ${w.detail}`);
  }
  for (const f of res.fails) {
    if (f.layer === 'AST_GREP') console.log(`[AST-GREP | ERROR] ${f.ruleId} at ${f.repo}/${f.file} — ${f.detail}`);
    else console.log(`[FAIL | ${f.layer}] ${f.repo}/${f.file}: ${f.detail}`);
  }
  if (res.passed) {
    console.log(`[PASS] 0 violations (${res.warns.length} warning(s)). Safe for PR review.`);
    process.exit(0);
  }
  console.log(`[BLOCKED] ${res.fails.length} violation(s) found. Fix before committing/PR.`);
  process.exit(1);
} else if (cmd === 'add-repo') {
  const { positional, flags } = parseFlags(process.argv.slice(3));
  const mgr = createRepoManager();
  try {
    const res = mgr.addRepo({
      source: positional[0],
      name: flags.name,
      branch: flags.branch,
      workspace: flags.workspace,
      skipExternalTools: Boolean(flags['skip-tools'])
    });
    console.log(`\n=== ADD-REPO SUCCESS: ${res.repoName} ===`);
    res.steps.forEach(s => console.log(`  [OK] ${s}`));
    if (!res.gitClean) console.warn('  [WARN] Working tree is not clean — check ~/.gitignore_global.');
  } catch (err) {
    console.error(`[add-repo ERROR] ${err.message}`);
    process.exit(1);
  }
} else if (cmd === 'remove-repo') {
  const { positional, flags } = parseFlags(process.argv.slice(3));
  const mgr = createRepoManager();
  try {
    const res = mgr.removeRepo({
      repoName: positional[0],
      workspace: flags.workspace,
      purge: Boolean(flags.delete || flags.purge),
      force: Boolean(flags.force),
      skipExternalTools: Boolean(flags['skip-tools'])
    });
    console.log(`\n=== REMOVE-REPO SUCCESS: ${res.repoName} ===`);
    res.steps.forEach(s => console.log(`  [OK] ${s}`));
  } catch (err) {
    console.error(`[remove-repo ERROR] ${err.message}`);
    process.exit(1);
  }
} else if (cmd === 'init-schema') {
  const { flags } = parseFlags(process.argv.slice(3));
  const report = initSchema({
    hubDir: HUB_DIR,
    workspaceRoot: WORKSPACE_ROOT,
    dryRun: Boolean(flags['dry-run']),
    force: Boolean(flags.force),
    strict: Boolean(flags.strict)
  });
  if (flags.json) console.log(JSON.stringify(report, null, 2));
  else process.stdout.write(formatInitSchemaReport(report));
} else if (cmd === 'test') {
  const astGrepFails = runAstGrepRuleSelfTests();
  const unitFails = runIsolatedUnitTests();
  const dialectFails = runSchemaAdapterMultiDialectTests();
  const initFails = runInitSchemaUnitTests();
  const repoMgrFails = runRepoManagerUnitTests();
  const lldQualityFails = runLldQualityLinterUnitTests();
  const continuityFails = await runCrossChatContinuityTests();
  const safeSyncFails = runSafeSyncUnitTests();
  const mcpFails = await runMcpSmokeTest();
  const liveFails = process.argv.includes('--unit-only') ? 0 : runWorkspaceHealthTests();
  const totalFails = astGrepFails + unitFails + dialectFails + initFails + repoMgrFails + lldQualityFails + continuityFails + safeSyncFails + mcpFails + liveFails;
  console.log(`\n[SUMMARY] Failed checks: ${totalFails}`);
  process.exit(totalFails > 0 ? 1 : 0);
} else if (cmd === 'status') {
  const s = syncAll({ rebuildGraphify: false });
  console.log(JSON.stringify({
    hubDir: HUB_DIR,
    workspaceRoot: WORKSPACE_ROOT,
    syncedAt: s.lastSyncIso,
    repos: Object.keys(s.repos).length,
    features: Object.fromEntries(Object.entries(s.features).map(([k, f]) => [k, { readyForCode: f.readyForCode, gaps: f.gapSummary }])),
    piiAlerts: s.piiAlerts.length
  }, null, 2));
} else {
  console.error(`Unknown command: ${cmd}\nUsage: cli.mjs <daemon|mcp|compile|partition <featureId>|sync [--graphify] [--compile]|sync-to <target-hub-dir> [--dry-run] [--json]|resume [featureId] [--json]|checkpoint <featureId> --phase <PHASE> --next "<action>"|init-schema [--dry-run] [--force] [--strict] [--json]|gate [featureId]|lint-lld <lldPath> [--fsd <fsdPath>] [--max-tokens <N>] [--max-code-lines <N>] [--json]|verify-diff [featureId] [--strict] [--allow-no-tests]|add-repo <url|name> [--workspace <domain>] [--branch <branch>] [--name <name>] [--skip-tools]|remove-repo <name> [--workspace <domain>] [--delete] [--force] [--skip-tools]|test [--unit-only]|status>`);
  process.exit(1);
}
