// The airline brand (shared brand file, 2026-12-05; spec docs/specs/2026-12-05-pingair-brand.md in AI-DEMO-Standalone): the rendered airline run says
// only the current name, the default run shows it, old vertical ids still open the pack, an unknown one falls back, and a customer.config.json brand wins.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import module from 'node:module';
import { fileURLToPath } from 'node:url';
import { AIRLINE, findRetiredNames, flightNumber } from '../src/brand/airlineBrand.js';
import { FLIGHTS, TRIPS } from '../src/local/data.js';
import { AIRLINE_PACK, TOOL_META } from '../src/local/registry.js';
import { PACK_OF_TOOL_SERVER, TOOL_PACK } from '../src/provider.js';
import { DEFAULT_VERTICAL, VERTICALS, canonicalVertical, loadCast, verticalFrom } from '../src/cast.js';
import { MANIFEST } from '../src/manifest.js';
import { runUseCase } from '../src/flow.js';
import { buildStory, renderTalkTrackMarkdown } from '../src/story.js';
import { buildDiagram, DIAGRAM_NAMES } from '../src/diagramData.js';
import { instructionsConfig } from '../src/instructions.js';
import { TITLE } from '../src/data.js';
import { DEMO } from '../src/health.js';
import { get, run, withServer } from './helpers.js';

