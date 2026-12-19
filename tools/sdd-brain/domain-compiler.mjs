// tools/sdd-brain/domain-compiler.mjs
// v5+ 0-Token Domain Blueprints, Repo DNA Extractor, Warm Archive & Feature Partitioner
// Zero external dependencies (Node.js 20+ pure ESM)
import fs from 'node:fs';
import path from 'node:path';
import {
  HUB_DIR, WORKSPACE_ROOT, SDD_DIR, MEMORY_DIR, STATE_FILE, IGNORE_DIRS,
  atomicWrite, sh
} from './sdd-engine.mjs';
import { discoverSddDocuments, loadSchemaConfig } from './schema-adapter.mjs';

export const GENERATED_DIR = path.join(SDD_DIR, 'domains/_generated');
export const ARCHIVED_DIR = path.join(SDD_DIR, 'domains/_archived');
export const FINGERPRINTS_FILE = path.join(MEMORY_DIR, 'code-fingerprints.json');
export const ONTOLOGY_FILE = path.join(SDD_DIR, 'ontology.json');

function makeIgnoreSet(sddDir) {
  const set = new Set(IGNORE_DIRS);
  if (sddDir) set.add(path.basename(path.dirname(sddDir)));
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

function discoverReposIn(workspaceRoot, ignoreSet) {
  if (!fs.existsSync(workspaceRoot)) return [];
  return fs.readdirSync(workspaceRoot, { withFileTypes: true })
    .filter(d => d.isDirectory() && !ignoreSet.has(d.name) && fs.existsSync(path.join(workspaceRoot, d.name, '.git')))
    .map(d => d.name)
    .sort();
}

function normalizeText(str = '') {
  return str
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd').replace(/Đ/g, 'D')
    .toLowerCase();
}

function tokenizeCodeName(name = '') {
  return name
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .replace(/[_\-./]+/g, ' ')
    .toLowerCase()
    .split(/\s+/)
    .filter(t => t.length >= 2 && !['java', 'ts', 'service', 'impl', 'controller', 'component', 'module', 'dto', 'entity'].includes(t));
}

function resolveFeatureReqDir(sddDir, featureId) {
  const reqRoot = path.join(sddDir, 'requirements');
  if (!fs.existsSync(reqRoot)) return { resolvedId: featureId, dir: path.join(reqRoot, featureId) };

  const exact = path.join(reqRoot, featureId);
  if (fs.existsSync(exact) && fs.statSync(exact).isDirectory()) {
    return { resolvedId: featureId, dir: exact };
  }

  const q = featureId.toLowerCase();
  const candidates = fs.readdirSync(reqRoot, { withFileTypes: true })
    .filter(d => d.isDirectory() && (d.name.toLowerCase() === q || d.name.toLowerCase().includes(q)))
    .map(d => d.name)
    .sort();

  if (candidates.length > 0) {
    return { resolvedId: candidates[0], dir: path.join(reqRoot, candidates[0]) };
  }
  return { resolvedId: featureId, dir: exact };
}

function extractJavaDna(repoDir, javaFiles, testFiles) {
  const pomPath = path.join(repoDir, 'pom.xml');
  const gradlePath = path.join(repoDir, 'build.gradle');
  let javaVer = 'unknown';
  let bootVer = 'unknown';
  let hasMapStruct = false;
  let hasLombok = false;
  let hasJunit5 = false;
  let hasMockito = false;

  if (fs.existsSync(pomPath)) {
    const pom = fs.readFileSync(pomPath, 'utf8');
    javaVer = pom.match(/<java\.version>([^<]+)<\/java\.version>/)?.[1] || 'unknown';
    bootVer = pom.match(/<spring-boot\.version>([^<]+)<\/spring-boot\.version>/)?.[1]
      || pom.match(/spring-boot-starter-parent[\s\S]*?<version>([^<]+)<\/version>/)?.[1]
      || 'unknown';
    hasMapStruct = /mapstruct/i.test(pom);
    hasLombok = /lombok/i.test(pom);
    hasJunit5 = /junit-jupiter|spring-boot-starter-test/i.test(pom);
    hasMockito = /mockito|spring-boot-starter-test/i.test(pom);
  } else if (fs.existsSync(gradlePath)) {
    const gr = fs.readFileSync(gradlePath, 'utf8');
    javaVer = gr.match(/JavaLanguageVersion\.of\((\d+)\)|sourceCompatibility\s*=\s*['"]?(\d+)/)?.slice(1).find(Boolean) || 'unknown';
    bootVer = gr.match(/org\.springframework\.boot['"]\s+version\s+['"]([^'"]+)['"]/)?.[1] || 'unknown';
    hasMapStruct = /mapstruct/i.test(gr);
    hasLombok = /lombok/i.test(gr);
    hasJunit5 = /junit-jupiter|spring-boot-starter-test/i.test(gr);
    hasMockito = /mockito|spring-boot-starter-test/i.test(gr);
  }

  let usesRecord = false;
  let usesBuilder = false;
  let usesQualifier = false;
  let usesSlf4j = false;
  let usesProblemDetail = false;
  let usesManualMapper = false;
  const layers = new Set();

  for (const f of javaFiles) {
    const src = fs.readFileSync(f, 'utf8');
    if (/\bpublic\s+record\s+\w+/.test(src)) usesRecord = true;
    if (/@(Builder|Value|Data)\b/.test(src)) usesBuilder = true;
    if (/@(Qualifier|Profile)\b/.test(src)) usesQualifier = true;
    if (/@Slf4j\b|LoggerFactory\.getLogger/.test(src)) usesSlf4j = true;
    if (/ProblemDetail/.test(src)) usesProblemDetail = true;
    if (/\bprivate\s+\w+\s+to\w+Response\s*\(/.test(src)) usesManualMapper = true;
    const rel = path.relative(repoDir, f).replace(/\\/g, '/');
    const dirPart = rel.match(/src\/main\/java\/(?:com|org|vn|io)\/[^/]+\/[^/]+\/([^/]+)\//)?.[1];
    if (dirPart) layers.add(dirPart);
  }

  const dtoStyle = usesRecord ? 'Java `record`' : (usesBuilder ? 'Lombok `@Builder/@Value/@Data`' : 'Plain Java POJO');
  const mapperStyle = hasMapStruct ? 'MapStruct' : (usesManualMapper ? 'Manual `to*Response()` helpers' : 'Inline DTO mapping');
  const diStyle = usesQualifier ? 'Constructor DI + `@Qualifier`/`@Profile`' : 'Constructor DI';
  const errStyle = usesProblemDetail ? 'RFC 7807 `ProblemDetail`' : 'Standard Spring Exceptions (`IllegalStateException` / `SecurityException`)';
  const logStyle = usesSlf4j ? '`@Slf4j` / SLF4J (zero PII)' : 'No SLF4J detected (prefer SLF4J + zero PII)';
  const testStyle = hasJunit5 ? `JUnit 5${hasMockito ? ' + Mockito' : ''} (${testFiles.length} test files)` : `Plain Java test classes (${testFiles.length} test files)`;

  return [
    '## Spring Boot / Java DNA',
    `- **Runtime:** Java \`${javaVer}\` | Spring Boot \`${bootVer}\``,
    `- **DTO Style:** ${dtoStyle}`,
    `- **Mapper Style:** ${mapperStyle}`,
    `- **Package Layers:** ${layers.size ? [...layers].sort().map(l => `\`${l}\``).join(', ') : 'flat'}`,
    `- **DI Convention:** ${diStyle}`,
    `- **Exception Style:** ${errStyle}`,
    `- **Logging Convention:** ${logStyle}`,
    `- **Test Stack:** ${testStyle}`
  ];
}

function extractAngularDna(repoDir, tsFiles, specFiles) {
  const pkgPath = path.join(repoDir, 'package.json');
  let ngVer = 'unknown';
  let tsVer = 'unknown';
  if (fs.existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
      const deps = { ...pkg.dependencies, ...pkg.devDependencies };
      ngVer = deps['@angular/core'] || 'unknown';
      tsVer = deps.typescript || 'unknown';
    } catch {}
  }

  let usesStandalone = false;
  let usesSignals = false;
  let usesOnPush = false;
  let usesInjectFn = false;
  let usesHttpTransport = false;
  let usesBehaviorSubject = false;
  let usesStoreClass = false;
  const prefixes = new Set();

  for (const f of tsFiles) {
    const src = fs.readFileSync(f, 'utf8');
    if (/standalone\s*:\s*true/.test(src)) usesStandalone = true;
    if (/\bsignal\s*[<(]|\bcomputed\s*\(/.test(src)) usesSignals = true;
    if (/ChangeDetectionStrategy\.OnPush/.test(src)) usesOnPush = true;
    if (/\binject\s*\(/.test(src)) usesInjectFn = true;
    if (/HttpTransport|ApiGatewayInterceptor/.test(src)) usesHttpTransport = true;
    if (/BehaviorSubject/.test(src)) usesBehaviorSubject = true;
    if (/export\s+class\s+\w+Store\b/.test(src)) usesStoreClass = true;
    const sel = src.match(/selector\s*:\s*['"]([a-z0-9]+)-/)?.[1];
    if (sel) prefixes.add(`${sel}-`);
  }

  const compStyle = [
    usesStandalone ? 'Standalone' : 'Class-based / Module-ready',
    usesOnPush ? 'OnPush' : null,
    usesSignals ? 'Signals (`signal()`/`computed()`)' : (usesBehaviorSubject ? 'RxJS `BehaviorSubject`' : null)
  ].filter(Boolean).join(' + ');
  const diStyle = usesInjectFn ? '`inject()` functional DI' : 'Constructor DI';
  const httpStyle = usesHttpTransport ? 'Shared `HttpTransport` / `ApiGatewayInterceptor`' : 'Angular `HttpClient`';
  const stateStyle = usesStoreClass ? 'Singleton `*Store` (`SessionStore`)' : (usesSignals ? 'Signals state' : (usesBehaviorSubject ? 'RxJS Service state' : 'Local component/service state'));

  return [
    '## Angular / TypeScript MFE DNA',
    `- **Versions:** Angular \`${ngVer}\` | TypeScript \`${tsVer}\``,
    `- **Component Style:** ${compStyle}`,
    `- **DI Convention:** ${diStyle}`,
    `- **HTTP Boundary:** ${httpStyle}`,
    `- **State Management:** ${stateStyle}`,
    `- **Selector Prefix:** ${prefixes.size ? [...prefixes].map(p => `\`${p}\``).join(', ') : 'none'}`,
    `- **Test Files:** ${specFiles.length} spec file(s)`
  ];
}

// ---------------------------------------------------------------------------
// 1. Compile Domain Blueprints + Repo DNA + Shared Primitives (with Warm Archive)
// ---------------------------------------------------------------------------
export function compileArchitecture(overrides = {}) {
  const started = Date.now();
  const workspaceRoot = overrides.workspaceRoot || WORKSPACE_ROOT;
  const sddDir = overrides.sddDir || SDD_DIR;
  const memoryDir = overrides.memoryDir || MEMORY_DIR;
  const stateFile = overrides.stateFile || STATE_FILE;
  const generatedDir = path.join(sddDir, 'domains/_generated');
  const archivedDir = path.join(sddDir, 'domains/_archived');
  const fingerprintsFile = path.join(memoryDir, 'code-fingerprints.json');
  const ignoreSet = makeIgnoreSet(sddDir);

  let prevRegistry = {};
  if (fs.existsSync(stateFile)) {
    try { prevRegistry = JSON.parse(fs.readFileSync(stateFile, 'utf8')).repoRegistry || {}; } catch {}
  }

  const repos = discoverReposIn(workspaceRoot, ignoreSet);
  const activeSet = new Set(repos);
  const repoBlueprints = [];
  const warmRestored = [];
  const sharedPrimitives = {
    javaAnnotations: [],
    javaBaseClasses: [],
    javaSharedServices: [],
    angularSharedServices: [],
    angularSharedUi: []
  };
  const symbolsIndex = [];

  fs.mkdirSync(generatedDir, { recursive: true });
  fs.mkdirSync(archivedDir, { recursive: true });
  fs.mkdirSync(memoryDir, { recursive: true });

  // Archive orphaned blueprints/DNA for detached repos
  for (const file of fs.readdirSync(generatedDir)) {
    const match = file.match(/^(.+)\.(blueprint|dna)\.md$/);
    if (match && !activeSet.has(match[1])) {
      fs.renameSync(path.join(generatedDir, file), path.join(archivedDir, file));
    }
  }

  for (const repo of repos) {
    const repoDir = path.join(workspaceRoot, repo);
    const currentHead = sh('git rev-parse --short HEAD', repoDir) || 'unknown';
    const prevEntry = prevRegistry[repo];
    const archBp = path.join(archivedDir, `${repo}.blueprint.md`);
    const archDna = path.join(archivedDir, `${repo}.dna.md`);
    const genBp = path.join(generatedDir, `${repo}.blueprint.md`);
    const genDna = path.join(generatedDir, `${repo}.dna.md`);

    const canWarmRestore =
      prevEntry?.status === 'DETACHED' &&
      prevEntry?.lastHead === currentHead &&
      currentHead !== 'unknown' &&
      fs.existsSync(path.join(repoDir, '.codegraph')) &&
      fs.existsSync(archBp) &&
      fs.existsSync(archDna);

    if (canWarmRestore) {
      fs.renameSync(archBp, genBp);
      fs.renameSync(archDna, genDna);
      warmRestored.push(repo);
    }

    const isSharedRepo = /(common|shared|core-lib|shell|design-system|platform)/i.test(repo);
    const bp = {
      repo,
      stack: [],
      controllers: [],
      services: [],
      entities: [],
      enums: [],
      kafkaTopics: new Set(),
      mfeExposes: [],
      mfeRoutes: []
    };

    const javaFiles = walk(repoDir, (n, full) => n.endsWith('.java') && !full.includes('/test/'), ignoreSet);
    const javaTestFiles = walk(repoDir, (n, full) => n.endsWith('.java') && full.includes('/test/'), ignoreSet);
    if (javaFiles.length > 0) bp.stack.push('Spring Boot');

    for (const file of javaFiles) {
      const content = fs.readFileSync(file, 'utf8');
      const rel = path.relative(repoDir, file);
      const name = path.basename(file, '.java');
      const isSharedFile = isSharedRepo || /\/(common|shared|base|core|security|aspect|annotation)\//i.test(rel);

      if (/(?:^|\s)@interface\s+\w+/.test(content)) {
        sharedPrimitives.javaAnnotations.push({ repo, name, file: rel });
      }
      if (/\babstract\s+class\s+\w+/.test(content) && (isSharedFile || /^Base|^Abstract/.test(name))) {
        sharedPrimitives.javaBaseClasses.push({ repo, name, file: rel });
      }
      if (/@(?:Rest)?Controller\b/.test(content)) {
        const base = content.match(/@RequestMapping\s*\(\s*(?:value\s*=\s*|path\s*=\s*)?["']([^"']+)["']/)?.[1] || '/';
        bp.controllers.push({ name, basePath: base, file: rel });
        symbolsIndex.push({ repo, kind: 'CONTROLLER', name, file: rel, detail: base, tokens: [...tokenizeCodeName(name), ...tokenizeCodeName(base)] });
      }
      if (/@(?:Service|Component)\b/.test(content) && !/@(?:Rest)?Controller\b/.test(content)) {
        bp.services.push({ name, file: rel });
        if (isSharedFile) sharedPrimitives.javaSharedServices.push({ repo, name, file: rel });
        symbolsIndex.push({ repo, kind: 'SERVICE', name, file: rel, detail: '', tokens: tokenizeCodeName(name) });
      }
      if (/@Entity\b/.test(content)) {
        const table = content.match(/@Table\s*\([^)]*name\s*=\s*["']([^"']+)["']/)?.[1] || name;
        bp.entities.push({ name, table, file: rel });
        symbolsIndex.push({ repo, kind: 'ENTITY', name, file: rel, detail: `table:${table}`, tokens: [...tokenizeCodeName(name), ...tokenizeCodeName(table)] });
      }
      if (/\benum\s+\w+/.test(content)) {
        const body = content.match(/\benum\s+\w+[^{]*\{([\s\S]*?)(?:;|})/)?.[1] || '';
        const values = [...body.matchAll(/\b([A-Z][A-Z0-9_]{2,})\b/g)].map(m => m[1]).slice(0, 20);
        if (values.length > 0) {
          bp.enums.push({ name, values, file: rel });
          symbolsIndex.push({
            repo, kind: 'ENUM', name, file: rel, detail: values.slice(0, 6).join(', '),
            tokens: [...tokenizeCodeName(name), ...values.flatMap(tokenizeCodeName)]
          });
        }
      }
      for (const km of content.matchAll(/(?:topics\s*=\s*\{?\s*|kafkaTemplate\.send\(\s*)["']([^"']+)["']/g)) {
        bp.kafkaTopics.add(km[1]);
      }
      for (const tm of content.matchAll(/\bTOPIC_[A-Z0-9_]+\s*=\s*["']([^"']+)["']/g)) {
        bp.kafkaTopics.add(tm[1]);
      }
    }

    const tsFiles = walk(repoDir, (n, full) => n.endsWith('.ts') && !n.endsWith('.spec.ts') && !full.includes('/test/'), ignoreSet);
    const specFiles = walk(repoDir, n => n.endsWith('.spec.ts'), ignoreSet);
    if (tsFiles.length > 0 && (fs.existsSync(path.join(repoDir, 'angular.json')) || /(mfe|shell|web|ui|portal)/i.test(repo))) {
      bp.stack.push('Angular MFE');
    }

    for (const file of tsFiles) {
      const content = fs.readFileSync(file, 'utf8');
      const rel = path.relative(repoDir, file);
      const name = path.basename(file, '.ts');
      const isSharedFile = isSharedRepo || /\/(shared|core|libs|common|ui)\//i.test(rel);

      if (/federation\.config\.ts$/.test(file)) {
        const block = content.match(/exposes\s*:\s*\{([\s\S]*?)\}/)?.[1] || '';
        for (const em of block.matchAll(/['"]([^'"]+)['"]\s*:\s*['"]([^'"]+)['"]/g)) {
          bp.mfeExposes.push({ key: em[1], entry: em[2] });
        }
      }
      if (/\.routes\.ts$/.test(file)) {
        const paths = [...content.matchAll(/path\s*:\s*['"]([^'"]+)['"]/g)].map(m => m[1]).filter(Boolean);
        if (paths.length) {
          bp.mfeRoutes.push({ file: rel, paths: paths.slice(0, 12) });
          symbolsIndex.push({ repo, kind: 'MFE_ROUTE', name, file: rel, detail: paths.slice(0, 5).join(', '), tokens: paths.flatMap(tokenizeCodeName) });
        }
      }
      const serviceMatches = [
        ...(/@Injectable\s*\(/.test(content) ? [content.match(/export\s+class\s+(\w+)/)?.[1] || name] : []),
        ...[...content.matchAll(/export\s+class\s+(\w+(?:Service|Store|Interceptor|Guard))\b/g)].map(m => m[1])
      ];
      for (const cls of new Set(serviceMatches.filter(Boolean))) {
        if (isSharedFile) sharedPrimitives.angularSharedServices.push({ repo, name: cls, file: rel });
        symbolsIndex.push({ repo, kind: 'NG_SERVICE', name: cls, file: rel, detail: '', tokens: tokenizeCodeName(cls) });
      }
      const isNgUiDecorator = /@(Component|Directive|Pipe)\s*\(/.test(content);
      const uiMatches = [
        ...(isNgUiDecorator ? [content.match(/export\s+class\s+(\w+)/)?.[1] || name] : []),
        ...[...content.matchAll(/export\s+class\s+(\w+Component)\b/g)].map(m => m[1])
      ];
      for (const cls of new Set(uiMatches.filter(Boolean))) {
        const selector = content.match(/selector\s*:\s*['"]([^'"]+)['"]/)?.[1] || '';
        if (isSharedFile) sharedPrimitives.angularSharedUi.push({ repo, name: cls, selector, file: rel });
        symbolsIndex.push({ repo, kind: 'NG_COMPONENT', name: cls, file: rel, detail: selector, tokens: tokenizeCodeName(cls) });
      }
    }

    const bpFinal = { ...bp, kafkaTopics: [...bp.kafkaTopics] };
    repoBlueprints.push(bpFinal);

    if (!canWarmRestore) {
      fs.rmSync(archBp, { force: true });
      fs.rmSync(archDna, { force: true });

      const md = [
        `# Auto-Compiled Domain Blueprint: \`${bpFinal.repo}\``,
        `> Stack: ${bpFinal.stack.join(', ') || 'Generic'} | Auto-generated 0-Token (DO NOT EDIT)`,
        '',
        ...(bpFinal.controllers.length ? [
          '## REST Entrypoints',
          ...bpFinal.controllers.slice(0, 25).map(c => `- \`${c.basePath}\` -> \`${c.name}\` (\`${c.file}\`)`),
          ''
        ] : []),
        ...(bpFinal.services.length ? [
          '## Core Services & Validators',
          ...bpFinal.services.slice(0, 30).map(s => `- \`${s.name}\` (\`${s.file}\`)`),
          ''
        ] : []),
        ...(bpFinal.mfeExposes.length || bpFinal.mfeRoutes.length ? [
          '## Angular MFE Boundaries & Routes',
          ...bpFinal.mfeExposes.map(e => `- Expose \`${e.key}\` -> \`${e.entry}\``),
          ...bpFinal.mfeRoutes.slice(0, 15).map(r => `- \`${r.file}\`: \`${r.paths.join('`, `')}\``),
          ''
        ] : []),
        ...(bpFinal.entities.length ? [
          '## Data Entities (Tables)',
          ...bpFinal.entities.slice(0, 25).map(e => `- \`${e.name}\` (table: \`${e.table}\`)`),
          ''
        ] : []),
        ...(bpFinal.enums.length ? [
          '## Domain Vocabularies (Enums / Statuses / ErrorCodes)',
          ...bpFinal.enums.slice(0, 25).map(e => `- **\`${e.name}\`**: \`${e.values.slice(0, 10).join('`, `')}\``),
          ''
        ] : []),
        ...(bpFinal.kafkaTopics.length ? [
          '## Kafka Topics',
          ...bpFinal.kafkaTopics.map(t => `- \`${t}\``),
          ''
        ] : [])
      ].join('\n');
      atomicWrite(genBp, md + '\n');

      const dnaSections = [
        `# Repo DNA: \`${repo}\``,
        `> Auto-extracted 0-Token (HEAD: \`${currentHead}\`) — Match these exact conventions when generating code.`,
        '',
        ...(javaFiles.length > 0 ? [...extractJavaDna(repoDir, javaFiles, javaTestFiles), ''] : []),
        ...(tsFiles.length > 0 ? [...extractAngularDna(repoDir, tsFiles, specFiles), ''] : [])
      ];
      atomicWrite(genDna, dnaSections.join('\n') + '\n');
    }
  }

  const primMd = [
    '# Reusable Architecture Primitives Catalog (Auto-Extracted, 0-Token)',
    '> Rule for LLD & Codegen: ALWAYS reuse these existing abstractions instead of creating duplicates.',
    '',
    '## Spring Boot Custom Annotations & Guardrails',
    ...(sharedPrimitives.javaAnnotations.length
      ? sharedPrimitives.javaAnnotations.slice(0, 30).map(x => `- \`@${x.name}\` (\`${x.repo}/${x.file}\`)`)
      : ['- _(None detected)_']),
    '',
    '## Spring Boot Base / Abstract Classes',
    ...(sharedPrimitives.javaBaseClasses.length
      ? sharedPrimitives.javaBaseClasses.slice(0, 30).map(x => `- \`${x.name}\` (\`${x.repo}/${x.file}\`)`)
      : ['- _(None detected)_']),
    '',
    '## Spring Boot Shared Services',
    ...(sharedPrimitives.javaSharedServices.length
      ? sharedPrimitives.javaSharedServices.slice(0, 30).map(x => `- \`${x.name}\` (\`${x.repo}/${x.file}\`)`)
      : ['- _(None detected)_']),
    '',
    '## Angular Shared Services (Shell / Singleton Context)',
    ...(sharedPrimitives.angularSharedServices.length
      ? sharedPrimitives.angularSharedServices.slice(0, 30).map(x => `- \`${x.name}\` (\`${x.repo}/${x.file}\`)`)
      : ['- _(None detected)_']),
    '',
    '## Angular Design System Components / Directives / Pipes',
    ...(sharedPrimitives.angularSharedUi.length
      ? sharedPrimitives.angularSharedUi.slice(0, 40).map(x => `- \`${x.name}\`${x.selector ? ` (\`${x.selector}\`)` : ''} — \`${x.repo}/${x.file}\``)
      : ['- _(None detected)_'])
  ].join('\n');
  atomicWrite(path.join(generatedDir, 'shared-primitives.md'), primMd + '\n');

  const indexPayload = {
    compiledAt: new Date().toISOString(),
    durationMs: Date.now() - started,
    repos: repoBlueprints.map(b => b.repo),
    warmRestored,
    sharedPrimitives,
    symbols: symbolsIndex
  };
  atomicWrite(fingerprintsFile, JSON.stringify(indexPayload, null, 2));
  return indexPayload;
}

