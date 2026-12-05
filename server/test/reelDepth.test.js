// Reel depth: a flow run emits AI-DEMO2's step list (buildTraceSteps order): the frame, the chain with Authorize before the gateway, the
// reply, then the steps AI-DEMO2 lists as not in this run (verdict skip).
import test from 'node:test';
import assert from 'node:assert/strict';
import { MANIFEST, findUseCase } from '../src/manifest.js';
import { VERTICALS } from '../src/cast.js';
import { runUseCase, isFlow, REEL_TABLES } from '../src/flow.js';
import { situationOf } from '../src/situations.js';
import { ucReplyFor } from '../src/replies.js';
import { validateHop } from '../src/vendor/hopDetail.mjs';
import CATALOG from '../src/vendor/hop-catalog.json' with { type: 'json' };

const go = (id, vertical = 'banking', extra = {}) => runUseCase(findUseCase(id), { cast: VERTICALS[vertical], vertical, seed: 'run', ...extra });
const ran = (r) => r.hops.filter((h) => h.verdict !== 'skip');
const ranKinds = (r) => ran(r).map((h) => h.kind);
const skipOf = (r, kind) => r.hops.find((h) => h.verdict === 'skip' && h.kind === kind);
const SKIP_ORDER = ['step-up', 'intent-binding-verified', 'vault-key-inject', 'api-key-swap', 'database-query'];
const { PLANS, CALLS_TOOL, API_KEY_PATH, A2A_PROTOCOL } = REEL_TABLES;
const everyRun = function* () {
  for (const vertical of Object.keys(VERTICALS)) for (const uc of MANIFEST.usecases.filter(isFlow)) yield { at: `${vertical} ${uc.id}`, vertical, uc, r: runUseCase(uc, { cast: VERTICALS[vertical], vertical, seed: 'run' }) };
};

test('UC1 banking: the exact AI-DEMO2 order of the hops that ran, then the not-in-path list', () => {
  const r = go('UC1');
  // consent stays where the lab has it: before the agent token, right after the plan (AI-DEMO2 records consent outside the reel).
  assert.deepEqual(ranKinds(r), ['website', 'sign-in', 'prompt', 'agent-receive', 'tools-list-challenge', 'tools-list', 'llm-plan', 'consent', 'actor-token', 'token-exchange', 'authorize-decision', 'tools-call-challenge', 'gateway-check', 'tool-dispatched', 'api-call', 'agent-reply']);
  assert.deepEqual(r.hops.filter((h) => h.verdict === 'skip').map((h) => h.kind), SKIP_ORDER);
  assert.deepEqual(r.hops.map((h) => h.n), r.hops.map((_, i) => i + 1));
  const prompt = r.hops.find((h) => h.kind === 'prompt');
  assert.deepEqual(prompt.request.body, { message: 'show my balance' });
  assert.equal(prompt.request.headers.authorization, undefined);
  const site = r.hops.find((h) => h.kind === 'website');
  assert.equal(site.request.method, 'GET'); assert.match(site.request.headers.cookie, /^cal_session=mock-/); assert.equal(site.request.headers.authorization, undefined);
  const plan = r.hops.find((h) => h.kind === 'llm-plan');
  assert.equal(plan.from, 'agent'); assert.equal(plan.to, 'llm');
  assert.equal(plan.request.body.model, 'scripted-intent-match (mock)'); assert.deepEqual(plan.response.body.tool_calls, [{ name: 'get_account_balance', arguments: {} }]);
  assert.deepEqual(r.hops.find((h) => h.kind === 'agent-receive').kv, [['routing', 'Scripted intent match'], ['matched use case', 'Delegated access (consent only)']]);
  const az = r.hops.find((h) => h.kind === 'authorize-decision');
  assert.equal(az.from, 'bff'); assert.equal(az.to, 'authorize');
  const api = r.hops.find((h) => h.kind === 'api-call');
  assert.equal(api.from, 'mcp'); assert.equal(api.to, 'api'); assert.match(api.request.headers.authorization, /^Bearer eyJ/);
  assert.equal(api.request.headers.authorization, r.hops.find((h) => h.kind === 'tool-dispatched').request.headers.authorization, 'the delegated token');
  // The reply is get_account_balance's own answer (data/replies.json), a sentence with the lab-invented balance, and the tool hop carries it.
  const said = r.hops.find((h) => h.kind === 'agent-reply').response.body.reply;
  assert.equal(said, 'Your checking balance is $4,250.00, and your savings balance is $12,800.00.');
  assert.equal(r.hops.find((h) => h.kind === 'tool-dispatched').request.body.params.name, 'get_account_balance');
  assert.equal(r.hops.find((h) => h.kind === 'tool-dispatched').response.body.result.content[0].text, `${said} (lab-invented values)`);
});

