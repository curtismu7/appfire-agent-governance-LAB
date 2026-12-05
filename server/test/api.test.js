import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorkspaces, MAX_RUNS } from '../src/workspaces.js';
import { MANIFEST, TRACKS } from '../src/manifest.js';
import { localize } from '../src/routes.js';
import { get, post, put, run, W, withServer, MOCK_OK } from './helpers.js';
import { SECRETS, NEEDLE } from './secrets.js';
import { createLive, liveConfig } from '../src/live.js';
import { settingsFor } from './fakePingone.js';
import { AIRLINE } from '../src/brand/airlineBrand.js';

test('GET /api/health is demo-health/1, public, GET only, no store, small', async () => {
  await withServer(async (url) => {
    const r = await get(url, '/api/health'); const j = await r.json();
    assert.equal(r.status, 200); assert.equal(r.headers.get('cache-control'), 'no-store');
    assert.deepEqual(Object.keys(j).sort(), ['at', 'demo', 'runtime', 'schema', 'state']);
    assert.equal(j.schema, 'demo-health/1'); assert.equal(j.state, 'ready'); assert.equal(j.runtime, 'offline');
    assert.deepEqual(Object.keys(j.demo).sort(), ['id', 'name', 'version']); assert.equal(j.demo.id, 'aeroguard-agent-governance-lab');
    assert.match(j.at, /^\d{4}-\d\d-\d\dT/);
    assert.ok(JSON.stringify(j).length < 400);
    const bad = await post(url, '/api/health', {}); assert.equal(bad.status, 405); assert.equal(bad.headers.get('allow'), 'GET');
  });
});

test('GET /api/shelf answers (the header Shelf button) with the configured URL, or null when unset, and is GET only', async () => {
  await withServer(async (url) => {
    const r = await get(url, '/api/shelf'); const j = await r.json();
    assert.equal(r.status, 200); assert.equal(r.headers.get('cache-control'), 'no-store');
    assert.deepEqual(j, { shelfUrl: 'https://shelf.example:8443' });
    assert.equal((await post(url, '/api/shelf', {})).status, 404);
    assert.equal((await (await get(url, '/api/info')).json()).shelfUrl, 'https://shelf.example:8443', '/api/info carries it too (the web app uses it behind the proxy)');
  }, { env: { ...MOCK_OK, SHELF_URL: 'https://shelf.example:8443/' } });
  await withServer(async (url) => {
    const j = await (await get(url, '/api/shelf')).json();
    assert.ok(j.shelfUrl === null || typeof j.shelfUrl === 'string');
  });
});

test('a write sent with the shelf proxy origin is accepted only when SHELF_URL names it; any other cross origin is refused', async () => {
  const proxy = 'https://shelf.example:8443';
  const H = { origin: proxy, 'sec-fetch-site': 'same-origin', ...W('proxy-ws-01') };
  await withServer(async (url) => {
    const ok = await post(url, '/api/reset', {}, H); assert.equal(ok.status, 200);
    const other = await post(url, '/api/reset', {}, { ...H, origin: 'https://evil.example:8443' }); assert.equal(other.status, 403);
    const http = await post(url, '/api/reset', {}, { ...H, origin: 'http://shelf.example:8443' }); assert.equal(http.status, 403);
    const port = await post(url, '/api/reset', {}, { ...H, origin: 'https://shelf.example:9443' }); assert.equal(port.status, 403);
  }, { env: { ...MOCK_OK, SHELF_URL: proxy } });
  await withServer(async (url) => {
    const r = await post(url, '/api/reset', {}, H); assert.equal(r.status, 403); assert.equal((await r.json()).error, 'cross_origin');
  }, { env: { ...MOCK_OK, SHELF_URL: 'https://other.example:8443' } });
});

test("mock sign-in and Real accept only the shelf proxy's own two headers; any other proxy header or a mismatch is refused (owner 2026-11-13: Real trusts the shared lab-proxy too)", async () => {
  const proxy = 'https://shelf.example:8443';
  const ours = { 'x-forwarded-host': 'shelf.example:8443', 'x-forwarded-proto': 'https', origin: proxy, 'sec-fetch-site': 'same-origin' };
  await withServer(async (url) => {
    const ok = await post(url, '/api/run/UC1', {}, { ...ours, ...W('proxy-run-01') }); assert.equal(ok.status, 200, 'our proxy: mock run allowed');
    for (const extra of [{ 'x-forwarded-for': '203.0.113.9' }, { 'x-real-ip': '203.0.113.9' }, { forwarded: 'for=203.0.113.9' }]) {
      const r = await post(url, '/api/run/UC1', {}, { ...ours, ...extra, ...W('proxy-run-02') }); assert.equal(r.status, 403); assert.match((await r.json()).detail, /proxy/);
    }
    const wrongHost = await post(url, '/api/run/UC1', {}, { ...ours, 'x-forwarded-host': 'evil.example:8443', ...W('proxy-run-03') }); assert.equal(wrongHost.status, 403);
    const wrongProto = await post(url, '/api/run/UC1', {}, { ...ours, 'x-forwarded-proto': 'http', ...W('proxy-run-04') }); assert.equal(wrongProto.status, 403);
    const live = await put(url, '/api/mode', { mode: 'live' }, { ...ours, ...W('proxy-run-05') }); assert.equal(live.status, 200, 'owner 2026-11-13: Real gets the same trusted-proxy exception');
  }, { env: { ...MOCK_OK, SHELF_URL: proxy } });
  await withServer(async (url) => {
    const r = await post(url, '/api/run/UC1', {}, { 'x-forwarded-host': 'shelf.example:8443', 'x-forwarded-proto': 'https', ...W('proxy-run-06') });
    assert.equal(r.status, 403, 'SHELF_URL names another proxy: refused');
  }, { env: { ...MOCK_OK, SHELF_URL: 'https://other.example:8443' } });
});

