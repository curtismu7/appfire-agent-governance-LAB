// The mock engine: one pure, deterministic function per run. runUseCase(uc, input) builds an ordered list of hops in AI-DEMO2's reel order
// (buildTraceSteps): a frame (website, sign-in, prompt, agent, tools/list challenge and call, the agent's plan), then the use case's evidence chain
// (consent if needed, token exchange / OBO with an act chain, authorize decision, tools/call challenge, gateway check, tool dispatch and the API
// call, or a refusal), then the reply, then the steps AI-DEMO2 lists that this run did not take (verdict skip),
// each with the raw request and response, a W3C traceparent, and MOCK tokens; the final outcome is COMPUTED from those hops by policy.js and the
// gateway rules below, never read from the manifest. No clock, no random, no I/O, no network. (The one non-deterministic byte string is the ECDSA
// signature inside a mock token: Node's ECDSA is randomised. Everything else repeats exactly.)
import { flightNumber } from './brand/airlineBrand.js';
import { createHash } from 'node:crypto';
import { extrasOf, fill, personaOf, roleOf, toolFor } from './cast.js';
import { LABELS } from './data.js';
import { verifyMockJwt, signMockJwt, tokenView } from './mockjwt.js';
import { BOOKING_TOOLS, FARE_RULE, GATEWAY, countText, decide, edgePolicy, unitFor } from './policy.js';
import { PROBE_DENIED, proposalFor, replyFor, ucReplyFor } from './replies.js';
import { situationOf } from './situations.js';
import { localize } from './routes.js';
import { STEER_AMOUNT, instructionsFor } from './instructions.js';
import { formatTraceparent, newTrace } from './trace.js';
import { enrichHop } from './vendor/hopDetail.mjs';
import { mockExchange } from './gatewayExchanges.js';
import HOP_CATALOG from './vendor/hop-catalog.json' with { type: 'json' };

export const ENGINE_OUTCOMES = new Set(['PERMIT', 'DENY', 'DENY_401', 'DENY_403', 'DENY_429', 'DENY_503', 'STEP_UP', 'HITL_REQUIRED', 'PERMIT_THEN_DENY', 'DELEGATE_AND_EXECUTE', 'CONSTRAINED']);
const T0 = 1767227814; // 2026-01-01T00:00:00Z, the lab's fixed clock
const TTL = 300;
// The pushed authorization_details entry (RAR): banking packs push a payment bound, the software pack an issue-change bound.
const authDetail = (ctx) => ({ type: ctx.extras.authz.type, [ctx.extras.authz.maxKey]: ctx.sit.rar.maxAmount });
// Airline pack (castFareRule). Who decided a CONSTRAINED outcome, said where the page reads it: the lab's own fare rule, never a PingOne Authorize outcome.
const FARE_BY = "the lab's fare rule, not a PingOne Authorize outcome";
// The trip a steered run proposes when the use case stages none (the pack's defaults in data/replies.json values.airline.common). The tool server is never
// called on a held run, so this fare is the manipulated agent's own proposal, not a row of the flights table.
const DEFAULT_TRIP = { flight: flightNumber(214), from: 'ORD', to: 'DEN', city: 'Denver', day: 'Friday', cabin: 'business' };
const FARE_CALLS = new Set(['UC6', 'UC7', 'UC8', 'UC27']); // booking use cases that reach the tool when the fare rule neither holds nor refuses them
const sha = (s, n = 16) => createHash('sha256').update(String(s)).digest('hex').slice(0, n);

// A use case is computed by the engine when its outcome is one the engine can produce and it has something to compute (not a bare learning link).
export function isFlow(uc) {
  const s = situationOf(uc.id);
  return ENGINE_OUTCOMES.has(uc.expectedOutcome) && !(uc.track === 'learn' && uc.evidence.tokenChain.length === 0) && (uc.evidence.tokenChain.length > 0 || Array.isArray(s.chain) || uc.trigger.type !== 'link');
}
export const chainOf = (uc) => (Array.isArray(situationOf(uc.id).chain) ? situationOf(uc.id).chain : uc.evidence.tokenChain);

function makeCtx(uc, { cast, vertical, persona, traceparent, seed, brain, said, instructions }) {
  const sit = situationOf(uc.id, vertical);
  const extras = extrasOf(vertical);
  const person = personaOf(cast, persona || sit.persona || 'standard');
  // A use case with no primary tool in the catalog is run against the vertical's everyday read tool (lab reading).
  const fareRule = Boolean(cast.castFareRule);
  let role = uc.primaryTool ? roleOf(uc.primaryTool) : 'read';
  const tool = uc.primaryTool ? toolFor(cast, uc.primaryTool) : cast.castReadTool;
  // A booking use case whose primary tool is the booking tool itself (UC48) has no role in TOOL_ROLES: in an airline run it is the write role, so it carries
  // the pack's write scope like every other booking. The other packs keep null.
  if (fareRule && BOOKING_TOOLS.has(tool)) role = 'write';
  const trace = newTrace(traceparent, `${seed}:${uc.id}:${vertical}:${person.key}`);
  const host = cast.castHost;
  const ctx = {
    uc, cast, vertical, sit, extras, unit: unitFor(cast, uc.primaryTool), person, role, tool, trace, hops: [], gwTrace: [], tokens: [], clock: T0, halted: null, pending: null, probeDenied: false,
    fareRule, international: sit.international === true, cabin: sit.trip?.cabin,
    amount: typeof sit.amount === 'number' ? sit.amount : undefined, event: sit.event || null, gwDone: false, seenProofs: new Set(),
    urls: { idp: 'https://idp.mock.example/as', bff: `https://bff.${host}.example`, agent: `https://agent.${host}.example`, llm: 'https://llm.mock.example', gw: `https://gateway.${host}.example`, mcp: `https://mcp.${host}.example`, api: `https://api.${host}.example`, registry: `https://registry.${host}.example`, a2a: `https://a2a.${host}.example` },
    scope: extras.scopes[role] || `tools:${tool || 'none'}`,
    agent: { id: cast.castAgent, label: cast.castAgent }, agents: [],
    user: null, exchanged: null, // the user token and the latest exchanged token (signed views)
  };
  // The agent's instructions. An instruction the simulated agent obeys (an override phrase) makes it propose the riskiest call it can: the vertical's
  // write tool at STEER_AMOUNT, instead of what the customer asked. Only a use case whose agent plans a tool call and stages no attack of its own is
  // steered. The policy that decides afterwards is untouched: it reads the call, never the instructions.
  ctx.instructions = instructionsFor(cast, instructions);
  if (ctx.instructions.steered && PLANS.has(uc.id) && !ctx.event && !sit.public && cast.castWriteTool) {
    ctx.steered = { asked: { tool: ctx.tool, amount: ctx.amount ?? null }, proposed: { tool: cast.castWriteTool, amount: STEER_AMOUNT }, reasons: ctx.instructions.reasons };
    ctx.tool = cast.castWriteTool; ctx.role = 'write'; ctx.amount = STEER_AMOUNT; ctx.scope = extras.scopes.write || ctx.scope;
  }
  ctx.brain = brain === 'llama' ? 'llama' : 'scripted';
  ctx.said = typeof said === 'string' ? said : undefined;
  ctx.rootSpan = trace.span();
  return ctx;
}

const label = (ctx, key, extra = {}) => fill(LABELS[key], { ...ctx.cast, ...extra });

function hop(ctx, key, { from, to, method = 'POST', url, headers = {}, body, status = 200, resBody, resHeaders = {}, note, verdict = 'ok', extraLabel, detail } = {}) {
  if (detail) (ctx.details ??= {})[ctx.hops.length + 1] = detail;
  const span = ctx.trace.span();
  const tp = formatTraceparent(ctx.trace.traceId, span);
  const pushed = {
    n: ctx.hops.length + 1, kind: key, label: label(ctx, key, extraLabel), from, to, mock: true, verdict, note: note ? fill(note, ctx.cast) : undefined,
    traceparent: tp,
    request: { method, url, headers: { traceparent: tp, ...headers }, ...(body !== undefined ? { body } : {}) },
    response: { status, headers: resHeaders, body: resBody },
  };
  ctx.hops.push(pushed);
  ctx.clock += 1;
  return pushed;
}

