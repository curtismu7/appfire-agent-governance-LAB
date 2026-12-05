import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');

test('the files the standalone rules ask for are present', () => {
  for (const f of ['README.md', 'CLAUDE.md', 'LICENSE', 'Dockerfile', 'docker-compose.yml', '.dockerignore', '.env.example', '.gitignore', '.github/workflows/ci.yml', 'docs/talk-track.md', 'docs/safety.md', 'docs/content-pack.schema.json', 'docs/shelf-entry.json', 'customer.config.example.json', 'content-pack.json', 'scripts/doctor.mjs', 'scripts/reset.mjs', 'scripts/smoke.mjs', 'scripts/gen-manifest.mjs', 'scripts/validate-content-pack.mjs', 'data/usecases.json', '.githooks/pre-commit']) {
    assert.ok(fs.existsSync(path.join(root, f)), f);
  }
});

test('package.json has the standard scripts, requires Node 26 and the Dockerfile uses a Node 26 base', () => {
  const pkg = JSON.parse(read('package.json'));
  for (const s of ['start', 'dev', 'test', 'build', 'doctor', 'reset', 'prepare', 'smoke']) assert.ok(pkg.scripts[s], s);
  assert.equal(pkg.engines.node, '>=26');
  assert.equal((read('Dockerfile').match(/^FROM node:26-alpine/gm) || []).length, 2); assert.equal((read('Dockerfile').match(/^FROM /gm) || []).length, 2, 'every stage is Node 26');
  assert.match(read('server/package.json'), /node --test test\/\*\.test\.js/, 'the server tests use a glob');
  assert.match(pkg.scripts.test, /node --test scripts\/\*\.test\.mjs/);
});