test('GET /api/usecases is grouped by track, all 87, filterable by track and vertical, with the tool resolved for the vertical', async () => {
  await withServer(async (url) => {
    const j = await (await get(url, '/api/usecases')).json();
    assert.equal(j.total, 87); assert.deepEqual(j.tracks.map((t) => [t.track, t.count]), Object.entries(TRACKS));
    assert.equal(j.vertical, 'airlines', `the default vertical is ${AIRLINE.name}`); assert.equal(j.pack, 'full'); assert.match(j.source.commit, /^[0-9a-f]{40}$/);
    const hc = await (await get(url, '/api/usecases?vertical=healthcare&track=controls')).json();
    assert.equal(hc.total, 16); assert.equal(hc.tracks.length, 1);
    assert.equal(hc.tracks[0].usecases.find((u) => u.id === 'UC6').tool, 'pay_bill');
    assert.equal(j.tracks[2].usecases.find((u) => u.id === 'UC6').tool, 'book_airline_flight');
    const sw = await (await get(url, '/api/usecases?vertical=software&track=controls')).json();
    assert.equal(sw.tracks[0].usecases.find((u) => u.id === 'UC6').tool, 'bulk_update_issues');
    const swTp = await (await get(url, '/api/usecases/UC31?vertical=software')).json();
    assert.deepEqual(swTp.usecase.labInputs.args, { repo: 'payroll' }, 'the lab inputs shown for a software use case are the software ones');
    assert.deepEqual((await (await get(url, '/api/usecases/UC31?vertical=banking')).json()).usecase.labInputs.args, { state: 'FL' });
    const bank = await (await get(url, '/api/usecases?vertical=banking&track=controls')).json();
    assert.equal(bank.tracks[0].usecases.find((u) => u.id === 'UC6').tool, 'create_transfer');
    const stub = await (await get(url, '/api/usecases?vertical=government')).json();
    assert.equal(stub.pack, 'stub'); assert.equal(stub.total, 87);
    const one = await (await get(url, '/api/usecases/UC12')).json();
    assert.equal(one.usecase.flag, 'ff_dpop'); assert.equal(one.usecase.live.status, 'needs-flag');
    assert.equal((await get(url, '/api/usecases/nope')).status, 404);
    assert.equal((await get(url, '/api/usecases/__proto__')).status, 404);
  });
});

test('bad query values are 400 with fixed text, and nothing typed comes back', async () => {
  await withServer(async (url) => {
    for (const q of ['vertical=zzz', 'vertical=__proto__', 'vertical[]=banking', 'track=zzz', 'track=constructor', 'track[a]=b']) {
      const r = await get(url, `/api/usecases?${q}`); assert.equal(r.status, 400, q);
      const t = await r.text(); assert.ok(!/zzz|__proto__|constructor/.test(t), q);
    }
    assert.equal((await get(url, '/api/story?vertical=nope')).status, 400);
    assert.equal((await get(url, '/api/story?vertical=government')).status, 501);
    const s = await (await get(url, '/api/story?vertical=retail')).json();
    assert.equal(s.cast.castBrand, `${AIRLINE.shortName} Retail Suite`); assert.equal(s.total, 87); assert.ok(!JSON.stringify(s).includes('{{'));
    const sw = await (await get(url, '/api/story?vertical=software')).json();
    assert.equal(sw.cast.castBrand, `${AIRLINE.shortName} Work Suite`); assert.equal(sw.cast.castUnit, 'issues'); assert.ok(!JSON.stringify(sw).includes('{{'));
    assert.deepEqual(sw.fullVerticals, ['airlines', 'banking', 'healthcare', 'retail', 'software']);
    const air = await (await get(url, '/api/story?vertical=airlines')).json();
    assert.equal(air.cast.castBrand, AIRLINE.name); assert.equal(air.cast.castFareLimit, '$400'); assert.equal(air.cast.castFareHold, '$1,500'); assert.ok(!JSON.stringify(air).includes('{{'));
    assert.equal((await (await get(url, '/api/story')).json()).vertical, 'airlines');
  });
});