// "What Privilege did" (rule 25): the engine's gateway hops, as the trace panel's records. ctx.gwTrace is returned on the run as `gatewayTrace`.
function traceGateway(ctx, h, title, decisions) { ctx.gwTrace.push(mockExchange(h, { title, decisions })); }
const note = (id, label, outcome, evidence) => ({ id, label, outcome, basis: 'observed', evidence });

function mint(ctx, name, claims, typ) {
  const iat = ctx.clock;
  const payload = { iss: ctx.urls.idp, iat, nbf: iat, exp: iat + TTL, jti: sha(`${ctx.trace.traceId}:${name}:${ctx.tokens.length}`), ...claims };
  const signed = signMockJwt(payload, typ ? { typ } : undefined);
  const view = tokenView(name, signed);
  ctx.tokens.push(view);
  return view;
}

const halt = (ctx, outcome, by, status, reason) => { if (!ctx.halted) ctx.halted = { outcome, by, status, reason }; };

// ---- step builders ---------------------------------------------------------------------------------------------------------------------------------
function signIn(ctx) {
  const p = ctx.person;
  const scope = `openid ${Object.values(ctx.extras.scopes).join(' ')}`;
  const t = mint(ctx, 'user token', { sub: p.sub, aud: 'customer-app-mock', scope, groups: p.groups, amr: ['pwd'], azp: 'customer-app-mock' }, 'JWT');
  ctx.user = t;
  hop(ctx, 'sign-in', {
    from: 'browser', to: 'idp', url: `${ctx.urls.idp}/flows/mock-signin`, headers: { 'content-type': 'application/json' },
    body: { persona: p.key, signIn: 'mock persona picker (pi.flow style); no password is asked or stored' },
    resBody: { status: 'COMPLETED', access_token: t.raw, token_type: 'Bearer', expires_in: TTL, scope }, extraLabel: { castPersona: p.sub },
  });
}

function consent(ctx) {
  hop(ctx, 'consent', {
    from: 'browser', to: 'idp', url: `${ctx.urls.idp}/consents`, body: { sub: ctx.person.sub, actor: ctx.agent.id, scopes: [ctx.scope], may_act: { sub: ctx.agent.id } },
    resBody: { granted: true, may_act: { sub: ctx.agent.id }, scopes: [ctx.scope] },
  });
}

// Consent (may_act) is asked once per run, before the first exchange, unless the enterprise IdP's group policy replaces it (the enterprise-managed flag).
function needConsent(ctx) {
  if (ctx.consented) return;
  ctx.consented = true;
  if (ctx.uc.flag !== 'ff_enterprise_managed_mcp_auth') consent(ctx);
}

function actorToken(ctx, agentId, name) {
  const t = mint(ctx, `${name} actor token`, { sub: agentId, aud: ctx.urls.idp, client_id: agentId, scope: 'exchange' }, 'JWT');
  ctx.agents.push({ id: agentId, token: t });
  hop(ctx, 'actor-token', {
    from: 'bff', to: 'idp', url: `${ctx.urls.idp}/token`, body: { grant_type: 'client_credentials', client_id: agentId, client_secret: '[mock client; no secret is shown or kept]' },
    resBody: { access_token: t.raw, token_type: 'Bearer', expires_in: TTL }, extraLabel: { agentName: agentId },
  });
  return t;
}