// The web sources import each other without an extension (Vite resolves them); node needs the same hint golden-capture.mjs gives.
module.registerHooks({
  resolve(spec, ctx, next) {
    try { return next(spec, ctx); } catch (e) {
      if (!/^\.\.?\//.test(spec)) throw e;
      for (const ext of ['.js', '.jsx']) { try { return next(spec + ext, ctx); } catch { /* try the next */ } }
      throw e;
    }
  },
});

const root = fileURLToPath(new URL('../../', import.meta.url));
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');
const AIR = AIRLINE.vertical;
const cast = VERTICALS[AIR];

// The ONLY strings a retired name may stay in, and why. Each is the name of a PingOne tenant object the Real path sends or reads (phase C: the owner
// published them; renaming them is a separate owner decision, not part of the brand change). Each is matched whole, so a stray old brand elsewhere still fails.
const PROTECTED = [
  'Larkspur Air Booking Authorization', // the PingOne Authorize policy (server/src/authorize.js POLICY_NAME), named on a Real Authorize decision
  'Larkspur Air Booking', // its decision endpoint, named in the Real how-to (README, .env.example)
];
const retiredIn = (text) => findRetiredNames(PROTECTED.reduce((t, p) => t.split(p).join(''), text));

test('the rendered airline run names no retired airline: every use case (both personas), its reply, captions and decision, the story, talk track, catalog and generated files', async () => {
  const [{ replyOf }, { decisionOf }, { captionFor, CAPTIONS }, { DEMO_GUIDE, guideStep }, { DEMO_CASES }, { LAB_TITLE }] = await Promise.all(
    ['chat.js', 'decision.js', 'captions.js', 'demoGuide.js', 'demoCases.js', 'labTitle.js'].map((f) => import(new URL(`../../web/src/${f}`, import.meta.url))),
  );
  const found = {};
  const check = (where, text) => { const r = retiredIn(text); if (r.length) found[where] = r; };
  for (const uc of MANIFEST.usecases) for (const persona of ['standard', 'premium']) {
    const r = runUseCase(uc, { cast, vertical: AIR, persona, seed: 'run' });
    check(`run ${uc.id}/${persona}`, JSON.stringify(r));
    check(`web ${uc.id}/${persona}`, JSON.stringify({ reply: replyOf(r), decision: decisionOf(r), captions: r.hops.map((h) => captionFor(h)) }));
  }
  check('story', JSON.stringify(buildStory(cast, AIR)));
  check('talk track (rendered)', renderTalkTrackMarkdown(cast));
  for (const n of DIAGRAM_NAMES) check(`diagram ${n}`, JSON.stringify(buildDiagram(cast, n)));
  check('instructions', JSON.stringify(instructionsConfig(cast)));
  check('web static', JSON.stringify({ guide: DEMO_GUIDE.map((s) => guideStep(s, { cast, prompts: [] })), cases: DEMO_CASES, captions: CAPTIONS, title: LAB_TITLE }));
  for (const f of ['docs/talk-track.md', 'content-pack.json', 'data/prompts.json', 'data/replies.json', 'customer.config.example.json']) check(f, read(f));
  await withServer(async (url) => {
    for (const p of ['/api/info', `/api/usecases?vertical=${AIR}`, `/api/prompts?vertical=${AIR}`, `/api/story?vertical=${AIR}`, `/api/instructions?vertical=${AIR}`, '/api/health']) {
      const r = await get(url, p); assert.equal(r.status, 200, p); check(p, await r.text());
    }
    for (const id of ['UC1', 'UC7', 'UC8', 'UC6', 'UC22', 'UC33']) { const r = await run(url, id, { vertical: AIR }); assert.equal(r.status, 200, id); check(`/api/run/${id}`, JSON.stringify(r.body)); }
  });
  assert.deepEqual(found, {});
});

test('the protected list is not a broad allow-list: each entry is a tenant object name the Real code really names, and the run never needed it', () => {
  assert.equal(PROTECTED[0], fs.readFileSync(new URL('../src/authorize.js', import.meta.url), 'utf8').match(/POLICY_NAME = '([^']+)'/)[1]);
  assert.match(read('.env.example'), new RegExp(`"${PROTECTED[1]}"`));
  for (const p of PROTECTED) assert.deepEqual(findRetiredNames(p).length, 1, `${p} is itself an old name, removed whole`);
  // Without the list the Mock airline run is clean as well: the list only matters for Real text.
  for (const uc of MANIFEST.usecases.slice(0, 20)) assert.deepEqual(findRetiredNames(JSON.stringify(runUseCase(uc, { cast, vertical: AIR, seed: 'run' }))), [], uc.id);
});

test('the default (no config, no vertical) shows the airline from the brand file: pack, title, health name and the story', async () => {
  assert.equal(DEFAULT_VERTICAL, AIR);
  assert.equal(TITLE, `${AIRLINE.shortName} Agent Governance Demo Lab`); assert.equal(DEMO.name, TITLE);
  await withServer(async (url) => {
    const s = await (await get(url, '/api/story')).json();
    assert.equal(s.vertical, AIR); assert.equal(s.cast.castBrand, AIRLINE.name); assert.equal(s.cast.castHost, AIRLINE.host); assert.equal(s.title, TITLE);
    assert.equal((await (await get(url, '/api/info')).json()).verticals[0].label, AIRLINE.name, 'the menu opens on it');
    const r = await run(url, 'UC1');
    assert.equal(r.status, 200); assert.equal(r.body.run.vertical, AIR);
    assert.ok(JSON.stringify(r.body.run).includes(`.${AIRLINE.host}.example`), 'the run\'s hosts are the brand host');
  });
});

test('old vertical ids still open the airline pack; an unknown id falls back to it without a crash (and the API refuses it with its fixed 400)', async () => {
  for (const old of ['airline', 'larkspur-air']) {
    assert.equal(canonicalVertical(old), AIR); assert.equal(verticalFrom(old), AIR); assert.equal(loadCast(null, old).castBrand, AIRLINE.name);
  }
  for (const other of ['banking', 'software', 'nope', '', undefined, null, 7]) assert.equal(canonicalVertical(other), other);
  for (const unknown of ['nope', '__proto__', 'constructor', '', undefined, null]) {
    assert.equal(verticalFrom(unknown), AIR); assert.equal(loadCast('/nonexistent/c.json', unknown).castBrand, AIRLINE.name);
  }
  await withServer(async (url) => {
    for (const old of ['airline', 'larkspur-air']) {
      const s = await (await get(url, `/api/story?vertical=${old}`)).json();
      assert.equal(s.vertical, AIR, old); assert.equal(s.cast.castBrand, AIRLINE.name, old);
      const r = await run(url, 'UC7', { vertical: old });
      assert.equal(r.status, 200, old); assert.equal(r.body.run.vertical, AIR, old); assert.equal(r.body.run.outcome, 'PERMIT', old);
    }
    const bad = await get(url, '/api/story?vertical=nope');
    assert.equal(bad.status, 400); assert.deepEqual(await bad.json(), { error: 'bad_vertical', detail: 'vertical is not one of the listed ids' });
  });
});

test('flight ids are the brand file\'s flightNumber() values, also in the tool server that cannot import it (design A.1)', () => {
  for (const id of [...Object.keys(FLIGHTS), ...TRIPS.map((t) => t.flight)]) assert.equal(id, flightNumber(Number(id.slice(AIRLINE.flightPrefix.length))), id);
});

// Review of #93 (2026-12-05): the airline pack id is compared with the brand file's AIRLINE.vertical wherever the lab may import it. The tool server child
// (server/src/local) may not, so it keeps one copy, AIRLINE_PACK in registry.js (used by TOOL_META and the group gate in local/policy.js), pinned here.
test('the airline pack id is the brand file\'s AIRLINE.vertical everywhere, and the tool server\'s one copy of it is pinned', () => {
  assert.equal(AIRLINE_PACK, AIRLINE.vertical);
  assert.ok(Object.hasOwn(VERTICALS, AIRLINE.vertical), 'the cast has a pack under the brand file\'s id');
  const airline = ['get_airline_bookings', 'get_flight_status', 'book_airline_flight', 'sensitive_passenger_record', 'list_airports', 'request_change_fee_waiver'];
  for (const t of airline) { assert.equal(TOOL_META[t].pack, AIRLINE.vertical, t); assert.equal(TOOL_PACK[t], AIRLINE.vertical, t); }
  for (const [t, m] of Object.entries(TOOL_META)) assert.ok(['software', AIRLINE.vertical].includes(m.pack), t);
  assert.equal(PACK_OF_TOOL_SERVER[AIRLINE.host], AIRLINE.vertical);
  const dir = new URL('../src/local/', import.meta.url);
  const literal = fs.readdirSync(dir).filter((f) => f.endsWith('.js')).flatMap((f) => (fs.readFileSync(new URL(f, dir), 'utf8').match(/['"`]airlines?['"`]/g) || []).map((m) => `${f}: ${m}`));
  assert.deepEqual(literal, ["registry.js: 'airlines'"], 'the tool server names the pack once, in AIRLINE_PACK');
});

test('a customer.config.json brand still wins over the brand file (even an older airline name), on the default pack and over HTTP', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'aag-brand-'));
  try {
    const f = path.join(dir, 'customer.config.json');
    fs.writeFileSync(f, JSON.stringify({ cast: { brand: 'AirGuard Airlines', host: 'airguard' } }));
    assert.equal(loadCast(f).castBrand, 'AirGuard Airlines'); assert.equal(loadCast(f).castHost, 'airguard');
    assert.equal(loadCast(f, 'banking').castBrand, 'AirGuard Airlines', 'the override applies to the chosen pack');
    await withServer(async (url) => {
      const s = await (await get(url, '/api/story')).json();
      assert.equal(s.cast.castBrand, 'AirGuard Airlines'); assert.equal(s.vertical, AIR);
    }, { configFile: f });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