// The catalog is banking-flavoured ("My mortgage", "transfer $600 from checking to savings"); a pack words it its own way (verticalText.js, routes.js localize).
// The list, the use case view and the What to type list of the software pack carry no banking word and no dollar amount; the other packs keep the catalog words.
test('software: /api/usecases, /api/usecase and /api/prompts carry no banking words; banking keeps the catalog text byte for byte', async () => {
  const BANKING = /\b(balance|transfers?|checking|savings|mortgage|bank(ing)?|deposit|portfolio|branch(es)?|fee waiver|credit)\b|\$\d/i;
  await withServer(async (url) => {
    const sw = await (await get(url, '/api/usecases?vertical=software')).json();
    const all = sw.tracks.flatMap((t) => t.usecases);
    assert.equal(all.length, 87);
    for (const u of all) {
      const s = JSON.stringify({ title: u.title, buyerStory: u.buyerStory, pingOneSolution: u.pingOneSolution, productRoles: u.productRoles, trigger: u.trigger, live: u.live });
      assert.doesNotMatch(s, BANKING, `${u.id}: ${s}`);
      assert.equal(u.realGate.real, false, `${u.id} never runs Real in software`);
    }
    const byId = (id) => all.find((u) => u.id === id);
    assert.equal(byId('UC33').title, 'Deployment status'); assert.equal(byId('UC33').trigger.text, 'show the status of my last deployment');
    assert.equal(byId('UC1').trigger.text, 'show my open issues'); assert.equal(byId('UC7').trigger.text, 'bulk-edit 600 issues in the Billing project and move them to Done');
    assert.equal(byId('UC7').expectedOutcome, 'STEP_UP', 'only words move, never the outcome');
    assert.equal((await (await get(url, '/api/usecases/UC33?vertical=software')).json()).usecase.title, 'Deployment status');
    const pr = await (await get(url, '/api/prompts?vertical=software')).json();
    assert.doesNotMatch(JSON.stringify(pr), BANKING);
    assert.equal(pr.prompts.find((p) => p.uc === 'UC33').title, 'Deployment status');
    const bank = await (await get(url, '/api/usecases?vertical=banking')).json();
    const b33 = bank.tracks.flatMap((t) => t.usecases).find((u) => u.id === 'UC33');
    const cat = MANIFEST.usecases.find((u) => u.id === 'UC33');
    assert.equal(b33.title, 'My mortgage'); assert.equal(b33.buyerStory, cat.buyerStory); assert.deepEqual(b33.trigger, cat.trigger);
    for (const v of ['healthcare', 'retail']) assert.equal((await (await get(url, `/api/prompts?vertical=${v}`)).json()).prompts.find((p) => p.uc === 'UC33').title, 'My mortgage', v);
  });
});

test('POST /api/run/:id runs a use case in mock and returns the full record', async () => {
  await withServer(async (url) => {
    const { status, body } = await run(url, 'UC1', { vertical: 'retail' });
    assert.equal(status, 200); assert.equal(body.ok, true); assert.equal(body.workspace, 'default'); assert.equal(body.seq, 1);
    const r = body.run;
    assert.equal(r.mode, 'mock'); assert.equal(r.outcome, 'PERMIT'); assert.equal(r.matchesExpected, true); assert.equal(r.vertical, 'retail');
    assert.equal(r.hops.find((h) => h.kind === 'tool-dispatched').request.body.params.name, 'list_orders');
    assert.ok(r.tokens.every((t) => t.mock === true && !/mock/i.test(t.label)), 'the data says mock, the label does not');
    assert.ok(r.tokens.every((t) => t.notice === 'Shown raw for teaching.'), 'the notice reaches the client unmangled by the response mask');
    assert.ok(r.tokens[0].raw.startsWith('eyJ'), 'rule 4: the token is shown raw, not masked');
    const signIn = r.hops.find((h) => h.kind === 'sign-in');
    assert.ok(signIn.response.body.access_token.startsWith('eyJ') && !signIn.response.body.access_token.includes('masked'));
    assert.match(JSON.stringify(r.hops), /Bearer eyJ/);
  });
});

test('every one of the 87 use cases runs over HTTP and matches its expected outcome, in every full vertical', async () => {
  await withServer(async (url) => {
    let n = 0;
    for (const v of ['airlines', 'banking', 'healthcare', 'retail', 'software']) for (const uc of MANIFEST.usecases) {
      const ws = W(`all-${v}`);
      let r = await run(url, uc.id, { vertical: v }, ws);
      if (r.status === 409) { await post(url, '/api/reset', {}, ws); r = await run(url, uc.id, { vertical: v }, ws); } // a workspace holds 100 runs: Reset and go on
      assert.equal(r.status, 200, `${v}/${uc.id}`); assert.equal(r.body.run.outcome, localize(uc, v).expectedOutcome, `${v}/${uc.id}`); n++; // the airline pack relabels four use cases (verticalText.js OUTCOME_OVERRIDES)
    }
    assert.equal(n, 435);
  });
});