test('every flow use case in every full vertical keeps the AI-DEMO2 shape', () => {
  let runs = 0;
  for (const { at, vertical, uc, r } of everyRun()) {
    runs++;
    const sit = situationOf(uc.id);
    const k = ranKinds(r);
    const head = sit.public ? ['website', 'prompt', 'agent-receive'] : ['website', 'sign-in', 'prompt', 'agent-receive'];
    assert.deepEqual(k.slice(0, head.length), head, at);
    // Only a run whose agent plans a tool call lists its tools and plans; the rest go from agent-receive straight to the chain.
    const plan = PLANS.has(uc.id) ? [...(sit.public ? [] : ['tools-list-challenge']), 'tools-list', 'llm-plan'] : [];
    assert.deepEqual(k.slice(head.length, head.length + plan.length), plan, at);
    for (const f of ['tools-list-challenge', 'tools-list', 'llm-plan']) if (!plan.includes(f)) assert.ok(!k.includes(f), `${at}: ${f} on a run that plans no tool call`);
    // Authorize before the gateway, when both run.
    const az = k.indexOf('authorize-decision'), gw = k.indexOf('gateway-check');
    if (az >= 0 && gw >= 0) assert.ok(az < gw, `${at}: authorize-decision before gateway-check`);
    const ch = k.indexOf('tools-call-challenge');
    if (ch >= 0) assert.equal(k[ch + 1], 'gateway-check', at);
    // A gateway that forwarded the call is always followed by the tool, before any other gateway check.
    ran(r).forEach((h, i, all) => {
      if (h.kind !== 'gateway-check' || h.verdict !== 'ok') return;
      const rest = all.slice(i + 1).map((x) => x.kind);
      const nextGw = rest.indexOf('gateway-check');
      assert.ok(rest.slice(0, nextGw < 0 ? undefined : nextGw).includes('tool-dispatched'), `${at}: hop ${h.n} forwarded with no tool after it`);
    });
    // Every dispatched tool reaches its back end: the bearer api-call, or the API-key path drawn before it.
    const td = k.indexOf('tool-dispatched');
    if (td >= 0 && API_KEY_PATH.has(uc.id)) assert.deepEqual(k.slice(td - 2, td), ['vault-key-inject', 'api-key-swap'], at);
    if (td >= 0) assert.equal(k[td + 1], 'api-call', at);
    // An obligation always draws a real step-up hop right after the decision.
    const ob = ran(r).find((h) => h.kind === 'authorize-decision' && h.verdict === 'obligation');
    if (ob) assert.equal(k[k.indexOf('authorize-decision') + 1], 'step-up', at); else assert.ok(!k.includes('step-up'), at);
    // Skip hops all come after every hop that ran, in AI-DEMO2's order, and never repeat a kind that ran.
    const firstSkip = r.hops.findIndex((h) => h.verdict === 'skip');
    assert.ok(firstSkip > 0, at);
    assert.ok(r.hops.slice(firstSkip).every((h) => h.verdict === 'skip'), `${at}: skips are last`);
    const skips = r.hops.slice(firstSkip).map((h) => h.kind);
    // hitl-receipt is skipped only in an airline run that books (UC48 CONSTRAINED: nobody is asked); in every other run it is drawn as the hold it is
    assert.deepEqual(skips, [...SKIP_ORDER.slice(0, 1), 'hitl-receipt', ...SKIP_ORDER.slice(1)].filter((s) => skips.includes(s)), `${at}: skip order`);
    if (skips.includes('hitl-receipt')) assert.ok(vertical === 'airlines' && uc.id === 'UC48' && !k.includes('hitl-receipt'), `${at}: only an airline UC48 that booked skips hitl-receipt`);
    for (const s of SKIP_ORDER) assert.notEqual(k.includes(s), skips.includes(s), `${at}: ${s} is either run or listed as skipped`);
    for (const h of r.hops.slice(firstSkip)) { assert.deepEqual(h.request, {}); assert.ok(h.note && /^No /.test(h.note), `${at}: ${h.kind} says why`); assert.equal(h.fact, 'not in this path'); }
    // A reply only on a finished run, built from the tool result or the run's own narration: never a bare "Done".
    const stopped = k.includes('tool-refused') || k.includes('tool-held') || r.outcome === 'CIBA';
    assert.equal(k.includes('agent-reply'), !stopped, `${at}: reply`);
    if (!stopped) {
      assert.equal(k.at(-1), 'agent-reply', at);
      const text = ran(r).at(-1).response.body.reply;
      assert.doesNotMatch(text, /^Done[.!]?$/, at); // never a bare "Done": a write says what was done ("Done: $150 moved ...")
      assert.ok(text.length > 20, at);
      // The airline pack answers the explanation use case in its own words (byUseCase, review fix): a sentence that claims no tool ran, so it is checked against the data.
      const own = r.vertical === 'airlines' ? ucReplyFor({ cast: VERTICALS.airlines, vertical: 'airlines', persona: r.persona, uc: r.useCase.id }) : null;
      if (td < 0 && own) assert.equal(text, own, `${at}: ${text}`);
      else if (td < 0) assert.ok(text.startsWith('No tool was called.') && text.includes(r.outcome), `${at}: ${text}`);
      else {
        // The reply is the tool's own lab-invented answer (data/replies.json), never a placeholder that names the tool.
        const toolText = ran(r)[td].response.body.result.content[0].text;
        assert.doesNotMatch(text, /mock result|Here is what I found|\(synthetic\)|\{\{/, `${at}: ${text}`);
        assert.ok(toolText.startsWith(text.split(' A different agent')[0]), `${at}: the reply is the tool's answer`);
        assert.ok(toolText.endsWith('(lab-invented values)'), `${at}: the tool result says its values are lab-invented`);
      }
    }
    // A use case that reaches the MCP server in AI-DEMO2 reaches it here when the run is not refused or held.
    if (CALLS_TOOL.has(uc.id) && !stopped) assert.ok(td >= 0, `${at}: calls a tool`);
    for (const h of r.hops) {
      assert.ok(Object.hasOwn(CATALOG.kinds, h.kind), `${at}: ${h.kind} has a catalog entry`);
      assert.deepEqual(validateHop(h, CATALOG, { tokens: 'raw' }), [], `${at} hop ${h.n} ${h.kind}`);
    }
  }
  assert.equal(runs, 54 * 5);
});

test('skip notes never contradict the hops that ran', () => {
  for (const { at, r } of everyRun()) {
    const k = ranKinds(r);
    const pushed = ran(r).some((h) => JSON.stringify(h.request?.body ?? '').includes('authorization_details'));
    const ib = skipOf(r, 'intent-binding-verified');
    if (ib && /no authorization_details were pushed/.test(ib.note)) assert.ok(!pushed, `${at}: authorization_details were pushed`);
    if (ib && pushed) assert.equal(ib.note, 'No separate intent-binding check ran in this path.', at);
    const su = skipOf(r, 'step-up');
    if (su && /policy decision asked/.test(su.note)) assert.ok(k.includes('authorize-decision'), at);
    if (su && /refused before any policy decision/.test(su.note)) assert.ok(!k.includes('authorize-decision') && k.includes('tool-refused'), at);
    if (su && /no policy decision ran/.test(su.note)) assert.ok(!k.includes('authorize-decision') && !k.includes('tool-refused'), at);
    for (const kind of ['vault-key-inject', 'api-key-swap', 'database-query']) {
      const s = skipOf(r, kind);
      if (!s) continue;
      if (/no tool (call|ran)/.test(s.note)) assert.ok(!k.includes('tool-dispatched'), `${at}: ${kind}`);
      else assert.ok(k.includes('tool-dispatched'), `${at}: ${kind}`);
    }
  }
  // The two cases the review named: authorization_details on the decision (UC14), and a refusal before any decision (UC5).
  assert.equal(skipOf(go('UC14'), 'intent-binding-verified').note, 'No separate intent-binding check ran in this path.');
  assert.equal(skipOf(go('UC5'), 'step-up').note, 'No step-up: the run was refused before any policy decision ran.');
});

test('challenge hops: no Authorization header, 401, WWW-Authenticate with resource_metadata, the RFC 9728 document in kv', () => {
  let seen = 0;
  for (const uc of MANIFEST.usecases.filter(isFlow)) for (const h of go(uc.id).hops.filter((x) => x.kind === 'tools-list-challenge' || x.kind === 'tools-call-challenge')) {
    seen++;
    assert.equal(h.request.headers.authorization, undefined, `${uc.id} ${h.kind}`);
    assert.equal(h.request.body.method, h.kind === 'tools-list-challenge' ? 'tools/list' : 'tools/call');
    assert.equal(h.response.status, 401);
    assert.match(h.response.headers['www-authenticate'], /^Bearer realm="mcp", error="invalid_token", resource_metadata="https:\/\/gateway\.[a-z0-9-]+\.example\/\.well-known\/oauth-protected-resource"$/);
    assert.deepEqual(h.kv.map(([key]) => key), ['resource', 'authorization_servers', 'scopes_supported']);
    assert.equal(h.verdict, 'ok', 'a 401 to an anonymous caller is the expected answer');
  }
  assert.ok(seen > 50, `only ${seen} challenge hops`);
  const pub = go('UC24');
  assert.ok(!pub.hops.some((h) => /challenge/.test(h.kind)));
  assert.equal(pub.hops.find((h) => h.kind === 'tools-list').request.headers.authorization, undefined);
});

test('the tools/list hop carries the user token of the session and the MCP session line', () => {
  const r = go('UC1');
  const tl = r.hops.find((h) => h.kind === 'tools-list');
  assert.equal(tl.request.headers.authorization, `Bearer ${r.tokens.find((t) => /user token/.test(t.label)).raw}`);
  assert.deepEqual(tl.kv[0], ['MCP session', 'initialize -> 2025-11-25 -> notifications/initialized']);
  assert.deepEqual(tl.response.body.result.tools.map((t) => t.name), ['get_account_balance']);
});

test('fidelity: UC3 runs the dispatch leg; UC40 has the agent token first and the full leg; UC33 the API-key path; UC2 the A2A handoff; UC7 a real step-up', () => {
  assert.deepEqual(ranKinds(go('UC3')).slice(-6), ['authorize-decision', 'tools-call-challenge', 'gateway-check', 'tool-dispatched', 'api-call', 'agent-reply']);
  // UC40: the token redeemed from the ID-JAG has no act by design; the gateway requires act only on a delegating exchange's token.
  const forty = go('UC40');
  assert.deepEqual(ranKinds(forty).slice(-10), ['enterprise-managed-mode', 'actor-token', 'id-jag-issued', 'id-jag-redeemed', 'authorize-decision', 'tools-call-challenge', 'gateway-check', 'tool-dispatched', 'api-call', 'agent-reply']);
  assert.equal(forty.outcome, 'PERMIT');
  const gw40 = forty.hops.find((h) => h.kind === 'gateway-check');
  assert.equal(gw40.response.status, 200); assert.ok(!gw40.response.body.checks.some((c) => c.check === 'act'), 'no act check on an ID-JAG token');
  // The act requirement still holds for the impersonation attack: a token without act is refused.
  for (const id of ['UC16']) assert.equal(go(id).hops.find((h) => h.kind === 'gateway-check').response.body.error, 'missing_act', id);
  const k33 = ranKinds(go('UC33'));
  assert.deepEqual(k33.slice(-7), ['tools-call-challenge', 'gateway-check', 'vault-key-inject', 'api-key-swap', 'tool-dispatched', 'api-call', 'agent-reply']);
  const r33 = go('UC33');
  const vault = r33.hops.find((h) => h.kind === 'vault-key-inject'), swap = r33.hops.find((h) => h.kind === 'api-key-swap');
  assert.equal(vault.to, 'credentials'); assert.equal(vault.response.body.api_key, '[write-only]');
  assert.deepEqual(Object.keys(swap.request.headers).sort(), ['traceparent', 'x-api-key', 'x-user-sub']);
  assert.equal(swap.request.headers['x-api-key'], '[write-only]'); assert.equal(swap.request.headers.authorization, undefined);
  const api33 = r33.hops.find((h) => h.kind === 'api-call');
  assert.equal(api33.from, 'mcp'); assert.equal(api33.to, 'api'); assert.equal(api33.request.headers.authorization, undefined);
  assert.equal(api33.request.headers['x-api-key'], '[write-only]'); assert.equal(api33.request.headers['x-user-sub'], go('UC33').tokens[0].claims.sub);
  for (const id of A2A_PROTOCOL) {
    const k = ranKinds(go(id));
    const at = k.indexOf('a2a-exchange-2');
    assert.deepEqual(k.slice(at, at + 3), ['a2a-exchange-2', 'a2a-agent-card', 'a2a-protocol-message'], id);
  }
  const seven = go('UC7');
  const su = seven.hops.find((h) => h.kind === 'step-up');
  assert.equal(su.response.status, 428); assert.equal(su.verdict, 'obligation'); assert.equal(su.response.body.obligation, 'STEP_UP'); assert.match(su.response.body.note, /does not complete the approval/);
  assert.equal(go('UC8').hops.find((h) => h.kind === 'step-up').verdict, 'held');
  assert.equal(go('UC22').hops.find((h) => h.kind === 'step-up').response.status, 202);
});

test('reorder cases: an Authorize refusal stops before the gateway; a held write never meets it; gateway-stage attacks keep their chain', () => {
  const six = ranKinds(go('UC6'));
  assert.deepEqual(six.slice(-2), ['authorize-decision', 'tool-refused']); assert.ok(!six.includes('gateway-check'));
  const seven = ranKinds(go('UC7'));
  assert.deepEqual(seven.slice(-3), ['authorize-decision', 'step-up', 'tool-held']); assert.ok(!seven.includes('gateway-check'));
  for (const id of ['UC15', 'UC16']) {
    const k = ranKinds(go(id));
    assert.deepEqual(k.slice(-2), ['gateway-check', 'tool-refused'], id); assert.ok(!k.includes('authorize-decision'), id);
  }
});

test('brain and said: the prompt hop carries what was typed, the agent names the brain, and nothing else repeats the words', () => {
  const said = 'how much money do I have <script>alert(1)</script>\u0000\u001b[31m';
  for (const brain of ['scripted', 'llama']) {
    const r = go('UC1', 'banking', { brain, said });
    assert.equal(r.outcome, 'PERMIT');
    assert.equal(r.hops.find((h) => h.kind === 'prompt').request.body.message, said);
    const text = JSON.stringify(r);
    assert.equal(text.split(JSON.stringify(said).slice(1, -1)).length - 1, 1, 'said appears once: on the prompt hop');
    assert.ok(!text.includes('<script>alert(1)') || r.hops.filter((h) => JSON.stringify(h).includes('<script>')).map((h) => h.kind).join() === 'prompt');
    const routing = brain === 'llama' ? 'llama.cpp picked “Delegated access (consent only)” (local model)' : 'Scripted intent match';
    assert.equal(r.hops.find((h) => h.kind === 'agent-receive').response.body.routing, routing);
    assert.match(r.hops.find((h) => h.kind === 'llm-plan').note, new RegExp(`^${routing.replace(/[().]/g, '\\$&')}`));
  }
  // No said: the chip text, as before.
  assert.equal(go('UC1').hops.find((h) => h.kind === 'prompt').request.body.message, 'show my balance');
});

test('DELEGATES: where AI-DEMO2 runs the agent token and exchange, the lab exchanges before the first Authorize or gateway call', () => {
  for (const id of REEL_TABLES.DELEGATES) {
    const uc = MANIFEST.usecases.find((u) => u.id === id);
    const kinds = runUseCase(uc, { cast: VERTICALS.banking, vertical: 'banking', seed: 'run' }).hops.filter((h) => h.verdict !== 'skip').map((h) => h.kind);
    const ex = kinds.indexOf('token-exchange');
    const first = kinds.findIndex((k) => k === 'authorize-decision' || k === 'gateway-check');
    assert.ok(ex >= 0, `${id}: has a token exchange`);
    // UC16 is the missing-act attack: it sends no actor token (as in AI-DEMO2). AI-DEMO2 also draws UC14 and UC15 with the exchange only; the lab
    // mints the agent token there too, because its exchange carries an actor and dropping it would change how those attacks are refused.
    if (id === 'UC16') assert.ok(!kinds.includes('actor-token'), 'UC16: no actor token');
    else assert.ok(kinds.indexOf('actor-token') >= 0 && kinds.indexOf('actor-token') < ex, `${id}: the agent token comes before the exchange`);
    if (first >= 0) assert.ok(ex < first, `${id}: the exchange comes before ${kinds[first]}`);
  }
});