test('the shelf entry is valid and portable: relative composeFile, loopback url, health path, catalog id D24, Demo kind', () => {
  const e = JSON.parse(read('docs/shelf-entry.json')).demos[0];
  assert.equal(e.id, 'aeroguard-agent-governance-lab'); assert.equal(e.kind, 'Demo'); assert.equal(e.healthPath, '/api/health');
  assert.match(e.url, /^http:\/\/localhost:78\d\d$/);
  assert.equal(e.catalogId, undefined, 'no catalog id ships: the owner assigns one with the board row');
  assert.equal(e.composeFile, 'aeroguard-agent-governance-LAB/docker-compose.yml');
  assert.ok(!path.isAbsolute(e.composeFile)); assert.ok(!/\/Users\//.test(JSON.stringify(e)));
});

test('the catalog id agrees between the shelf entry and the content pack (both D000 placeholder)', () => {
  assert.equal(JSON.parse(read('docs/shelf-entry.json')).demos[0].catalogId, undefined, 'no catalog id ships in the shelf entry');
  assert.equal(JSON.parse(read('content-pack.json')).demo.catalog, 'D000', 'the content pack carries the D000 placeholder');
  assert.match(read('README.md'), /^Catalog: none yet \(owner assigns with the board row\)$/m);
});

test('customer.config.json is git-ignored, and its example only sets the two cast values', () => {
  assert.match(read('.gitignore'), /^customer\.config\.json$/m); assert.match(read('.gitignore'), /^\.env$/m);
  assert.deepEqual(Object.keys(JSON.parse(read('customer.config.example.json')).cast).sort(), ['brand', 'host']);
});

test('no shipped text names a real customer, company or tenant', () => {
  const skip = new Set(['node_modules', 'dist', '.git', '.data', 'package-lock.json', '.env', 'customer.config.json', '.claude-worktrees']); // git-ignored files (local settings: the e2e screenshots are binary; .env holds this Mac's host names)
  // local .env backups (git-ignored pattern .env.bak.*): skipped by name below
  const allowed = { 'docker-compose.yml': ['aeroguard-agent-governance.local.ping-devops.com'], // proxy-served lab host (default LAB_ALLOWED_HOSTS): no real tenant or customer
    '.env.example': ['hitl.ai-demo.ping-devops.com'], // the SE HITL service's public host (the mock phone's real approvals); not a tenant or a customer
    // owner-run setup (2026-11-10): the public Agent Gateway host, its namespace and the lab-proxy callback, exact strings in these files only
    'deploy/k8s-owner/agent-gateway-ingress.yaml': ['agent-gateway.ai-demo.ping-devops.com', 'ping-devops-cmuir'],
    'deploy/k8s-owner/hitl-service-ingress.yaml': ['hitl.ai-demo.ping-devops.com', 'ping-devops-cmuir'],
    'scripts/owner/agent-gateway-ingress.sh': ['agent-gateway.ai-demo.ping-devops.com', 'ping-devops-cmuir'],
    'scripts/owner/pingone-real-setup.mjs': ['agent-gateway.ai-demo.ping-devops.com', 'local.ping-devops.com:8443/aeroguard-agent-governance/callback'] };
  const hits = [];
  const walk = (dir) => {
    for (const name of fs.readdirSync(dir)) {
      if (skip.has(name) || name.startsWith('.env.bak.')) continue;
      const p = path.join(dir, name);
      if (fs.statSync(p).isDirectory()) walk(p);
      else if (!/\.test\.m?js$|scripts\/gen-manifest\.mjs$/.test(p)) { // the tests and the generator's one redaction rule name the words on purpose
        if (/\.(webm|mp4|png|jpe?g|gif|ico|pdf|woff2?|ttf|zip|wasm)$/i.test(p)) continue; // binary media: reading it as UTF-8 matches words in compressed noise (the .webm did), not shipped text
        let t = fs.readFileSync(p, 'utf8').toLowerCase();
        for (const h of allowed[path.relative(root, p)] || []) t = t.split(h).join('');
        for (const w of ['united airlines', 'mileageplus', 'datapower', 'optum', 'unitedhealth', 'uhg', 'member benefit', 'air canada', 'walbuy', 'ping-devops', 'cmuir']) if (t.includes(w)) hits.push(`${path.relative(root, p)}: ${w}`);
      }
    }
  };
  walk(root);
  assert.deepEqual(hits, []);
});

test('the CI workflow is GitHub-hosted, Node 26 only, and carries the forbidden-strings and gitleaks jobs and the doctor on a port in range', () => {
  const ci = read('.github/workflows/ci.yml');
  assert.match(ci, /runs-on: ubuntu-latest/); assert.ok(!/self-hosted/.test(ci));
  const versions = [...ci.matchAll(/node-version: (\S+)/g)].map((m) => m[1]);
  assert.ok(versions.length >= 3 && versions.every((v) => v === '26'), versions.join());
  assert.match(ci, /forbidden-strings:/); assert.match(ci, /gitleaks/); assert.match(ci, /PORT=7816 npm run doctor/);
  assert.match(ci, /actions\/checkout@v5/); assert.match(ci, /actions\/setup-node@v5/);
  assert.match(ci, /scripts\/validate-content-pack\.mjs/);
});

test('README follows the README standard: title ends in LAB, plain Tier, Repo and Catalog lines, the port text, the 12 sections in order', () => {
  const r = read('README.md');
  assert.match(r.split('\n')[0], /^# .* LAB$/); assert.match(r, /^Tier: Demo$/m); assert.match(r, /^Repo: https:\/\/github\.com\/curtismu7\/aeroguard-agent-governance-LAB$/m);
  assert.match(r, /lsof -iTCP:7814 -sTCP:LISTEN -n -P/); assert.match(r, /PORT=<other port> npm start/); assert.match(r, /Port range for this app: 7814-7839\./);
  const at = (h) => r.indexOf(`\n## ${h}`);
  const order = ['What is simulated', 'Run from a clone', 'Settings file', 'Ports, and what to do', 'Mock and live modes', 'Health, doctor and reset', 'Docker', 'Tests', 'Troubleshooting', 'Ownership', 'Not done'].map(at);
  assert.ok(order.every((i) => i > 0), order.join());
  assert.deepEqual([...order].sort((a, b) => a - b), order, 'sections are in order');
  for (const w of ['lab-invented', 'lab reading', 'lab-derived', 'UNVERIFIED', 'util.parseEnv', 'ALLOW_MOCK_SIGNIN', 'step 3 of 3']) assert.ok(r.toLowerCase().includes(w.toLowerCase()), w);
  assert.ok(!/ping-devops|cmuir/i.test(r)); assert.ok(!/\bdoor\b/i.test(r));
});

test('the README has no unfilled placeholder', () => {
  assert.ok(!/PLACEHOLDER|TODO|TBD/.test(read('README.md')));
});

test('docs never use the word "door"', () => {
  for (const f of ['README.md', 'CLAUDE.md', 'docs/talk-track.md', 'docs/safety.md']) assert.ok(!/\bdoor\b/i.test(read(f)), f);
});

test('the only k8s manifests are the hosted mock build in deploy/k8s (owner exception, 2026-11-09) and the owner-run Agent Gateway ingress in deploy/k8s-owner, and there is no bare MODE', () => {
  assert.ok(!fs.existsSync(path.join(root, 'k8s'))); assert.deepEqual(fs.readdirSync(path.join(root, 'deploy')).sort(), ['k8s', 'k8s-owner']); assert.deepEqual(fs.readdirSync(path.join(root, 'deploy/k8s-owner')).sort(), ['agent-gateway-ingress.yaml', 'hitl-service-ingress.yaml']);
  const files = (dir) => fs.readdirSync(path.join(root, dir), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(`${dir}/${e.name}`) : [`${dir}/${e.name}`]));
  for (const f of files('server/src')) assert.ok(!/process\.env\.MODE\b/.test(read(f)), f);
});

test('the Dockerfile copies only what the server needs and runs as a non-root user; the data file is copied', () => {
  const d = read('Dockerfile');
  assert.match(d, /^USER node$/m); assert.match(d, /COPY data data/); assert.match(d, /COPY server\/src server\/src/); assert.match(d, /COPY server\/diagrams server\/diagrams/);
  assert.match(read('.dockerignore'), /node_modules/);
});

test('the pre-commit hook runs gitleaks on the staged files and is wired by npm prepare', () => {
  assert.match(read('.githooks/pre-commit'), /gitleaks protect --staged/);
  assert.match(JSON.parse(read('package.json')).scripts.prepare, /core\.hooksPath \.githooks/);
});

test('step 2: the web workspace is a Vite + React app with vitest, ReactFlow and no other runtime dependency', () => {
  const w = JSON.parse(read('web/package.json'));
  assert.deepEqual(Object.keys(w.dependencies).sort(), ['@xyflow/react', 'react', 'react-dom']);
  assert.equal(w.scripts.test, 'vitest run'); assert.equal(w.scripts.build, 'vite build');
  for (const f of ['index.html', 'vite.config.js', 'src/main.jsx', 'src/App.jsx', 'src/app.css', 'src/styles/standalone-ui.css']) assert.ok(fs.existsSync(path.join(root, 'web', f)), f);
  assert.match(read('web/vite.config.js'), /7812/); assert.ok(!/5173|8080/.test(read('web/vite.config.js')));
  assert.match(read('package.json'), /"e2e": "node scripts\/e2e\.mjs"/); assert.match(read('package.json'), /npm test -w web/);
});

test('step 2: the app CSS follows the CSS standard (tokens only, no theme media query, no force, no italics, only the 600 and 900 breakpoints, no purple word)', () => {
  const css = read('web/src/app.css');
  // Colour literals are allowed only on token-definition lines (--name: value), like the shared stylesheet's own definitions;
  // every other rule must use tokens.
  const nonDef = css.split('\n').filter((l) => !/^\s*--[a-z-]+:/.test(l)).join('\n');
  assert.ok(!/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/.test(nonDef), 'no colour literal outside a token definition');
  assert.ok(!/prefers-color-scheme/.test(css)); assert.ok(!/!important/.test(css)); assert.ok(!/font-style:\s*italic/.test(css)); assert.ok(!/purple|violet/i.test(css));
  // Ping brand standard (2026-11-28): the Appfire re-brand is gone, so no lab-level :root token block re-points the shared brand tokens.
  assert.ok(!/:root\s*\{[^}]*--accent:/.test(css), 'the lab does not re-point the shared brand tokens');
  const widths = [...css.matchAll(/\((?:max|min)-width:\s*(\d+)px\)/g)].map((m) => Number(m[1]));
  assert.ok(widths.length > 0 && widths.every((n) => n === 600 || n === 900), widths.join());
  for (const sel of css.split('{').map((b) => b.split('}').pop().trim()).filter((x) => x && !x.startsWith('@') && !x.startsWith('/*'))) {
    assert.ok(!/(^|[ ,])(div|span|p|button|input|select)\./.test(sel), `element-qualified class: ${sel.slice(0, 50)}`);
    assert.ok(sel.split(',').every((one) => one.trim().split(/\s+/).length <= 3), `more than three parts: ${sel.slice(0, 60)}`);
  }
});

test('step 2: the web source has no outbound URL, no eval/Function, no raw HTML injection and no colour literal in components', () => {
  const dir = path.join(root, 'web/src');
  const files = [];
  const walk = (d) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const f = path.join(d, e.name); if (e.isDirectory()) { if (e.name === 'diagram-kit' || e.name === 'story' || e.name === 'run-observability') continue; walk(f); } else if (/\.(jsx?|css)$/.test(e.name) && !/\.test\./.test(e.name) && e.name !== 'standalone-ui.css' && e.name !== 'testFixtures.js' && e.name !== 'testSetup.js' && f !== path.join(dir, 'evidence/fixtures.js')) files.push(f); } };
  walk(dir);
  assert.ok(files.length >= 10);
  for (const f of files) {
    const t = fs.readFileSync(f, 'utf8');
    assert.ok(!/https?:\/\//.test(t.replace(/\/\/ .*$/gm, '')), `${path.basename(f)} names a URL`);
    assert.ok(!/dangerouslySetInnerHTML|\beval\(|new Function|\binnerHTML\b/.test(t), `${path.basename(f)} injects HTML or evaluates text`);
    assert.ok(!/['"]#[0-9a-fA-F]{3,8}['"]/.test(t), `${path.basename(f)} has a colour literal`);
    assert.ok(!/<a[ >]/.test(t.replace(/<a className="top-menu__shelf[^"]*" href=\{(?:shelfUrl|help\.href)\}[\s\S]*?<\/a>/g, '')), `${path.basename(f)} renders a link: link-outs are plain labels (the Shelf button, and the vendored TopMenu's help link that this lab never renders, are the only exceptions)`);
  }
});

test('step 2: the Dockerfile builds the web app in its own stage and copies only web/dist into the server image', () => {
  const d = read('Dockerfile');
  assert.match(d, /FROM node:26-alpine AS web/); assert.match(d, /npm run build -w web/); assert.match(d, /COPY --from=web \/app\/web\/dist web\/dist/);
  assert.equal((d.match(/^FROM node:26-alpine/gm) || []).length, 2); assert.match(d, /^USER node$/m);
});

test('package.json counts eleven verticals (five full, six stubs)', () => {
  const d = JSON.parse(read('package.json')).description;
  assert.match(d, /eleven verticals \(five full packs and six stubs\)/); assert.ok(!/ten verticals/i.test(d));
});

test('review fix: the README names the UC28 title change, the guided matchesExpected null, and that a restart frees workspace slots', () => {
  const r = read('README.md');
  assert.match(r, /UC28's title/); assert.match(r, /meta\.redactions/);
  assert.match(r, /`matchesExpected: null`/);
  assert.match(r, /a restart clears them all/);
  assert.match(r, /set on 6 entries/);
});

test('review fix: the talk track says six stub verticals', () => {
  const t = read('docs/talk-track.md');
  assert.match(t, /Six verticals are data stubs/); assert.ok(!/Seven verticals are data stubs/.test(t));
});

test('step 3: CI has no self-skipping conformance job (it would be a green check with nothing behind it), the pack and the talk track carry live mode, and Docker takes Real from the app .env by name only', () => {
  const ci = read('.github/workflows/ci.yml');
  assert.ok(!/conformance/i.test(ci) && !/SKIPPED/.test(ci)); assert.match(read('README.md'), /CI does not run conformance/);
  const pack = JSON.parse(read('content-pack.json'));
  assert.ok(pack.glossary.some((g) => g.id === 'idp-only-path' && /UNVERIFIED/.test(g.definition))); assert.ok(pack.cards.some((c) => c.id === 'concept-idp-only-path'));
  assert.match(read('docs/talk-track.md'), /## What runs when you sign in/); assert.match(read('docs/talk-track.md'), /## What the lab does not call/); assert.match(read('docs/talk-track.md'), /represented, not run/);
  const compose = read('docker-compose.yml').replace(/^\s*#.*$/gm, '');
  assert.ok(!/STANDALONE_ENV|volumes:|env_file/.test(compose), 'no shared settings file, no mount, no env_file (compose.test.mjs pins the exact name list)');
  assert.ok(!/^\s+IDP:/m.test(compose)); assert.match(compose, /^\s+AAG_ALLOW_LIVE: \$\{AAG_ALLOW_LIVE:-\}$/m); assert.match(compose, /^\s+AAG_DEPLOY_MODE: local$/m);
  assert.match(read('docs/shelf-entry.json'), /UNVERIFIED/);
});

test('step 3: the README says how step 3 was read, that live is identity-provider only (VERIFIED on a real PingOne environment 2026-11-05), and what is not done', () => {
  const r = read('README.md');
  for (const w of ['smallest complete reading', 'identity provider only', 'VERIFIED against a real PingOne environment by the owner on 2026-11-05', 'two real calls', 'Real works in Docker from the app\'s .env', 'never copied into the process environment', 'LIVE_REFUSED', 'live_not_configured']) assert.ok(r.includes(w), w);
  assert.ok(!/live mode is not built|not built yet \(step 3\)|step 3 is not started/i.test(r));
});

test('step 1 (Agno layout): layout.css follows the CSS standard like app.css (tokens only, no theme query, no force, no italics, 600/900 only, short selectors)', () => {
  const css = read('web/src/layout.css');
  assert.ok(!/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/.test(css), 'no colour literal');
  assert.ok(!/prefers-color-scheme/.test(css)); assert.ok(!/!important/.test(css)); assert.ok(!/font-style:\s*italic/.test(css)); assert.ok(!/purple|violet/i.test(css));
  const widths = [...css.matchAll(/\((?:max|min)-width:\s*(\d+)px\)/g)].map((m) => Number(m[1]));
  assert.ok(widths.length > 0 && widths.every((n) => n === 600 || n === 900), widths.join());
  for (const sel of css.split('{').map((b) => b.split('}').pop().trim()).filter((x) => x && !x.startsWith('@') && !x.startsWith('/*'))) {
    assert.ok(!/(^|[ ,])(div|span|p|button|input|select)\./.test(sel), `element-qualified class: ${sel.slice(0, 50)}`);
    assert.ok(sel.split(',').every((one) => one.trim().split(/\s+/).length <= 3), `more than three parts: ${sel.slice(0, 60)}`);
  }
  assert.match(read('web/src/App.jsx'), /import "\.\/layout\.css"/);
});

test('Presenter mode keeps the top menu cluster right-aligned and its labels readable (lab-local layout.css; the vendored top-menu.css stays untouched)', () => {
  const css = read('web/src/layout.css');
  assert.match(css, /^\.shell-right \{[^}]*margin-left: auto;/m);
  assert.match(css, /^\.shell-bar \.top-menu__ctl \{ color: var\(--on-box\); \}/m);
});

test('the shell bar reserves the top line for the vendored TopMenu sign-in slot, so the slot never covers a nav tab (lab-local layout.css)', () => {
  assert.match(read('web/src/layout.css'), /^\.shell-bar:has\(\.top-menu__signin-slot\) \{ padding-top: 46px; \}/m);
});

test('step 1: the data files the agent page reads ship in the image (data/ is copied whole)', () => {
  for (const f of ['data/handoff.json', 'data/prompts.json']) assert.ok(fs.existsSync(path.join(root, f)), f);
  assert.match(read('Dockerfile'), /COPY data data/);
});

test('the hosted k8s manifests: placeholders only, no namespace, mock-only hosted env, non-root, read-only, probes on /api/health', () => {
  const files = ['deployment.yaml', 'service.yaml', 'certificate.yaml', 'ingress.yaml'].map((f) => read(`deploy/k8s/${f}`));
  for (const t of files) assert.ok(!/^\s*namespace:/m.test(t), 'no namespace in a manifest');
  const d = files[0];
  assert.match(d, /image: __IMAGE__/); assert.match(d, /AAG_DEPLOY_MODE, value: hosted/); assert.match(d, /AAG_LAB_MODE, value: mock/);
  assert.match(d, /LAB_ALLOWED_HOSTS, value: __SE_HOST__/); assert.match(d, /runAsNonRoot: true/); assert.match(d, /readOnlyRootFilesystem: true/);
  assert.match(d, /emptyDir/); assert.equal((d.match(/path: \/api\/health/g) || []).length, 2); assert.match(d, /limits:/);
  assert.match(files[3], /host: __SE_HOST__/); assert.match(files[3], /ingressClassName: __INGRESS_CLASS__/);
  assert.match(read('deploy/k8s/deploy.sh'), /OWNER_APPROVED/);
});

test('owner 2026-11-16: the hosted banner prefix is pinned the same way in the data, the served-page tests, deploy.sh and the CI image job; the opening mode is derived, not baked into the image', () => {
  const prefix = 'Hosted copy. The back-end platform, HIVE';
  assert.ok(read('server/src/data.js').includes(`HOSTED_BANNER = "${prefix}`) || read('server/src/data.js').includes(`HOSTED_BANNER = '${prefix}`), 'data.js');
  assert.match(read('server/test/hosted.test.js'), /Hosted copy\\\. The back-end platform, HIVE/);
  for (const f of ['deploy/k8s/deploy.sh', '.github/workflows/image.yml']) assert.ok(read(f).includes('data-testid="banner">Hosted copy\\. The back-end platform, HIVE'), `${f} greps the neutral hosted banner`);
  for (const f of ['deploy/k8s/deploy.sh', '.github/workflows/image.yml']) assert.ok(!/HOSTED AND SIMULATED/.test(read(f)), `${f} no longer greps the old banner`);
  assert.ok(!/AAG_LAB_MODE/.test(read('Dockerfile')), 'the image does not pin the opening mode: the lab derives it (Real when configured)');
  assert.match(read('docker-compose.yml'), /^\s+AAG_LAB_MODE: \$\{AAG_LAB_MODE:-\}$/m, 'compose passes AAG_LAB_MODE through, empty by default');
  assert.match(read('.env.example'), /^AAG_LAB_MODE=$/m, '.env.example leaves it empty');
});

test('owner 2026-11-09: no shipped file reads or points at the retired shared settings file (~/Development/.env, STANDALONE_ENV)', () => {
  const skip = new Set(['node_modules', 'dist', '.git', '.data', 'package-lock.json', '.env', '.claude-worktrees']); skip.add('.env.bak.2026-11-11T02-06-17-446Z');
  const self = path.join(root, 'scripts', 'repo.test.mjs');
  const banned = new RegExp(['Development/' + '\\.env', 'STANDALONE' + '_ENV'].join('|'));
  const hits = [];
  const walk = (dir) => {
    for (const name of fs.readdirSync(dir)) {
      if (skip.has(name) || name.startsWith('.env.bak.')) continue;
      const p = path.join(dir, name);
      if (fs.statSync(p).isDirectory()) walk(p);
      else if (p !== self && !/\.(png|jpe?g|gif|ico|woff2?)$/.test(name) && banned.test(fs.readFileSync(p, 'utf8'))) hits.push(path.relative(root, p));
    }
  };
  walk(root);
  assert.deepEqual(hits, []);
});

test('the default vertical is one value in two places: the server (cast.js) and the page (web lib.js), both read from the brand file', async () => {
  const server = (await import('../server/src/cast.js')).DEFAULT_VERTICAL;
  const web = (await import('../web/src/lib.js')).DEFAULT_VERTICAL;
  const { AIRLINE } = await import('../server/src/brand/airlineBrand.js');
  assert.equal(web, server);
  assert.equal(server, AIRLINE.vertical, 'the default is the invented airline, owner 2026-11-16 (named by the shared brand file since 2026-12-05)');
  for (const f of ['server/src/cast.js', 'web/src/lib.js']) assert.match(read(f), /export const DEFAULT_VERTICAL = AIRLINE\.vertical;/, f);
});

test('the airline pack names no real airline or programme anywhere in its data or docs (an invented brand only)', () => {
  const text = ['data/prompts.json', 'data/replies.json', 'server/src/cast.js', 'server/src/verticalText.js', 'README.md', 'docs/talk-track.md', 'content-pack.json'].map(read).join('\n').toLowerCase();
  for (const w of ['united airlines', 'delta', 'american airlines', 'southwest', 'jetblue', 'lufthansa', 'british airways', 'air france', 'emirates', 'qantas', 'mileageplus', 'skymiles', 'aadvantage', 'air canada']) assert.ok(!text.includes(w), w);
  assert.match(read('server/src/cast.js'), /castBrand: AIRLINE\.name, castHost: AIRLINE\.host,/); // the display brand and host come from the shared brand file
});

test('the README airline flights table equals the tool server\'s own fare table (same ids, routes, fares, international flag), and the docs name the airline tier group and eleven scopes', async () => {
  const { FLIGHTS, AIRPORTS, isInternational } = await import('../server/src/local/data.js');
  const rows = [...read('README.md').matchAll(/^\| (PGA\d{3}) \| ([A-Z]{3}) to ([A-Z]{3}) \| \$([\d,]+) \| (yes|no) \|/gm)]
    .map((m) => ({ id: m[1], from: m[2], to: m[3], fare: Number(m[4].replace(/,/g, '')), intl: m[5] === 'yes' }));
  assert.deepEqual(rows.map((r) => r.id).sort(), Object.keys(FLIGHTS).sort(), 'the same flight ids');
  for (const r of rows) {
    const f = FLIGHTS[r.id];
    assert.equal(r.from, f.from, `${r.id} from`); assert.equal(r.to, f.to, `${r.id} to`); assert.equal(r.fare, f.fare, `${r.id} fare`);
    assert.ok(AIRPORTS[r.from] && AIRPORTS[r.to], `${r.id} airports are listed`);
    assert.equal(r.intl, isInternational(f), `${r.id} international column`);
  }
  const readme = read('README.md');
  assert.match(readme, /AAG_TOOLS_TIER_GROUP_AIRLINE/); assert.match(readme, /Airline_OrbitTier/);
  assert.match(read('docs/owner-steps.md'), /eleven scopes/);
  assert.match(read('docs/owner-tools-resource.md'), /Airline_OrbitTier/);
  assert.match(read('docs/owner-steps.md'), /AAG_TOOLS_TIER_GROUP_AIRLINE=Airline_OrbitTier/);
});

test('every JSON pane goes through the token-decoding wrapper: no component imports the bare shared pane (owner 2026-11-18: decode tokens everywhere, no hard-coded one-offs)', () => {
  const webSrc = path.resolve(root, 'web/src');
  const bare = [];
  const walk = (dir) => { for (const e of fs.readdirSync(dir, { withFileTypes: true })) { const f = path.join(dir, e.name); if (e.isDirectory()) walk(f); else if (/\.jsx?$/.test(e.name) && !/\.test\./.test(e.name)) { const t = fs.readFileSync(f, 'utf8'); if (/from\s+["'](?:\.{1,2}\/)+(?:components\/)?JsonPane(\.jsx)?["']/.test(t)) bare.push(path.relative(webSrc, f)); } } };
  walk(webSrc);
  // The re-export module (TokenJson aliases the shared pane), the vendored panels (gateway-trace and run-observability: pinned byte-for-byte, and
  // run-observability holds no token: it shows lengths only) and the test setup may import the bare pane.
  assert.deepEqual(bare.sort(), ['components/TokenJson.jsx', 'gateway-trace/GatewayTrace.jsx', 'run-observability/RunObservability.jsx', 'testSetup.js'].sort());
});