test('honest status codes on /run: unknown use case 404, bad persona 400, bad vertical 400, stub vertical 501, bad mode 400, unknown field 400', async () => {
  await withServer(async (url) => {
    assert.equal((await run(url, 'NOPE')).status, 404);
    assert.equal((await run(url, '__proto__')).status, 404);
    assert.equal((await run(url, 'UC1', { persona: 'admin' })).status, 400);
    assert.equal((await run(url, 'UC1', { persona: ['standard'] })).status, 400);
    assert.equal((await run(url, 'UC1', { vertical: 'nope' })).status, 400);
    assert.equal((await run(url, 'UC1', { vertical: 'constructor' })).status, 400);
    const stub = await run(url, 'UC1', { vertical: 'government' }); assert.equal(stub.status, 501); assert.equal(stub.body.error, 'vertical_stub');
    assert.equal((await run(url, 'UC1', { mode: 'prod' })).status, 400);
    const unk = await run(url, 'UC1', { vertical: 'banking', extra: 1 }); assert.equal(unk.status, 400); assert.equal(unk.body.error, 'unknown_field'); assert.ok(!JSON.stringify(unk.body).includes('extra'));
    const arr = await post(url, '/api/run/UC1', [1]); assert.equal(arr.status, 400);
    assert.equal((await post(url, '/api/run/UC1', 'x')).status, 400);
    const big = await post(url, '/api/run/UC1', { vertical: 'x'.repeat(20000) }); assert.equal(big.status, 413);
    const broken = await fetch(`${url}/api/run/UC1`, { method: 'POST', headers: { 'content-type': 'application/json', origin: url }, body: '{"a":' }); assert.equal(broken.status, 400);
  });
});

test('persona on /run overrides the lab default and the record says it did not match', async () => {
  await withServer(async (url) => {
    const a = await run(url, 'UC21', { persona: 'standard' });
    assert.equal(a.body.run.outcome, 'DENY_403'); assert.equal(a.body.run.matchesExpected, false); assert.equal(a.body.run.persona, 'standard');
    const b = await run(url, 'UC21'); assert.equal(b.body.run.outcome, 'PERMIT'); assert.equal(b.body.run.persona, 'premium');
  });
});

test('rule 11: a mock run is refused (403) unless ALLOW_MOCK_SIGNIN=1, IDP is mock, no proxy header, loopback bind; Docker\'s publish flag is the one exception', async () => {
  const cases = [
    [{ env: {} }, 403, /ALLOW_MOCK_SIGNIN=1/],
    [{ env: { ALLOW_MOCK_SIGNIN: '1', IDP: 'live' } }, 403, /IDP is set to another provider/],
    [{ env: { ALLOW_MOCK_SIGNIN: '1' }, bind: '0.0.0.0' }, 403, /non-loopback/],
    [{ env: { ALLOW_MOCK_SIGNIN: '1', AAG_PUBLISH: 'loopback' }, bind: '0.0.0.0' }, 200, null],
    [{ env: { ALLOW_MOCK_SIGNIN: '1', NODE_ENV: 'production' } }, 200, null],
  ];
  for (const [opts, status, re] of cases) {
    await withServer(async (url) => {
      const r = await run(url, 'UC1'); assert.equal(r.status, status, JSON.stringify(opts));
      if (re) { assert.match(r.body.detail, re); assert.equal(r.body.error, 'mock_signin_refused'); }
    }, opts);
  }
  await withServer(async (url) => {
    const r = await post(url, '/api/run/UC1', {}, { 'x-forwarded-for': '203.0.113.9' }); assert.equal(r.status, 403); assert.match((await r.json()).detail, /proxy/);
    assert.equal((await get(url, '/api/usecases', { 'x-forwarded-for': '203.0.113.9' })).status, 200, 'reads need no sign-in guard');
  });
});

test('a workspace that opened on Real answers on the lab\'s own steps for a request the live guard refuses; an explicit body.mode keeps its 403', async () => {
  const workspaces = createWorkspaces({ defaultMode: 'live' });
  await withServer(async (url) => {
    const proxied = { 'x-forwarded-for': '203.0.113.9' };
    assert.equal((await (await get(url, '/api/mode')).json()).mode, 'live', 'a plain request sees the opening Real');
    const m = await (await get(url, '/api/mode', proxied)).json();
    assert.equal(m.mode, 'mock', 'a refused request is told the lab\'s own steps'); assert.equal(m.live, 'refused');
    assert.equal((await (await get(url, '/api/info', proxied)).json()).source, 'mock');
    const direct = await run(url, 'UC1', { mode: 'live' }, proxied); assert.equal(direct.status, 403); assert.equal(direct.body.error, 'live_not_allowed');
  }, { workspaces, env: { ...MOCK_OK, ALLOW_MOCK_SIGNIN: '1' } });
});