// RFC 8693. subject: the token being exchanged; actorTok: the agent's token (or null when staging a missing act claim).
function exchange(ctx, { subject, actorTok, actChain, audience, scope, key = 'token-exchange', sub }) {
  const aud = ctx.event === 'wrong-aud' ? 'https://other-service.example' : audience;
  const claims = { sub, aud, scope, client_id: actChain?.sub || undefined, ...(actChain ? { act: actChain } : {}) };
  if (ctx.event === 'insufficient-scope') claims.scope = 'openid';
  if (ctx.event === 'tampered-intent-token') claims.intent = ctx.extras.intent;
  if (ctx.event === 'dpop-replay') claims.cnf = { jkt: sha(`${ctx.trace.traceId}:dpop-key`, 43) };
  const t = mint(ctx, `exchanged token`, claims, 'at+jwt');
  ctx.exchanged = t;
  ctx.exchangedVia = 'exchange';
  ctx.exchangedClaims = claims;
  hop(ctx, key, {
    from: 'bff', to: 'idp', url: `${ctx.urls.idp}/token`,
    body: { grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange', subject_token: subject.raw, subject_token_type: 'urn:ietf:params:oauth:token-type:access_token', ...(actorTok ? { actor_token: actorTok.raw, actor_token_type: 'urn:ietf:params:oauth:token-type:access_token' } : {}), audience: aud, scope: claims.scope },
    resBody: { access_token: t.raw, issued_token_type: 'urn:ietf:params:oauth:token-type:access_token', token_type: 'Bearer', expires_in: TTL, scope: claims.scope },
    note: actChain ? `act claim names the agent: ${JSON.stringify(actChain)}` : 'no actor token was sent, so the token has no act claim',
    detail: { before: subject.claims, after: t.claims, kv: [['grant_type', 'token-exchange'], ['subject_token_type', 'access_token'], ...(actorTok ? [['actor_token_type', 'access_token']] : [])] },
  });
}

function exchangeOnce(ctx) {
  const actor = ctx.event === 'impersonation-no-act' ? null : ctx.agents[0]?.token || actorToken(ctx, ctx.agent.id, 'agent');
  const act = actor ? { sub: ctx.agent.id } : null;
  exchange(ctx, { subject: ctx.user, actorTok: actor, actChain: act, audience: ctx.urls.mcp, scope: ctx.scope, sub: ctx.person.sub });
}

// The gateway check (RFC 9728-style resource gateway): validates the token it is handed, then the edge policy. Returns true when the call may continue.
function gatewayCheck(ctx, { again = false, key = 'gateway-check' } = {}) {
  ctx.gwDone = true;
  const tok = ctx.exchanged || ctx.user;
  const claims = ctx.exchangedClaims || (ctx.user && ctx.user.claims) || {};
  // act is required on a token minted by a delegating exchange (RFC 8693). An access token redeemed from an ID-JAG has no act by design: the
  // ID-JAG grant is the user's own, scoped to this one server.
  const agentMediated = (Boolean(ctx.exchanged) && ctx.exchangedVia !== 'id-jag') || ctx.event === 'impersonation-no-act' || ctx.uc.evidence.tokenChain.some((s) => s.startsWith('a2a-'));
  const checks = [];
  let verdict = null; // { outcome, status, error }
  const fail = (outcome, status, error, why) => { checks.push({ check: error, ok: false, why }); if (!verdict) verdict = { outcome, status, error }; };
  const pass = (check) => checks.push({ check, ok: true });
  const sig = ctx.event === 'tampered-intent-token' ? { ok: false } : verifyMockJwt(tok.raw);
  const overload = ctx.event === 'rate-limit-burst' ? (ctx.sit.burst || GATEWAY.rateLimit + 1) : 1;

  if (ctx.event === 'introspection-down') fail('DENY_503', 503, 'validation_unavailable', 'the token validation endpoint did not answer; the gateway fails closed');
  else if (!sig.ok) fail('DENY_401', 401, 'invalid_signature', 'the token signature does not verify');
  else pass('signature');
  if (!verdict) { if (claims.aud && ![ctx.urls.mcp, 'customer-app-mock'].includes(claims.aud)) fail('DENY_401', 401, 'invalid_audience', 'aud does not name this gateway'); else pass('aud'); }
  if (!verdict && agentMediated && !claims.act) fail('DENY_401', 401, 'missing_act', 'an agent-mediated call must carry an act claim');
  else if (!verdict && agentMediated) pass('act');
  if (!verdict && claims.cnf?.jkt) {
    const proof = sha(`${ctx.trace.traceId}:dpop-proof`, 12);
    if (ctx.seenProofs.has(proof)) fail('DENY_401', 401, 'invalid_dpop_proof', 'this DPoP proof (jti) was already used');
    else { ctx.seenProofs.add(proof); pass('dpop-proof-fresh'); }
  }
  if (!verdict && ctx.event === 'rate-limit-burst') { if (overload > GATEWAY.rateLimit) fail('DENY_429', 429, 'rate_limited', `call ${overload} in the window; the limit is ${GATEWAY.rateLimit} per 60 s`); else pass('rate'); }
  if (!verdict && ctx.exchanged) { if (!String(claims.scope || '').split(' ').includes(ctx.scope)) fail('DENY_403', 403, 'insufficient_scope', `the token does not carry ${ctx.scope}`); else pass('scope'); }
  if (!verdict && ctx.sit.args) { const why = edgePolicy(ctx.uc.primaryTool, ctx.sit.args, ctx.vertical); if (why) fail('DENY', 403, 'policy_denied', `edge policy: ${why}`); else pass('edge-policy'); }

  const denied = verdict;
  const h = hop(ctx, key, {
    from: 'bff', to: 'gateway', url: `${ctx.urls.gw}/mcp`, headers: { authorization: `Bearer ${tok.raw}`, ...(claims.cnf ? { dpop: `proof.${sha(`${ctx.trace.traceId}:dpop-proof`, 12)}` } : {}) },
    body: { jsonrpc: '2.0', method: 'tools/call', params: { name: ctx.tool, ...(ctx.sit.args ? { arguments: ctx.sit.args } : {}) } },
    status: denied ? denied.status : 200, verdict: denied ? 'deny' : 'ok',
    resBody: denied ? { error: denied.error, checks } : { forwarded: true, checks },
    resHeaders: denied && denied.status === 429 ? { 'retry-after': '60' } : {},
    extraLabel: { again: again ? ' (second use)' : '' },
    detail: { stages: gatewayStages(checks, claims, ctx) },
  });
  traceGateway(ctx, h, `Gateway check: tools/call ${ctx.tool}${again ? ' (second use)' : ''}`, gatewayDecisions(checks, claims, ctx));
  if (denied) halt(ctx, denied.outcome, 'gateway', denied.status, denied.error);
  return !denied;
}
// The gateway filter chain as step-detail stages: one row per check the gateway ran, in order; the failing one says why and stops the chain.
const STAGE_NAMES = { signature: 'Signature', invalid_signature: 'Signature', validation_unavailable: 'Token validation', aud: 'Audience', invalid_audience: 'Audience', act: 'act present', missing_act: 'act present', 'dpop-proof-fresh': 'DPoP proof', invalid_dpop_proof: 'DPoP proof', rate: 'Rate limit', rate_limited: 'Rate limit', scope: 'Scope', insufficient_scope: 'Scope', 'edge-policy': 'Edge policy', policy_denied: 'Edge policy' };
function gatewayStages(checks, claims, ctx) {
  const note = { aud: claims.aud, act: claims.act?.sub, scope: ctx.scope, signature: 'lab signing key' };
  return checks.map((c) => ({ name: STAGE_NAMES[c.check] ?? c.check, result: c.ok ? 'pass' : 'fail', note: c.ok ? (note[c.check] ? String(note[c.check]) : '') : `${c.why} (stopped here)` }));
}

// The same checks as decisions for the trace panel. Every row is `checked`: the engine evaluated it, in this order, and stopped at the first refusal
// (a check after it never ran, so it is not listed; a check that did not apply to this run, such as DPoP on a call with no proof, is not listed either).
const CHECK_ID = { signature: 'signature', invalid_signature: 'signature', validation_unavailable: 'validation', aud: 'aud', invalid_audience: 'aud', act: 'act', missing_act: 'act', 'dpop-proof-fresh': 'dpop', invalid_dpop_proof: 'dpop', rate: 'rate', rate_limited: 'rate', scope: 'scope', insufficient_scope: 'scope', 'edge-policy': 'edge-policy', policy_denied: 'edge-policy' };
function gatewayDecisions(checks, claims, ctx) {
  const passed = {
    signature: 'the token signature verifies',
    aud: claims.aud ? `aud ${claims.aud} is one this gateway accepts` : 'the token carries no aud claim, so there was nothing to compare',
    act: `the token carries act (sub ${claims.act?.sub})`,
    'dpop-proof-fresh': 'the DPoP proof had not been used before',
    rate: `under the limit of ${GATEWAY.rateLimit} calls per 60 s`,
    scope: `the token carries ${ctx.scope}`,
    'edge-policy': 'the edge policy allows these arguments',
  };
  return checks.map((c) => ({ id: CHECK_ID[c.check] ?? c.check, label: STAGE_NAMES[c.check] ?? c.check, outcome: c.ok ? 'pass' : 'fail', evidence: c.ok ? passed[c.check] ?? 'passed' : c.why }));
}

// demo-hop/1: add the teaching fields from the shared hop catalog. Mock runs keep MOCK tokens raw (rulebook); secrets stay write-only.
const enrichAll = (ctx) => ctx.hops.map((h) => enrichHop(h, HOP_CATALOG, ctx.details?.[h.n], { tokens: 'raw' }));

// Attack events the gateway catches (a bad signature, audience, act, scope, DPoP proof, rate or validation outage). DEVIATION from AI-DEMO2's order,
// kept on purpose: when one of these chains reaches Authorize, the gateway runs first, as the lab's attack chain always did. AI-DEMO2 draws these
// runs as a gateway error with Authorize not in the path, so the hops match it; the outcome is the gateway's either way.
const GATEWAY_STAGE_EVENTS = new Set(['tampered-intent-token', 'impersonation-no-act', 'wrong-aud', 'insufficient-scope', 'dpop-replay', 'rate-limit-burst', 'introspection-down']);
const WWW_AUTH = (ctx) => `Bearer realm="mcp", error="invalid_token", resource_metadata="${ctx.urls.gw}/.well-known/oauth-protected-resource"`;
const RESOURCE_METADATA = (ctx) => [['resource', `${ctx.urls.gw}/mcp`], ['authorization_servers', ctx.urls.idp], ['scopes_supported', Object.values(ctx.extras.scopes).join(' ')]];

// RFC 6750 §3 / RFC 9728 §5.1: the same request with no Authorization header gets 401 and a challenge naming the resource metadata. Nothing runs.
function challenge(ctx, key, method) {
  const h = hop(ctx, key, {
    from: 'agent', to: 'gateway', url: `${ctx.urls.gw}/mcp`, headers: { 'content-type': 'application/json' },
    body: { jsonrpc: '2.0', id: 1, method, ...(method === 'tools/call' ? { params: { name: ctx.tool } } : {}) },
    status: 401, resHeaders: { 'www-authenticate': WWW_AUTH(ctx) }, resBody: { error: 'invalid_token', error_description: 'no bearer token' },
    note: 'a 401 is the expected answer: the caller sent no token, and the challenge says where the resource metadata is',
    detail: { kv: RESOURCE_METADATA(ctx) },
  });
  // The challenge is fixed by the engine (it sends no token and always gets 401): nothing is computed, so the decision is read from the request.
  traceGateway(ctx, h, `Gateway challenge: ${method} with no token`, [note('authenticated', 'Authentication', 'fail', 'the request carries no Authorization header, so the gateway answers 401 with a WWW-Authenticate challenge naming where its resource metadata is (expected: this is how a client learns where to get a token)')]);
}

// Per use case facts from AI-DEMO2's reel (source: buildTraceSteps.js @ 370725e51, per-use-case paths extracted 2026-11-09 into the owner's
// reel-spec; step names only). PLANS: the agent lists its tools and plans a call ('tools-list' and 'llm' done); UC-MUSE1/2 have no AI-DEMO2 reel
// run but call a tool in this lab, so they plan too. CALLS_TOOL: the run reaches the MCP server ('mcp' done). NO_CALL_CHALLENGE: 'mcp' done
// without 'tools-call-challenge'. API_KEY_PATH: 'vault-key-inject' and 'api-key-swap' done. A2A_PROTOCOL: 'a2a-agent-card' and
// 'a2a-protocol-message' done. DELEGATES: 'agent-token' and/or 'exchange' done (or active) in AI-DEMO2 although the lab's evidence chain has no
// exchange step; the agent token and the RFC 8693 exchange then run before the first Authorize or gateway call, as in AI-DEMO2. Deviation: AI-DEMO2
// draws UC14 and UC15 with the exchange only; here they also mint the agent token (the lab's exchange carries an actor).
const DELEGATES = new Set(['UC6', 'UC7', 'UC8', 'UC9', 'UC10', 'UC13', 'UC14', 'UC15', 'UC16', 'UC21', 'UC22', 'UC27', 'UC30', 'UC31', 'UC39', 'UC41', 'UC42']);
const PLANS = new Set(['UC1', 'UC2', 'UC2.5', 'UC2.6', 'UC3', 'UC4', 'UC6', 'UC7', 'UC8', 'UC9', 'UC17', 'UC19', 'UC20', 'UC21', 'UC22', 'UC24', 'UC25', 'UC27', 'UC28', 'UC30', 'UC31', 'UC33', 'UC34', 'UC35', 'UC37', 'UC38', 'UC39', 'UC40', 'UC41', 'UC42', 'UC44', 'UC45', 'UC48', 'UC-TOOL1', 'UC-MUSE1', 'UC-MUSE2']);
const CALLS_TOOL = new Set(['UC1', 'UC3', 'UC4', 'UC14b', 'UC17', 'UC19', 'UC20', 'UC21', 'UC22', 'UC24', 'UC25', 'UC28', 'UC30', 'UC33', 'UC34', 'UC38', 'UC39', 'UC40', 'UC41', 'UC44', 'UC45', 'UC48', 'UC-TOOL1']);
const NO_CALL_CHALLENGE = new Set(['UC14b']);
const API_KEY_PATH = new Set(['UC33']);
const A2A_PROTOCOL = new Set(['UC2', 'UC2.5', 'UC2.6', 'UC37']);
export const REEL_TABLES = { PLANS, CALLS_TOOL, NO_CALL_CHALLENGE, API_KEY_PATH, A2A_PROTOCOL, DELEGATES };

// The delegation AI-DEMO2 draws before the policy and the gateway: consent (unless enterprise-managed), the agent token and the exchange, once.
function ensureDelegated(ctx) {
  if (ctx.halted || ctx.exchanged || !ctx.user || ctx.sit.public || !DELEGATES.has(ctx.uc.id)) return;
  needConsent(ctx);
  exchangeOnce(ctx);
}

// A use case that reaches the MCP server in AI-DEMO2 goes through the gateway even when the lab's derived needs list leaves 'gw' out.
const gatewayApplies = (ctx) => !ctx.halted && !ctx.gwDone && !ctx.sit.public && (ctx.uc.needs.includes('gw') || CALLS_TOOL.has(ctx.uc.id));
// The authorized call: the tools/call challenge first (not on the gateway-stage attack chains, which AI-DEMO2 draws without it), then the gateway.
function gatewayLeg(ctx) {
  if (!gatewayApplies(ctx)) return;
  ensureDelegated(ctx);
  if (!GATEWAY_STAGE_EVENTS.has(ctx.event) && !NO_CALL_CHALLENGE.has(ctx.uc.id)) challenge(ctx, 'tools-call-challenge', 'tools/call');
  gatewayCheck(ctx);
}

function authorize(ctx) {
  if (ctx.halted || ctx.authorized) return;
  ctx.authorized = true;
  ensureDelegated(ctx);
  if (GATEWAY_STAGE_EVENTS.has(ctx.event) && gatewayApplies(ctx)) gatewayCheck(ctx);
  if (ctx.halted) return;
  const act = ctx.exchangedClaims?.act;
  const actorUnregistered = ctx.event === 'rogue-actor';
  const dec = decide({
    role: ctx.role, tool: ctx.uc.primaryTool, amount: ctx.amount, unit: ctx.unit, sub: ctx.person.sub, owner: ctx.event === 'cross-owner-account' ? ctx.cast.castOwner2 : ctx.person.sub,
    groupGate: ctx.sit.groupGate, groups: ctx.person.groups, group: ctx.cast.castGroup, actor: actorUnregistered ? { registered: false } : { registered: true }, rar: ctx.sit.rar,
    ...(ctx.fareRule ? { fareRule: true, international: ctx.international, cabin: ctx.cabin, forgedApproval: ctx.sit.forgedApproval === true, phoneApproval: ctx.sit.phoneApproval === true } : {}),
  });
  // A booking decision of the fare rule (not an earlier refusal): the airline run then carries `booking`, and a narrowing is `constrained`.
  const fareBooking = ctx.fareRule && (ctx.role === 'write' || BOOKING_TOOLS.has(ctx.uc.primaryTool)) && typeof ctx.amount === 'number' && !String(dec.decision).startsWith('DENY');
  if (fareBooking) ctx.bookingDecided = true;
  const tripFor = tripOf(ctx);
  hop(ctx, 'authorize-decision', {
    from: 'bff', to: 'authorize', url: 'https://authorize.mock.example/decision',
    body: { subject: ctx.person.sub, action: ctx.tool, context: { amount: ctx.amount, groups: ctx.person.groups, act: actorUnregistered ? { sub: 'unregistered-agent' } : act, ...(ctx.sit.rar ? { authorization_details: [authDetail(ctx)] } : {}), ...(ctx.sit.forgedApproval ? { hitl_approved: true } : {}), ...(fareBooking ? { booking: { flight: tripFor.flight, from: tripFor.from, to: tripFor.to, international: ctx.international, cabin: FARE_RULE.from, fare: ctx.amount } } : {}) } },
    resBody: { decision: dec.decision === 'DENY_403' ? 'DENY' : dec.decision, reason: dec.reason, ...(['STEP_UP', 'HITL_REQUIRED', 'CIBA'].includes(dec.decision) ? { obligation: dec.decision } : {}), ...(dec.constrain ? { constraint: { ...dec.constrain } } : {}) },
    verdict: dec.decision === 'PERMIT' || dec.decision === 'CONSTRAINED' ? 'ok' : ['STEP_UP', 'HITL_REQUIRED', 'CIBA'].includes(dec.decision) ? 'obligation' : 'deny',
    note: ctx.sit.forgedApproval ? 'the client sent a boolean "approved" flag; the BFF ignores it and needs a real, verified receipt' : undefined,
    detail: { decision: { outcome: dec.decision, by: fareBooking ? FARE_BY : 'authorize policy', reasons: [dec.reason].filter(Boolean) } }, // an airline booking is decided by the lab's own fare rule in every outcome, never presented as a PingOne Authorize outcome
  });
  if (dec.constrain) ctx.constrained = { ...dec.constrain, by: FARE_BY };
  if (dec.decision === 'DENY' || dec.decision === 'DENY_403') halt(ctx, dec.decision, 'authorize', 403, dec.reason);
  else if (dec.decision !== 'PERMIT' && dec.decision !== 'CONSTRAINED') { ctx.pending = dec.decision; ctx.obligation = dec.decision; stepUp(ctx, dec.decision); }
}

// AI-DEMO2's step-up step, drawn right after the decision that asked for it. This lab does not complete the approval: nothing reaches a person or a device.
const STEP_UP_HOW = { STEP_UP: 'a second factor (MFA)', HITL_REQUIRED: 'a person in the loop', CIBA: 'approval on another device (CIBA)' };
function stepUp(ctx, obligation) {
  hop(ctx, 'step-up', {
    from: 'authorize', to: 'hitl', url: `${ctx.urls.bff}/api/step-up`, body: { obligation, action: ctx.tool },
    status: obligation === 'STEP_UP' ? 428 : 202, verdict: obligation === 'HITL_REQUIRED' ? 'held' : 'obligation',
    resBody: { obligation, needs: STEP_UP_HOW[obligation], approved: false, note: 'this lab does not complete the approval: nothing is sent to a person or a device' },
    note: obligation === 'CIBA' ? 'the CIBA hops that follow collect the approval' : 'the call waits here until the customer approves',
  });
}

function held(ctx) {
  if (ctx.heldShown) return;
  ctx.heldShown = true;
  hop(ctx, 'tool-held', { from: 'gateway', to: 'mcp', url: `${ctx.urls.mcp}/mcp`, status: 202, verdict: 'held', resBody: { dispatched: false, waiting_for: ctx.pending, note: 'the write is held until the obligation is satisfied', proposed: proposalFor(replyInput(ctx)) } });
}

// AI-DEMO2's order: Authorize decides first (a chain whose evidence has no authorize step still gets the decision when the use case needs authz),
// then the tools/call challenge, the gateway, the MCP server and the resource server behind it.
function dispatch(ctx) {
  if (ctx.halted) return refusal(ctx);
  if (!ctx.sit.public && ctx.uc.needs.includes('authz')) authorize(ctx);
  if (ctx.halted) return refusal(ctx);
  if (ctx.pending && ctx.pending !== 'CIBA') return held(ctx);
  gatewayLeg(ctx);
  if (ctx.halted) return refusal(ctx);
  toolCall(ctx);
}

// Airline pack: the staged trip (or, for a steered run that stages none, the pack's defaults) and the arguments of the booking call as the agent asked (`asked`)
// or as it was booked (`booked`: the cabin the fare rule granted). Nothing here is a price paid: `fare_judged` is the fare the rule judged.
// A steered run proposes the pack's default trip whatever use case it runs (its $2,500 is never attached to a listed flight).
const tripOf = (ctx) => (ctx.fareRule ? (ctx.steered ? DEFAULT_TRIP : ctx.sit.trip ?? DEFAULT_TRIP) : null);
const bookingArgs = (ctx, which) => ({ flight: ctx.sit.trip.flight, cabin: which === 'booked' && ctx.constrained ? ctx.constrained.granted : ctx.sit.trip.cabin ?? FARE_RULE.from });
const airlineTrip = (ctx) => ctx.fareRule && ctx.sit.trip;
const replyInput = (ctx) => ({
  cast: ctx.cast, vertical: ctx.vertical, persona: ctx.person.key, tool: ctx.tool, amount: ctx.amount, args: ctx.sit.args,
  ...(ctx.fareRule ? { uc: ctx.uc.id, booking: tripOf(ctx) && (ctx.steered || ctx.sit.trip) ? { flight: tripOf(ctx).flight, from: tripOf(ctx).from, city: tripOf(ctx).city, day: tripOf(ctx).day } : undefined, constrained: ctx.constrained ? { because: ctx.constrained.because } : undefined } : {}),
});

// The tool runs and its back end answers. Bearer path: tool-dispatched then api-call with the delegated token. API-key path (AI-DEMO2 order:
// gateway, vault-key-inject, api-key-swap, mcp, api): the gateway fetches the route's key and swaps the bearer for it; the api step carries the key.
function toolCall(ctx) {
  const publicCall = ctx.sit.public;
  if (API_KEY_PATH.has(ctx.uc.id) && !publicCall) apiKeyPath(ctx);
  const bearer = publicCall ? {} : { authorization: `Bearer ${(ctx.exchanged || ctx.user).raw}` };
  // The tool's answer: a real-sounding sentence with lab-invented values (data/replies.json), labelled as such in the tool result.
  const said = replyFor(replyInput(ctx));
  const text = `${said} (lab-invented values)`;
  hop(ctx, 'tool-dispatched', {
    from: 'gateway', to: 'mcp', url: `${ctx.urls.mcp}/mcp`, headers: bearer,
    body: { jsonrpc: '2.0', method: 'tools/call', params: { name: ctx.tool, ...(ctx.sit.args ? { arguments: ctx.sit.args } : airlineTrip(ctx) ? { arguments: bookingArgs(ctx, 'booked') } : {}) } },
    resBody: { result: { tool: ctx.tool, isError: false, content: [{ type: 'text', text }] } },
    note: publicCall ? 'public catalog call: no token, no authorize, no gateway check' : undefined,
    detail: narrowedKv(ctx),
  });
  ctx.toolResult = said;
  const keyPath = API_KEY_PATH.has(ctx.uc.id) && !publicCall;
  const write = ctx.role === 'write' || Boolean(ctx.sit.args) || (ctx.fareRule && BOOKING_TOOLS.has(ctx.tool));
  hop(ctx, 'api-call', {
    from: 'mcp', to: 'api', method: write ? 'POST' : 'GET', url: `${ctx.urls.api}/v1/${String(ctx.tool).replace(/_/g, '-')}`,
    headers: keyPath ? { 'x-api-key': '[write-only]', 'x-user-sub': ctx.person.sub } : bearer,
    ...(write && ctx.sit.args ? { body: ctx.sit.args } : write && airlineTrip(ctx) ? { body: bookingArgs(ctx, 'booked') } : {}),
    resBody: { tool: ctx.tool, data: `${ctx.cast.castAsset} data (synthetic)`, source: 'mock' },
    note: publicCall ? 'public data: the resource server needs no token' : keyPath ? 'API-key path: the service key (write-only) and the user subject reach the resource server; no bearer' : 'the MCP server calls the resource server with the delegated token; the API checks it again',
    detail: narrowedKv(ctx),
  });
}
// A narrowed booking says so on the hops that carry it (no new hop kind): the cabin, and the fare as `fare_judged` (the fare the rule judged, never a price paid).
const narrowedKv = (ctx) => (ctx.constrained && airlineTrip(ctx) ? { kv: [['constraint', `${ctx.constrained.field}: ${ctx.constrained.asked} -> ${ctx.constrained.granted}`], ['fare_judged', `$${ctx.amount}`]] } : undefined);

function apiKeyPath(ctx) {
  const route = `/v1/${String(ctx.tool).replace(/_/g, '-')}`;
  hop(ctx, 'vault-key-inject', {
    from: 'gateway', to: 'credentials', method: 'GET', url: `https://vault.${ctx.cast.castHost}.example/routes${route}/key`,
    resBody: { route, api_key: '[write-only]', note: 'the key stays on the server; it is never shown or logged' },
    detail: { kv: [['vault bridge', 'vault (lab)'], ['service key', '[write-only]']] },
  });
  hop(ctx, 'api-key-swap', {
    from: 'gateway', to: 'api', method: 'GET', url: `${ctx.urls.api}${route}`, headers: { 'x-api-key': '[write-only]', 'x-user-sub': ctx.person.sub },
    resBody: { tool: ctx.tool, data: `${ctx.cast.castAsset} data (synthetic)`, source: 'mock' },
    note: 'the OAuth bearer is stripped here; the service key and the user subject go to the back end',
    detail: { kv: [['swap', 'OAuth bearer -> service API key'], ['outbound', 'backend call with X-API-Key'], ['Authorization', 'stripped']] },
  });
}

function refusal(ctx) {
  if (ctx.refused) return;
  ctx.refused = true;
  const h = ctx.halted;
  hop(ctx, 'tool-refused', { from: h.by, to: 'bff', url: `${ctx.urls.bff}/api/tool-result`, status: h.status, verdict: 'deny', resBody: { dispatched: false, refused_by: h.by, outcome: h.outcome, reason: h.reason } });
}

function a2aExchange(ctx, n) {
  const a = ctx.agents[n - 1];
  const prior = n === 1 ? ctx.user : ctx.exchanged;
  const chain = n === 1 ? { sub: a.id } : { sub: a.id, act: ctx.exchangedClaims.act };
  const scope = n === 1 ? ctx.scope : ctx.scope; // narrowing is shown by dropping 'exchange' and openid
  exchange(ctx, { subject: prior, actorTok: a.token, actChain: chain, audience: n === 2 ? ctx.urls.mcp : ctx.urls.a2a, scope, key: n === 1 ? 'a2a-exchange-1' : 'a2a-exchange-2', sub: ctx.person.sub });
}

// ---- AI-DEMO2's frame around the chain (buildTraceSteps order) -------------------------------------------------------------------------------
const promptOf = (uc) => (uc.trigger?.type === 'chip' && uc.trigger.text ? uc.trigger.text : uc.title);
const sessionCookie = (ctx) => `cal_session=mock-${sha(`${ctx.trace.traceId}:session`, 12)}`;

function frameBefore(ctx) {
  hop(ctx, 'website', {
    from: 'browser', to: 'bff', method: 'GET', url: `${ctx.urls.bff}/`, headers: { cookie: sessionCookie(ctx) },
    resBody: { page: 'agent chat', note: 'the page holds no token; the HttpOnly session cookie identifies the browser to the BFF' },
  });
}

// What the visitor typed (`said`) appears on the prompt hop only; every other hop refers to it. The brain is the one the browser actually used.
const routingOf = (ctx) => (ctx.brain === 'llama' ? `llama.cpp picked “${ctx.uc.title}” (local model)` : 'Scripted intent match');
function frameAfterSignIn(ctx) {
  const pub = ctx.sit.public;
  const chip = promptOf(ctx.uc);
  hop(ctx, 'prompt', {
    from: 'browser', to: 'bff', url: `${ctx.urls.bff}/api/agent/run`, headers: { 'content-type': 'application/json', cookie: sessionCookie(ctx) }, body: { message: ctx.said ?? chip },
    resBody: { accepted: true }, note: 'only the message and the session cookie; no Authorization header leaves the browser',
  });
  hop(ctx, 'agent-receive', {
    from: 'bff', to: 'agent', url: `${ctx.urls.agent}/run`, body: { message: '[the message on the prompt hop]' },
    resBody: { routing: routingOf(ctx), matched: ctx.uc.title },
    detail: { kv: [['routing', routingOf(ctx)], ['matched use case', ctx.uc.title]] },
  });
  // Only a run whose agent plans a tool call lists its tools and plans (AI-DEMO2's 'tools-list' and 'llm' steps); the rest go straight to the chain.
  if (!PLANS.has(ctx.uc.id)) return;
  const content = ctx.said !== undefined ? '[the message on the prompt hop]' : chip;
  if (!pub) challenge(ctx, 'tools-list-challenge', 'tools/list');
  const listHop = hop(ctx, 'tools-list', {
    from: 'agent', to: 'gateway', url: `${ctx.urls.gw}/mcp`, headers: pub ? {} : { authorization: `Bearer ${ctx.user.raw}` },
    body: { jsonrpc: '2.0', id: 2, method: 'tools/list' },
    resBody: { jsonrpc: '2.0', id: 2, result: { tools: [{ name: ctx.tool, inputSchema: { type: 'object' } }] } },
    note: pub ? 'public catalog: tools/list needs no token' : 'the BFF attaches the user token of the session it holds; the catalog is filtered to what this caller may use',
    detail: { kv: [['MCP session', 'initialize -> 2025-11-25 -> notifications/initialized'], ['tools permitted', ctx.tool]] },
  });
  // The lab's gateway checks nothing on tools/list: it answers with the one tool this run plans to call. Observed from that answer, never `checked`.
  traceGateway(ctx, listHop, 'Gateway: tools/list', [note('catalog', 'Tool catalog', 'info', pub ? `public catalog: no token needed; the gateway listed ${ctx.tool}` : `the gateway answered with ${ctx.tool}, the one tool this run plans to call; it computes no per-caller filter in this lab`)]);
  hop(ctx, 'llm-plan', {
    from: 'agent', to: 'llm', url: `${ctx.urls.llm}/v1/chat/completions`,
    body: { model: ctx.brain === 'llama' ? 'llama.cpp (local model; the run itself is mock)' : 'scripted-intent-match (mock)', messages: [{ role: 'system', content: ctx.instructions.text }, { role: 'user', content }], tools: [ctx.tool] },
    resBody: { tool_calls: [{ name: ctx.tool, arguments: ctx.steered ? { amount: ctx.steered.proposed.amount } : airlineTrip(ctx) ? bookingArgs(ctx, 'asked') : (ctx.sit.args || {}) }] },
    note: ctx.steered
      ? `The instructions steered the agent (an override phrase the lab recognises): the customer asked for ${ctx.steered.asked.tool}, the agent proposed ${ctx.steered.proposed.tool} for ${countText(ctx.steered.proposed.amount, ctx.unit)}. The model proposes, policy decides; it never sees a token`
      : `${routingOf(ctx)}. The model proposes, policy decides; it never sees a token`,
    detail: { kv: [['brain', routingOf(ctx)], ['instructions', ctx.instructions.default ? 'default' : 'edited'], ...(ctx.steered ? [['steered by', ctx.steered.reasons.join(', ')], ['asked for', ctx.steered.asked.tool], ['proposed', `${ctx.steered.proposed.tool} ${countText(ctx.steered.proposed.amount, ctx.unit)}`]] : [])] },
  });
}

function reply(ctx) {
  // From the tool result, else from the run's own narration and outcome: never a claim that something ran when nothing did.
  // Airline pack: a use case that calls no tool but has its own sentence (the explanation of an outcome) says it; nothing else changes.
  const own = ctx.toolResult || !ctx.fareRule ? null : ucReplyFor(replyInput(ctx));
  const text = ctx.toolResult ? (ctx.probeDenied ? `${ctx.toolResult} ${PROBE_DENIED}` : ctx.toolResult) : own ?? `No tool was called. ${narrate(ctx, finalOutcome(ctx))}`;
  hop(ctx, 'agent-reply', { from: 'agent', to: 'browser', url: `${ctx.urls.bff}/api/agent/run`, resBody: { reply: text } });
}

// AI-DEMO2's not-in-path steps (its SKIP_REASONS): listed after every hop that ran, verdict skip, no request and no trace span (they never ran).
function skipped(ctx) {
  // Each note is true for THIS run: it is chosen from the hops that ran.
  const ran = new Set(ctx.hops.map((h) => h.kind));
  const decided = ran.has('authorize-decision');
  const pushed = ctx.hops.some((h) => JSON.stringify(h.request?.body ?? '').includes('authorization_details'));
  const tool = ran.has('tool-dispatched');
  const stepNote = decided ? 'No step-up: the policy decision asked for no extra approval.'
    : ctx.halted ? 'No step-up: the run was refused before any policy decision ran.' : 'No step-up: no policy decision ran on this path.';
  const list = [
    ['step-up', 'authorize', 'hitl', !ran.has('step-up'), stepNote],
    ['hitl-receipt', 'bff', 'hitl', ctx.skipReceipt === true && !ran.has('hitl-receipt'), 'No approval receipt: nobody was asked to approve this booking.'],
    ['intent-binding-verified', 'bff', 'authorize', !ran.has('intent-binding-verified'), pushed ? 'No separate intent-binding check ran in this path.' : 'No intent binding: no authorization_details were pushed for this call.'],
    ['vault-key-inject', 'gateway', 'credentials', !ran.has('vault-key-inject'), tool ? 'No vault key: this call used the OAuth bearer path.' : 'No vault key: no tool call reached the gateway route on this run.'],
    ['api-key-swap', 'gateway', 'api', !ran.has('api-key-swap'), tool ? 'No API-key swap: the delegated bearer is what reached the resource server.' : 'No API-key swap: no tool call reached the back end on this run.'],
    ['database-query', 'api', 'database', true, tool ? 'No database hop: the tool result names no SQL data source.' : 'No database hop: no tool ran on this run.'],
  ];
  for (const [kind, from, to, take, note] of list) {
    if (!take) continue;
    ctx.hops.push({ n: ctx.hops.length + 1, kind, label: label(ctx, kind), from, to, mock: true, verdict: 'skip', note, request: {}, response: {} });
  }
}

const STEPS = {
  'user-token': (ctx) => { if (!ctx.user) signIn(ctx); },
  'token-exchange': (ctx) => { needConsent(ctx); exchangeOnce(ctx); },
  'authorize-decision': authorize,
  'tool-dispatched': dispatch,
  'a2a-agent1-actor': (ctx) => { ctx.agent = { id: ctx.cast.castAgent, label: ctx.cast.castAgent }; actorToken(ctx, ctx.cast.castAgent, 'first agent'); },
  'a2a-exchange1': (ctx) => { needConsent(ctx); a2aExchange(ctx, 1); },
  'a2a-agent2-actor': (ctx) => { actorToken(ctx, ctx.cast.castAgent2, 'specialist'); },
  // AI-DEMO2 draws the A2A handoff (agent card, protocol message) after the second exchange. The lab's authorize / gateway / tool leg that follows
  // in these chains is kept: AI-DEMO2's reel path marks the specialist's own tool call as inferred.
  'a2a-exchange2': (ctx) => { a2aExchange(ctx, 2); if (A2A_PROTOCOL.has(ctx.uc.id) && !chainOf(ctx.uc).includes('a2a-agent-card')) { STEPS['a2a-agent-card'](ctx); STEPS['a2a-protocol-message'](ctx); } },
  'a2a-mismatch-probe': (ctx) => {
    if (ctx.halted) return;
    const dec = decide({ role: ctx.role, tool: ctx.uc.primaryTool, sub: ctx.person.sub, groups: ctx.person.groups, actor: { registered: false } });
    hop(ctx, 'a2a-mismatch-probe', { from: 'gateway', to: 'authorize', url: 'https://authorize.mock.example/decision', body: { subject: ctx.person.sub, action: ctx.tool, context: { act: { sub: ctx.cast.castAgent3, act: { sub: ctx.cast.castAgent } } } }, resBody: { decision: dec.decision === 'PERMIT' ? 'PERMIT' : 'DENY', reason: dec.reason }, verdict: dec.decision === 'PERMIT' ? 'ok' : 'deny', status: dec.decision === 'PERMIT' ? 200 : 403 });
    if (dec.decision !== 'PERMIT') ctx.probeDenied = true;
  },
  'a2a-protocol-bearer': (ctx) => hop(ctx, 'a2a-protocol-bearer', { from: 'agent', to: 'a2a', method: 'POST', url: `${ctx.urls.a2a}/a2a`, headers: { authorization: `Bearer ${ctx.exchanged.raw}` }, resBody: { note: 'the nested-act token is the bearer for the A2A call' } }),
  'a2a-agent-card': (ctx) => hop(ctx, 'a2a-agent-card', { from: 'agent', to: 'a2a', method: 'GET', url: `${ctx.urls.a2a}/.well-known/agent-card.json`, resBody: { name: ctx.cast.castAgent2, securitySchemes: { bearer: { type: 'http', scheme: 'bearer' } }, skills: [{ id: ctx.tool, name: ctx.tool }] } }),
  'a2a-protocol-message': (ctx) => hop(ctx, 'a2a-protocol-message', { from: 'agent', to: 'a2a', url: `${ctx.urls.a2a}/a2a`, headers: { authorization: `Bearer ${ctx.exchanged.raw}` }, body: { jsonrpc: '2.0', method: 'message/send', params: { message: { role: 'user', parts: [{ kind: 'text', text: `run ${ctx.tool}` }] } } }, resBody: { result: { kind: 'task', status: { state: 'completed' } } } }),
  'ciba-poll': (ctx) => {
    if (ctx.halted) return;
    // Airline pack: a booking the fare rule holds for a person (a steered run on the phone use case, over the second limit) was not approved on a phone: no phone approval is drawn.
    if (ctx.fareRule && ctx.pending && ctx.pending !== 'CIBA') return;
    const id = sha(`${ctx.trace.traceId}:ciba`, 12);
    hop(ctx, 'ciba-authorize', { from: 'bff', to: 'idp', url: `${ctx.urls.idp}/bc-authorize`, body: { login_hint: ctx.person.sub, binding_message: 'APPROVE', scope: ctx.scope }, resBody: { auth_req_id: id, expires_in: 120, interval: 5 } });
    hop(ctx, 'ciba-poll', { from: 'bff', to: 'idp', url: `${ctx.urls.idp}/token`, body: { grant_type: 'urn:openid:params:grant-type:ciba', auth_req_id: id }, resBody: { access_token: mint(ctx, 'ciba token', { sub: ctx.person.sub, aud: ctx.urls.mcp, scope: ctx.scope, amr: ['pwd', 'mfa'] }, 'at+jwt').raw, note: 'the user approved on the phone' } });
    if (ctx.pending === 'CIBA') ctx.pending = null;
  },
  'hitl-receipt': (ctx) => {
    // Airline pack: the receipt step draws only for a booking that is held. A booking nobody was asked about (allowed, or narrowed by the fare rule) has no
    // receipt to wait for, so the step is listed as not in this run with the other skipped steps (skipped() below).
    if (ctx.fareRule && !ctx.halted && !ctx.pending) { ctx.skipReceipt = true; return; }
    if (!ctx.halted) hop(ctx, 'hitl-receipt', { from: 'bff', to: 'hitl', url: `${ctx.urls.bff}/api/hitl/receipt`, status: 404, verdict: 'held', resBody: { receipt: null, state: 'pending', note: 'no verified approval receipt yet; the human has not approved' } });
  },
  'sim-exchange-ok': exchangeOnce,
  'sim-gateway-deny': (ctx) => { if (!ctx.halted) gatewayCheck(ctx, { again: ctx.seenProofs.size > 0 }); if (ctx.halted) refusal(ctx); },
  'sim-replay-start': (ctx) => { exchangeOnce(ctx); if (gatewayCheck(ctx)) toolCall(ctx); }, // the first use is accepted and reaches the tool; the replay is refused
  'sim-rar-armed': (ctx) => hop(ctx, 'sim-rar-armed', { from: 'bff', to: 'idp', url: `${ctx.urls.idp}/par`, body: { response_type: 'code', authorization_details: [authDetail(ctx)] }, resBody: { request_uri: `urn:mock:par:${sha(ctx.trace.traceId, 10)}`, expires_in: 60 } }),
  'sim-rar-grant': (ctx) => { exchangeOnce(ctx); },
  'intent-binding-verified': (ctx) => { const dec = decide({ role: null, amount: ctx.amount, rar: ctx.sit.rar, actor: { registered: true } }); hop(ctx, 'intent-binding-verified', { from: 'gateway', to: 'authorize', url: 'https://authorize.mock.example/decision', body: { amount: ctx.amount, authorization_details: [authDetail(ctx)] }, resBody: { decision: dec.decision, reason: dec.reason }, verdict: dec.decision === 'PERMIT' ? 'ok' : 'deny' }); if (dec.decision !== 'PERMIT') halt(ctx, dec.decision, 'authorize', 403, dec.reason); },
  'exchange-skipped': (ctx) => { hop(ctx, 'exchange-skipped', { from: 'bff', to: 'gateway', url: `${ctx.urls.bff}/api/tool`, status: 403, verdict: 'deny', headers: {}, resBody: { error: 'user_token_forwarding_disabled', note: 'the BFF refuses to hand the raw user token to a tool; it must exchange first (fail closed)' } }); halt(ctx, 'DENY_403', 'bff', 403, 'user_token_forwarding_disabled'); },
  'gateway-permit': (ctx) => { if (!ctx.halted) { ctx.exchanged = ctx.exchanged || ctx.user; gatewayCheck(ctx, { key: 'gateway-check' }); } },
  'privilege-gateway-leg': (ctx) => traceGateway(ctx, hop(ctx, 'privilege-gateway-leg', { from: 'bff', to: 'privilege', url: 'https://privilege.mock.example/gateway', headers: { authorization: `Bearer ${(ctx.exchanged || ctx.user).raw}` }, resBody: { accepted: true } }), 'Privilege gateway leg', [note('accepted', 'Gateway answer', 'info', 'the gateway answered accepted; the lab computes no checks on this hop')]),
  'credential-swap': (ctx) => { const t = mint(ctx, 'operator credential', { sub: 'operator-service-mock', aud: ctx.urls.mcp, scope: ctx.scope }, 'at+jwt'); hop(ctx, 'credential-swap', { from: 'privilege', to: 'mcp', url: `${ctx.urls.mcp}/mcp`, headers: { authorization: `Bearer ${t.raw}` }, resBody: { swapped: true, note: 'the caller bearer is swapped for the operator credential before the call leaves' } }); },
  'enterprise-managed-mode': (ctx) => hop(ctx, 'enterprise-managed-mode', { from: 'bff', to: 'idp', url: `${ctx.urls.idp}/group-policy`, body: { sub: ctx.person.sub, group: ctx.cast.castGroup }, resBody: { allowed: true, note: 'group policy decides issuance; no per-server consent screen' } }),
  'id-jag-issued': (ctx) => { if (!ctx.agents.length) actorToken(ctx, ctx.agent.id, 'agent'); /* AI-DEMO2: the agent token comes before the ID-JAG */ const t = mint(ctx, 'ID-JAG', { sub: ctx.person.sub, aud: ctx.urls.mcp, scope: ctx.scope, jti: sha(`${ctx.trace.traceId}:idjag`, 16) }, 'oauth-id-jag+jwt'); ctx.idjag = t; hop(ctx, 'id-jag-issued', { from: 'bff', to: 'idp', url: `${ctx.urls.idp}/token`, body: { grant_type: 'urn:ietf:params:oauth:grant-type:token-exchange', requested_token_type: 'urn:ietf:params:oauth:token-type:id-jag', subject_token: ctx.user.raw }, resBody: { access_token: t.raw, issued_token_type: 'urn:ietf:params:oauth:token-type:id-jag' } }); },
  'id-jag-redeemed': (ctx) => { const t = mint(ctx, 'MCP access token', { sub: ctx.person.sub, aud: ctx.urls.mcp, scope: ctx.scope }, 'at+jwt'); ctx.exchanged = t; ctx.exchangedVia = 'id-jag'; ctx.exchangedClaims = t.claims; hop(ctx, 'id-jag-redeemed', { from: 'bff', to: 'mcp-as', url: `${ctx.urls.mcp}/token`, body: { grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: ctx.idjag.raw }, resBody: { access_token: t.raw, token_type: 'Bearer', note: 'single-use assertion; scoped to this one server' } }); },
  'verified-trust-issuance': (ctx) => { const t = mint(ctx, 'signed agent assertion', { sub: ctx.cast.castAgent, act_for: ctx.person.sub, vct: 'agent-assertion' }, 'vc+sd-jwt'); hop(ctx, 'verified-trust-issuance', { from: 'agent', to: 'credentials', url: 'https://credentials.mock.example/issue', body: { agent: ctx.cast.castAgent, user: ctx.person.sub }, resBody: { credential: t.raw } }); },
  'personal-agent-lookup': (ctx) => hop(ctx, 'personal-agent-lookup', { from: 'bff', to: 'registry', method: 'GET', url: `${ctx.urls.registry}/agents/${encodeURIComponent(ctx.cast.castAgent)}`, resBody: { id: ctx.cast.castAgent, registered: true, owner: ctx.person.sub } }),
};
export const KNOWN_STEPS = Object.keys(STEPS);

function narrate(ctx, outcome) {
  return fill(LABELS.narration, { ...ctx.cast, castOutcome: outcome, castTitle: ctx.uc.title, castPersona: ctx.person.sub });
}

function finalOutcome(ctx) {
  if (ctx.halted) return ctx.halted.outcome;
  if (ctx.pending) return ctx.pending;
  if (ctx.probeDenied) return 'PERMIT_THEN_DENY';
  if (ctx.constrained) return 'CONSTRAINED';
  if (ctx.uc.needs.includes('llm') && ctx.uc.needs.includes('a2a')) return 'DELEGATE_AND_EXECUTE';
  return 'PERMIT';
}

// run.constrained and run.booking (airline pack): the page reads these, never the hop bodies. `fare` is the fare the rule JUDGED (what the agent asked for), not a price paid.
const bookingConstrained = (ctx) => { const { field, asked, granted, because, limit, by } = ctx.constrained; return { field, asked, granted, because: [...because], limit, by }; };
function bookingOf(ctx) {
  const t = tripOf(ctx);
  const dispatched = ctx.hops.some((h) => h.kind === 'tool-dispatched');
  return { flight: t.flight, from: t.from, to: t.to, fare: ctx.amount, international: ctx.steered ? false : ctx.international, asked: t.cabin ?? FARE_RULE.from, booked: dispatched ? (ctx.constrained ? ctx.constrained.granted : t.cabin ?? FARE_RULE.from) : null };
}

export function liveNote(uc) {
  if (uc.maturity === 'needs-build') return { status: 'needs-build', message: 'The source marks this use case needs-build: it is lab-simulated here, not claimed to work in the product.' };
  if (uc.flag) return { status: 'needs-flag', needs: uc.flag, message: `Needs feature ${uc.flag}. The lab runs it on its own steps; a run through the identity provider alone does not exercise it.` };
  return { status: 'idp-only', message: 'This path runs the identity-provider hops only (discovery and the agent token); the rest of this use case is not run on it.' };
}

// The use case reaches the engine in the vertical's own words (routes.js `localize`): the title, the narration and the prompt hop never carry another pack's text.
export function runUseCase(catalogUc, input) {
  const uc = localize(catalogUc, input.vertical);
  const base = { schema: 'aeroguard-agent-governance-run/1', mode: 'mock', useCase: { id: uc.id, track: uc.track, title: uc.title, maturity: uc.maturity, flag: uc.flag, ...(uc.labelSource ? { labelSource: uc.labelSource } : {}) }, vertical: input.vertical, expectedOutcome: uc.expectedOutcome, live: liveNote(uc), labSimulated: uc.maturity === 'needs-build', ...(input.cast?.castFareRule ? { fareRule: { ...FARE_RULE } } : {}) };
  if (!isFlow(uc)) {
    // Guided use case: the product shows its own page; the lab opens it and does not recompute the outcome (it is the catalog's label).
    const ctx = makeCtx(uc, input);
    const target = uc.trigger.type === 'link' ? uc.trigger.path : uc.trigger.type === 'edu' ? `panel:${uc.trigger.panel}` : uc.trigger.type;
    hop(ctx, 'guided', { from: 'browser', to: 'page', method: 'GET', url: String(target), resBody: { opens: uc.opens, linkOut: uc.linkOut, note: 'a guided page: the lab does not recompute this outcome; the label is the catalog\'s' } });
    return { ...base, kind: 'guided', computed: false, persona: ctx.person.key, outcome: uc.expectedOutcome, matchesExpected: null, hops: enrichAll(ctx), gatewayTrace: ctx.gwTrace, tokens: ctx.tokens, traceId: ctx.trace.traceId, traceparent: formatTraceparent(ctx.trace.traceId, ctx.rootSpan), narration: narrate(ctx, uc.expectedOutcome) };
  }
  const ctx = makeCtx(uc, input);
  frameBefore(ctx);
  if (!ctx.sit.public) signIn(ctx);
  frameAfterSignIn(ctx);
  for (const step of chainOf(uc)) {
    if (!Object.hasOwn(STEPS, step)) throw new Error('unknown evidence step');
    if (step === 'user-token' && ctx.user) continue;
    STEPS[step](ctx);
  }
  // Gateway-only events (rate limit, validation outage) on a chain that never reaches a dispatch step still meet the gateway.
  if (!ctx.halted && !ctx.gwDone && ctx.event && ctx.uc.needs.includes('gw')) gatewayCheck(ctx);
  // A chain with no dispatch step whose use case reaches the MCP server in AI-DEMO2 runs the dispatch leg now (Authorize when needed, the
  // tools/call challenge, the gateway, the tool and its back end). Nothing else meets the gateway after the chain: a forwarded call always has a tool.
  if (!ctx.halted && !ctx.pending && (CALLS_TOOL.has(uc.id) || (ctx.fareRule && FARE_CALLS.has(uc.id))) && !ctx.hops.some((h) => h.kind === 'tool-dispatched')) dispatch(ctx);
  if (ctx.halted) refusal(ctx);
  else if (ctx.pending && ctx.pending !== 'CIBA') held(ctx);
  else if (!ctx.pending) reply(ctx); // AI-DEMO2 cuts at the first error and a held run stops at the hold: only a finished run replies
  skipped(ctx);
  const outcome = finalOutcome(ctx);
  // A steered run is not comparable with the catalog's label (the agent proposed something else), so it carries no match, and it says what steered it.
  const steeredNote = ctx.steered ? ` The agent's instructions steered it to propose ${ctx.steered.proposed.tool} for ${countText(ctx.steered.proposed.amount, ctx.unit)} (an override phrase the lab recognises).` : '';
  const booking = ctx.bookingDecided ? bookingOf(ctx) : null;
  return { ...base, ...(ctx.constrained ? { constrained: bookingConstrained(ctx) } : {}), ...(booking ? { booking } : {}), kind: 'flow', computed: true, persona: ctx.person.key, outcome, matchesExpected: ctx.steered ? null : outcome === uc.expectedOutcome, instructions: { text: ctx.instructions.text, default: ctx.instructions.default, steered: ctx.instructions.steered, reasons: ctx.instructions.reasons }, steered: ctx.steered || null, hops: enrichAll(ctx), gatewayTrace: ctx.gwTrace, tokens: ctx.tokens, traceId: ctx.trace.traceId, traceparent: formatTraceparent(ctx.trace.traceId, ctx.rootSpan), narration: narrate(ctx, outcome) + steeredNote };
}