// ---------------------------------------------------------------------------
// 2. Feature Partitioner (Matches raw Vietnamese/English BA FSD -> Top 1% Codebase <50ms)
// ---------------------------------------------------------------------------
export function partitionFeature(featureId, overrides = {}) {
  const started = Date.now();
  const workspaceRoot = overrides.workspaceRoot || WORKSPACE_ROOT;
  const sddDir = overrides.sddDir || SDD_DIR;
  const memoryDir = overrides.memoryDir || MEMORY_DIR;
  const stateFile = overrides.stateFile || STATE_FILE;
  const fingerprintsFile = path.join(memoryDir, 'code-fingerprints.json');
  const ontologyFile = path.join(sddDir, 'ontology.json');
  const ignoreSet = makeIgnoreSet(sddDir);

  const index = fs.existsSync(fingerprintsFile)
    ? JSON.parse(fs.readFileSync(fingerprintsFile, 'utf8'))
    : compileArchitecture({ workspaceRoot, sddDir, memoryDir, stateFile });

  const ontology = fs.existsSync(ontologyFile)
    ? JSON.parse(fs.readFileSync(ontologyFile, 'utf8'))
    : { concepts: [] };

  const { resolvedId, dir: reqDir } = resolveFeatureReqDir(sddDir, featureId);
  let reqFiles = walk(reqDir, n => n.endsWith('.md'), ignoreSet);
  if (reqFiles.length === 0) {
    const hubDir = overrides.hubDir || path.dirname(sddDir) || HUB_DIR;
    const schema = loadSchemaConfig(hubDir);
    const discovered = discoverSddDocuments({
      hubDir,
      workspaceRoot,
      config: schema,
      ignoreDirs: ignoreSet
    });
    const q = String(featureId || '').toLowerCase();
    const matched = discovered.filter(d => {
      const posix = d.absPath.split(path.sep).join('/');
      const featGuess = posix.includes('/.kiro/specs/')
        ? path.basename(path.dirname(d.absPath))
        : (posix.match(/\/openspec\/changes\/([^/]+)\//)?.[1]
          || posix.match(/\/docs\/([^/]+)/)?.[1]
          || '');
      return featGuess.toLowerCase() === q || featGuess.toLowerCase().includes(q) || d.relPath.toLowerCase().includes(q);
    });
    const reqLike = matched.filter(d => {
      const base = path.basename(d.absPath).toLowerCase();
      return d.preset === 'kiro-ears' ? base === 'requirements.md'
        : d.preset === 'openspec' ? (base === 'proposal.md' || base === 'spec.md')
          : /(brd|fsd|requirements?)/.test(base);
    });
    reqFiles = (reqLike.length ? reqLike : matched).map(d => d.absPath);
    if (reqFiles.length === 0 && fs.existsSync(stateFile)) {
      try {
        const state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
        const feat = Object.values(state.features || {}).find(f =>
          String(f.id || '').toLowerCase() === q || String(f.id || '').toLowerCase().includes(q)
        );
        if (feat?.absFiles?.length) reqFiles = feat.absFiles.filter(f => fs.existsSync(f));
        else if (feat?.files?.length) {
          reqFiles = feat.files.map(rel => {
            const hubGuess = path.join(sddDir, rel);
            if (fs.existsSync(hubGuess)) return hubGuess;
            const wsGuess = path.join(workspaceRoot, rel);
            return fs.existsSync(wsGuess) ? wsGuess : null;
          }).filter(Boolean);
        }
      } catch {}
    }
  }
  if (reqFiles.length === 0) {
    return { error: `No requirement .md files found for feature ${featureId}` };
  }

  const rawText = reqFiles.map(f => fs.readFileSync(f, 'utf8')).join('\n');
  const normText = normalizeText(rawText);
  const fsdWordSet = new Set(normText.match(/[a-z0-9_]{3,}/g) || []);

  const matchedDomains = [];
  const boostedAnchors = new Set();
  for (const concept of ontology.concepts || []) {
    const hitTerms = (concept.baTerms || []).filter(t => normText.includes(normalizeText(t)));
    if (hitTerms.length > 0) {
      matchedDomains.push({
        domain: concept.domain,
        score: hitTerms.length * 10,
        matchedBaTerms: hitTerms,
        codeAnchors: concept.codeAnchors || []
      });
      (concept.codeAnchors || []).forEach(a => boostedAnchors.add(a.toLowerCase()));
    }
  }
  matchedDomains.sort((a, b) => b.score - a.score);

  const scoredSymbols = [];
  const repoScores = new Map();

  for (const sym of index.symbols || []) {
    let score = 0;
    const symLower = sym.name.toLowerCase();
    const repoLower = sym.repo.toLowerCase();

    for (const anchor of boostedAnchors) {
      if (symLower.includes(anchor) || repoLower.includes(anchor) || (sym.detail || '').toLowerCase().includes(anchor)) {
        score += 15;
      }
    }

    const tokenHits = (sym.tokens || []).filter(t => fsdWordSet.has(t));
    score += tokenHits.length * 4;

    if (score > 0 && ['CONTROLLER', 'ENUM', 'MFE_ROUTE'].includes(sym.kind)) score += 3;

    if (score >= 8) {
      scoredSymbols.push({ ...sym, score, tokenHits: tokenHits.slice(0, 5) });
      repoScores.set(sym.repo, (repoScores.get(sym.repo) || 0) + score);
    }
  }

  scoredSymbols.sort((a, b) => b.score - a.score);

  const targetRepos = [...repoScores.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([repo, score]) => ({
      repo,
      score,
      blueprintFile: `sdd/domains/_generated/${repo}.blueprint.md`,
      dnaFile: `sdd/domains/_generated/${repo}.dna.md`
    }));

  return {
    featureId: resolvedId,
    durationMs: Date.now() - started,
    sourceDocs: reqFiles.map(f => f.startsWith(sddDir) ? path.relative(sddDir, f) : path.relative(workspaceRoot, f)),
    matchedBusinessDomains: matchedDomains,
    partitionedRepos: targetRepos,
    candidateEntrypointsAndSymbols: scoredSymbols.slice(0, 15).map(s => ({
      repo: s.repo,
      kind: s.kind,
      symbol: s.name,
      file: s.file,
      detail: s.detail,
      score: s.score
    })),
    reusableArchitectureCatalog: 'sdd/domains/_generated/shared-primitives.md',
    goldenReferencesFile: 'sdd/domains/golden-references.md',
    nextAgentInstruction:
      'Use CodeGraph MCP ONLY on the partitionedRepos and candidateEntrypointsAndSymbols above. ' +
      'Read each target repo dnaFile, shared-primitives.md, and golden-references.md before proposing any new class or component.'
  };
}