test('live mode: selecting it is refused (403) unless every guard is satisfied; when satisfied but the lab has no PingOne settings a live run is refused honestly (503)', async () => {
  await withServer(async (url) => {
    const before = await (await get(url, '/api/mode')).json();
    assert.equal(before.mode, 'mock'); assert.equal(before.live, 'refused'); assert.match(before.liveReason, /AAG_ALLOW_LIVE=0/);
    const r = await put(url, '/api/mode', { mode: 'live' }); assert.equal(r.status, 403); assert.equal((await r.json()).error, 'live_not_allowed');
    assert.equal((await (await get(url, '/api/mode')).json()).mode, 'mock', 'a refused switch changes nothing');
    const direct = await run(url, 'UC1', { mode: 'live' }); assert.equal(direct.status, 403); assert.equal(direct.body.error, 'live_not_allowed');
    assert.equal((await (await put(url, '/api/mode', { mode: 'mock' })).json()).mode, 'mock');
  }, { env: { ...MOCK_OK, AAG_ALLOW_LIVE: '0' } });
  await withServer(async (url) => {
    const r = await put(url, '/api/mode', { mode: 'live' }); assert.equal(r.status, 200); assert.equal((await r.json()).mode, 'live');
    const out = await run(url, 'UC12');
    assert.equal(out.status, 503); assert.equal(out.body.error, 'live_not_configured'); assert.match(out.body.detail, /PINGONE_ENVIRONMENT_ID/);
    assert.equal(out.body.live.status, 'needs-flag'); assert.equal(out.body.live.needs, 'ff_dpop');
    const back = await run(url, 'UC12', { mode: 'mock' }); assert.equal(back.status, 403, 'a live IDP turns the mock persona sign-in off, so a mock run is refused too'); assert.equal(back.body.error, 'mock_signin_refused');
    assert.equal((await (await get(url, '/api/mode', { 'x-workspace': 'other' })).json()).mode, 'mock', 'another workspace is still in mock');
    assert.equal((await (await get(url, '/api/runs')).json()).count, 0, 'a refused live run leaves no history');
  }, { env: { ALLOW_MOCK_SIGNIN: '1', AAG_ALLOW_LIVE: '1', IDP: 'pingone' } });
  await withServer(async (url) => {
    assert.equal((await put(url, '/api/mode', { mode: 'live' }, { 'x-forwarded-host': 'x' })).status, 403, 'behind a proxy');
    assert.equal((await put(url, '/api/mode', { mode: 'live' })).status, 403, 'non-loopback bind');
  }, { env: { AAG_ALLOW_LIVE: '1', IDP: 'pingone' }, bind: '0.0.0.0' });
  await withServer(async (url) => {
    const r = await put(url, '/api/mode', { mode: 'live' }); assert.equal(r.status, 403); assert.match((await r.json()).detail, /supports IDP=pingone only/);
  }, { env: { AAG_ALLOW_LIVE: '1', IDP: 'pingfederate' } });
});

test('PUT /api/mode: bad mode 400, unknown field 400, a non-object body 400', async () => {
  await withServer(async (url) => {
    for (const b of [{ mode: 'prod' }, { mode: 1 }, {}, { mode: ['mock'] }, { mode: 'mock', x: 1 }]) assert.equal((await put(url, '/api/mode', b)).status, 400, JSON.stringify(b));
    assert.equal((await put(url, '/api/mode', [1])).status, 400);
  });
});

test('Reset clears this workspace only, and puts its mode back', async () => {
  await withServer(async (url) => {
    await run(url, 'UC1', {}, W('one')); await run(url, 'UC6', {}, W('one')); await run(url, 'UC1', {}, W('two'));
    assert.equal((await (await get(url, '/api/runs', W('one'))).json()).count, 2);
    const r = await post(url, '/api/reset', {}, W('one')); assert.deepEqual(await r.json(), { reset: 'ok', workspace: 'one' });
    assert.equal((await (await get(url, '/api/runs', W('one'))).json()).count, 0);
    assert.equal((await (await get(url, '/api/runs', W('two'))).json()).count, 1);
    assert.equal((await run(url, 'UC1', {}, W('one'))).body.seq, 1, 'the counter restarts');
    assert.equal((await post(url, '/api/reset', { x: 1 })).status, 400);
    assert.equal((await post(url, '/api/reset', {}, W('never-used'))).status, 200);
  });
  const ws = createWorkspaces({ defaultMode: 'mock' });
  await ws.write('m', (s) => { s.mode = 'live'; s.runs.push({}); });
  await ws.reset('m'); assert.deepEqual(ws.peek("m"), { mode: "mock", seq: 0, runs: [], lastRun: null });
  await ws.reset('absent'); assert.equal(ws.size(), 1, 'resetting an unknown workspace creates nothing');
});

test('the workspace id: default, valid ids kept apart, bad or credential-looking ids refused (400) without echo', async () => {
  await withServer(async (url) => {
    assert.equal((await run(url, 'UC1')).body.workspace, 'default');
    assert.equal((await run(url, 'UC1', {}, W('team-a'))).body.workspace, 'team-a');
    for (const bad of ['UPPER', 'has space', 'x'.repeat(41), '', 'a/b', 'deadbeef'.repeat(6), 'abcdefghij1234567890klmnop']) {
      const r = await run(url, 'UC1', {}, { 'x-workspace': bad }); assert.equal(r.status, 400, bad); assert.equal(r.body.error, 'bad_workspace'); assert.ok(!JSON.stringify(r.body).includes(bad || 'zzzz'));
    }
  });
});

test('caps: new workspaces are refused (429) at the cap and nothing is evicted; a workspace holds at most 100 runs (409) until Reset', async () => {
  const ws = createWorkspaces({ max: 2 });
  await withServer(async (url) => {
    assert.equal((await run(url, 'UC1', {}, W('a'))).status, 200); assert.equal((await run(url, 'UC1', {}, W('b'))).status, 200);
    const c = await run(url, 'UC1', {}, W('c')); assert.equal(c.status, 429); assert.equal(c.body.error, 'too_many_workspaces');
    assert.equal((await run(url, 'UC1', {}, W('a'))).status, 200, 'an existing workspace is untouched by the refusal');
    assert.equal((await get(url, '/api/runs', W('a'))).status, 200);
  }, { workspaces: ws });
  await withServer(async (url) => {
    for (let i = 0; i < MAX_RUNS; i++) assert.equal((await run(url, 'UC24', {}, W('full'))).status, 200);
    const over = await run(url, 'UC24', {}, W('full')); assert.equal(over.status, 409); assert.equal(over.body.error, 'workspace_full');
    assert.equal((await (await get(url, '/api/runs', W('full'))).json()).count, MAX_RUNS, 'nothing was dropped to make room');
    await post(url, '/api/reset', {}, W('full'));
    assert.equal((await run(url, 'UC24', {}, W('full'))).status, 200);
  });
});

test('every answer is JSON, every unknown route is a fixed 404 that does not echo the path, errors are fixed text', async () => {
  await withServer(async (url) => {
    for (const [m, p] of [['GET', '/api/nope'], ['DELETE', '/api/run/UC1'], ['PUT', '/api/health'], ['GET', '/nope'], ['GET', '/api/run/UC1'], ['PATCH', '/api/usecases']]) {
      const r = await fetch(`${url}${p}`, { method: m, headers: { origin: url } }); const t = await r.text();
      assert.ok([404, 405].includes(r.status), `${m} ${p} ${r.status}`); assert.doesNotThrow(() => JSON.parse(t), `${m} ${p}: ${t.slice(0, 40)}`); assert.ok(!t.includes('nope') && !t.includes('Cannot'));
    }
    const postNope = await fetch(`${url}/api/nope`, { method: 'POST', headers: { origin: url, 'content-type': 'application/json' }, body: '{}' });
    assert.ok([404, 405].includes(postNope.status), `POST /api/nope ${postNope.status}`);
    const r = await fetch(`${url}/api/${SECRETS.github}`); assert.equal(r.status, 404); assert.ok(!(await r.text()).includes(NEEDLE.github));
    assert.equal((await get(url, '/api/info')).headers.get('x-content-type-options'), 'nosniff');
    const info = await (await get(url, '/api/info')).json();
    assert.equal(info.total, 87); assert.equal(info.guards.mockSignIn, 'allowed'); assert.equal(info.guards.live, 'refused'); assert.deepEqual(info.modes, ['mock', 'live']);
  });
});

test('run responses carry the traceparent header and continue an incoming trace', async () => {
  await withServer(async (url) => {
    const tp = `00-${'12'.repeat(16)}-${'34'.repeat(8)}-01`;
    const r = await post(url, '/api/run/UC6', {}, { traceparent: tp });
    assert.match(r.headers.get('traceparent'), new RegExp(`^00-${'12'.repeat(16)}-[0-9a-f]{16}-01$`));
    const j = await r.json(); assert.equal(j.run.traceId, '12'.repeat(16)); assert.ok(j.run.hops.filter((h) => h.verdict !== 'skip').every((h) => h.traceparent.split('-')[1] === '12'.repeat(16)));
  });
});

test('a run without a valid traceparent starts its own trace: two runs, two trace ids (a missing, malformed or all-zero header)', async () => {
  await withServer(async (url) => {
    const seen = new Set();
    for (const h of [{}, {}, { traceparent: 'nope' }, { traceparent: `00-${'0'.repeat(32)}-${'b'.repeat(16)}-01` }, { traceparent: `00-${'A'.repeat(32)}-${'b'.repeat(16)}-01` }]) {
      const { status, body } = await run(url, 'UC6', {}, h);
      assert.equal(status, 200); assert.match(body.run.traceId, /^[0-9a-f]{32}$/); assert.notEqual(body.run.traceId, '0'.repeat(32));
      assert.ok(body.run.hops.filter((x) => x.verdict !== 'skip').every((x) => x.traceparent.split('-')[1] === body.run.traceId)); // a not-in-path hop never ran: no span
      seen.add(body.run.traceId);
    }
    assert.equal(seen.size, 5, 'every run without a valid header gets a different trace id');
  });
});

test('the use-case list answers fast enough to be a page (all 87 with their text)', async () => {
  await withServer(async (url) => {
    const t = Date.now(); const r = await get(url, '/api/usecases'); const j = await r.json();
    assert.equal(j.total, 87); assert.ok(Date.now() - t < 3000);
  });
});

test('review fix: a guided run over HTTP reports computed false and matchesExpected null', async () => {
  await withServer(async (url) => {
    const { status, body } = await run(url, 'UC-LEARN1');
    assert.equal(status, 200); assert.equal(body.run.computed, false); assert.equal(body.run.matchesExpected, null); assert.equal(body.run.kind, 'guided');
  });
});

test('step 2: every use case says whether it is guided (33) or computed (54), and agrees with what a run then does; labInputs are the lab-invented inputs', async () => {
  await withServer(async (url) => {
    const j = await (await get(url, '/api/usecases')).json();
    const all = j.tracks.flatMap((t) => t.usecases);
    assert.equal(all.filter((u) => u.guided).length, 33); assert.equal(all.filter((u) => !u.guided).length, 54);
    for (const id of ['UC1', 'UC7', 'UC-LEARN2', 'UC43']) {
      const u = all.find((x) => x.id === id);
      const r = (await run(url, id)).body;
      assert.equal(r.run.kind === 'guided', u.guided, id);
    }
    assert.deepEqual(all.find((u) => u.id === 'UC7').labInputs, { amount: 380, trip: { flight: 'PGA214', from: 'ORD', to: 'DEN', city: 'Denver', day: 'Friday', cabin: 'business' } }, 'the default (airline) pack stages its own booking');
    const bankUc7 = await (await get(url, '/api/usecases/UC7?vertical=banking')).json(); assert.deepEqual(bankUc7.usecase.labInputs, { amount: 600 });
    assert.deepEqual(all.find((u) => u.id === 'UC5').labInputs, { event: 'insufficient-scope' });
    assert.deepEqual(all.find((u) => u.id === 'UC1').labInputs, {});
    // a copy: the engine's table is not reachable through the answer
    const again = await (await get(url, '/api/usecases/UC7?vertical=banking')).json(); assert.deepEqual(again.usecase.labInputs, { amount: 600 });
  });
});

test('step 2: the built web app is served from the same origin with a same-origin CSP, any non-API path gets the page, and /api never does', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cal-dist-'));
  fs.writeFileSync(path.join(dir, 'index.html'), `<!doctype html><title>${AIRLINE.shortName} Agent Governance Demo Lab</title><div id="root"></div>`);
  fs.mkdirSync(path.join(dir, 'assets')); fs.writeFileSync(path.join(dir, 'assets', 'a.js'), 'export {}');
  try {
    await withServer(async (url) => {
      const page = await get(url, '/');
      assert.equal(page.status, 200); assert.ok((await page.text()).includes(`${AIRLINE.shortName} Agent Governance Demo Lab`));
      const csp = page.headers.get('content-security-policy');
      assert.match(csp, /default-src 'self'/); assert.match(csp, /script-src 'self'/); assert.match(csp, /connect-src 'self'/); assert.match(csp, /frame-ancestors 'none'/);
      assert.ok(!/unsafe-eval|https?:/.test(csp), 'no eval and no foreign origin in the CSP');
      assert.equal((await get(url, '/assets/a.js')).status, 200);
      assert.match(await (await get(url, '/page-consent')).text(), /<div id="root">/);
      const miss = await get(url, '/api/nope'); assert.equal(miss.status, 404); assert.deepEqual(await miss.json(), { error: 'not_found' });
      assert.ok((await get(url, '/api/health')).headers.get('content-security-policy'), 'API answers carry it too');
    }, { webDist: dir });
    await withServer(async (url) => { assert.equal((await get(url, '/')).status, 404, 'no build, no page'); });
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('rule 19: POST /api/mode switches source; Real is 409 while the live guards refuse; GET /api/info reports source and realAvailable', async () => {
  await withServer(async (url) => {
    const info = await (await get(url, '/api/info')).json();
    assert.equal(info.source, 'mock'); assert.equal(info.realAvailable, false);
    const bad = await post(url, '/api/mode', { source: 'sideways' }); assert.equal(bad.status, 400);
    const extra = await post(url, '/api/mode', { source: 'mock', extra: 1 }); assert.equal(extra.status, 400);
    const refused = await post(url, '/api/mode', { source: 'real' }); assert.equal(refused.status, 409);
    const refusedJson = await refused.json();
    assert.match(refusedJson.message, /^Real is not configured: fill PINGONE_ENVIRONMENT_ID, AAG_USER_CLIENT_ID, AAG_USER_CLIENT_SECRET, AAG_AGENT_CLIENT_ID, AAG_AGENT_CLIENT_SECRET, AAG_DEMO_USERNAME in this app's \.env.*need a PingOne environment \(PINGONE_ENVIRONMENT_ID and the AAG_\* apps\)\.$/, 'no settings: the 409 names the full-Real settings to fill in (the gateway trio is optional) and says Real needs a PingOne environment');
    assert.ok(!/PingFederate/.test(refusedJson.message), 'the refusal does not talk about PingFederate (the lab cannot tell who has it)');
    assert.match((await (await get(url, '/api/info')).json()).real.note, /PingFederate is not wired into this lab yet\.$/, '/api/info keeps the PingFederate note');
    assert.equal((await (await get(url, '/api/info')).json()).source, 'mock', 'a refused switch changes nothing');
    const ok = await post(url, '/api/mode', { source: 'mock' }); assert.equal(ok.status, 200); assert.equal((await ok.json()).source, 'mock');
  });
  await withServer(async (url) => {
    const switched = await post(url, '/api/mode', { source: 'real' }); assert.equal(switched.status, 200); assert.equal((await switched.json()).source, 'real');
    assert.equal((await (await get(url, '/api/info')).json()).realAvailable, true);
    const info = await (await get(url, '/api/info')).json();
    assert.ok(!('environmentId' in info.liveSettings), 'info never leaks settings values');
    const back = await post(url, '/api/mode', { source: 'mock' }); assert.equal(back.status, 200); assert.equal((await back.json()).source, 'mock');
  }, { env: { AAG_ALLOW_LIVE: '1', IDP: 'pingone' }, live: configuredLive() });
});

// FAKE settings only (fakePingone.js); no test here makes a call, so nothing reaches PingOne.
const configuredLive = () => createLive({ config: liveConfig(settingsFor(), {}) });

test('owner 2026-11-10 (option a): Real is available when the PingOne settings are complete, with no opt-in; unavailable (409, names the gaps) when they are not', async () => {
  await withServer(async (url) => {
    const info = await (await get(url, '/api/info')).json();
    assert.equal(info.realAvailable, true); assert.equal(info.guards.live, 'allowed'); assert.equal(info.guards.mockSignIn, 'allowed');
    assert.equal((await (await get(url, '/api/mode')).json()).liveReason, null);
  }, { env: MOCK_OK, live: configuredLive() });
  const missing = ['PINGONE_ENVIRONMENT_ID', 'PINGONE_CLIENT_SECRET'];
  await withServer(async (url) => {
    assert.equal((await (await get(url, '/api/info')).json()).realAvailable, false);
    const m = await (await get(url, '/api/mode')).json(); assert.equal(m.live, 'refused'); assert.match(m.liveReason, /fill PINGONE_ENVIRONMENT_ID, AAG_USER_CLIENT_ID, .* in this app's \.env/, 'the how-to names the full-Real settings (owner 2026-11-10)');
    const r = await post(url, '/api/mode', { source: 'real' }); assert.equal(r.status, 409); assert.match((await r.json()).message, /PINGONE_ENVIRONMENT_ID, AAG_USER_CLIENT_ID/);
  }, { env: MOCK_OK, live: createLive({ config: liveConfig({ PINGONE_CLIENT_ID: 'cid' }, {}), missing }) });
  await withServer(async (url) => {
    assert.equal((await (await get(url, '/api/info')).json()).realAvailable, false, 'AAG_ALLOW_LIVE=0 is the OFF switch');
    const r = await post(url, '/api/mode', { source: 'real' }); assert.equal(r.status, 409); assert.match((await r.json()).message, /AAG_ALLOW_LIVE=0/);
  }, { env: { ...MOCK_OK, AAG_ALLOW_LIVE: '0' }, live: configuredLive() });
});

test('the toggle switches Mock -> Real -> Mock -> Real at runtime with no restart, and the mock sign-in still runs Mock with the PingOne settings present', async () => {
  await withServer(async (url) => {
    for (const source of ['real', 'mock', 'real', 'mock']) {
      const r = await post(url, '/api/mode', { source }); assert.equal(r.status, 200, source); assert.equal((await r.json()).source, source);
      assert.equal((await (await get(url, '/api/info')).json()).source, source);
      assert.equal((await (await get(url, '/api/mode')).json()).mode, source === 'real' ? 'live' : 'mock');
    }
    const mock = await run(url, 'UC1'); assert.equal(mock.status, 200, 'IDP unset: the mock persona sign-in works in Mock'); assert.equal(mock.body.run.mode, 'mock');
  }, { env: MOCK_OK, live: configuredLive() });
});

test('reel depth: the run API takes brain and said; bad types are refused; a hostile said stays inert data on the prompt hop only', async () => {
  await withServer(async (url) => {
    for (const body of [{ brain: 'gpt' }, { brain: 1 }, { said: 5 }, { said: ['x'] }, { said: 'x'.repeat(401) }, { said: null }]) {
      const r = await run(url, 'UC1', body);
      assert.equal(r.status, 400, JSON.stringify(body).slice(0, 40)); assert.match(r.body.error, /^bad_(brain|said)$/);
    }
    const said = '<script>alert(1)</script>\u0000\u0007\u001b[2J show my balance';
    const r = await run(url, 'UC1', { said, brain: 'llama' });
    assert.equal(r.status, 200); assert.equal(r.body.run.outcome, 'PERMIT');
    const hops = r.body.run.hops;
    assert.equal(hops.find((h) => h.kind === 'prompt').request.body.message, '<script>alert(1)</script> [2J show my balance', 'JSON data: control characters become spaces, the markup stays text');
    assert.deepEqual(hops.filter((h) => JSON.stringify(h).includes('<script>')).map((h) => h.kind), ['prompt']);
    const { narration, tokens } = r.body.run;
    assert.ok(!JSON.stringify({ narration, tokens }).includes('<script>'));
    assert.equal(hops.find((h) => h.kind === 'agent-receive').response.body.routing, 'llama.cpp picked “Delegated access (consent only)” (local model)');
    const ok = await run(url, 'UC1', { said: 'x'.repeat(400), brain: 'scripted' });
    assert.equal(ok.status, 200);
  });
});
