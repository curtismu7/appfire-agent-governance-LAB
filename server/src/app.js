// One Express app. /api = health, info, story, use cases, mode, run, runs, reset. Server state per workspace id (X-Workspace) is the mode and a short list of run
// summaries, so one visitor's Reset never touches another's. Mock runs the lab's own engine and makes zero outbound calls; live (step 3, owner opt-in)
// makes two real calls to the one configured PingOne environment through live.js and nothing else. Loopback-only.
// Nothing the visitor types is echoed: ids are looked up in fixed lists, errors are fixed text.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { hostCheck, sameOriginWrites, liveRefusal, mockSignInRefusal, notConfiguredText, allowedExtraHosts, trustedProxyHeaders, NEEDS_PINGONE_NOTE } from './safety.js';
import { createHealth } from './health.js';
import { DEFAULT_VERTICAL, canonicalVertical, isFullVertical, isKnownVertical, isPersona, loadCast, verticalList, PERSONAS } from './cast.js';
import { defaultMode, isHosted, modeOf, MODES } from './config.js';
import { HOSTED_BANNER } from './data.js';
import { buildStory } from './story.js';
import { DIAGRAM_NAMES, buildDiagram } from './diagramData.js';
import { InputError, refuse } from './errors.js';
import { MANIFEST, TRACKS, findUseCase } from './manifest.js';
import { createWorkspaces, workspaceFrom, MAX_RUNS } from './workspaces.js';
import { runUseCase, liveNote, isFlow } from './flow.js';
import { maskDeep } from './mask.js';
import { cleanFree } from './credentials.js';
import { toolFor } from './cast.js';
import { MAX_INSTRUCTIONS, instructionsConfig } from './instructions.js';
import { situationOf } from './situations.js';
import { parseTraceparent, randomTraceparent } from './trace.js';
import { createLive, LiveRefused } from './live.js';
import { createReal, RealRefused, REDIRECT_URI } from './real.js';
import { createApprovals } from './approval.js';
import { A2A_VERTICAL, realGate } from './realGate.js';
import { createProviders, toolPackOf } from './provider.js';
import { shelfInfo } from './shelfLink.js';
import { localize, promptsFor, routeOf } from './routes.js';
import { createBrain, REASONS } from './brain.js';
import { createRunLog, runEvents, recordOf, reportFailure, NO_RUN_BEGAN, NO_LONGER_KEPT } from './runObs.js';
import { RunObsError } from './runObservability.js';
import { storyResponse } from './storyRoute.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const WEB_DIST = process.env.WEB_DIST || path.resolve(HERE, '../../web/dist');
const CONFIG = process.env.CUSTOMER_CONFIG || path.resolve(HERE, '../../customer.config.json');
const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const KEYS = Object.freeze({ run: ['vertical', 'persona', 'mode', 'brain', 'said', 'instructions', 'approvalId', 'stream'], mode: ['mode'], reset: [], pick: ['vertical', 'text'], signin: ['password'], signinForgot: [], signinCode: [], signinRecover: ['recoveryCode', 'newPassword'], signinChange: ['currentPassword', 'newPassword'], signinCancel: [], signout: [] });

// What a list or detail answer shows for a use case: the manifest row, plus the tool resolved for the vertical and whether the run is guided (the
// lab opens the product's page and does not compute the outcome) or computed by the engine. `labInputs` are the lab-invented numbers and events fed to the engine (empty for most).
// `route` says where the use case runs (data/handoff.json): Here, Here + go deeper, Hand off (another standalone app) or Guide.
// `realGate`: whether full Real runs this use case (realGate.js), or the fixed reason it runs whole on the lab's own steps in Real mode. `gate` is what the
// gate needs to know: the A2A settings and what the providers can answer (providers.snapshot()).
const view = (catalogUc, cast, gate, vertical) => { const uc = localize(catalogUc, vertical); return { ...uc, tool: uc.primaryTool ? toolFor(cast, uc.primaryTool) : null, live: liveNote(uc), guided: !isFlow(uc), labInputs: { ...situationOf(uc.id, vertical) }, route: { ...routeOf(uc.id) }, realGate: realGate(uc, cast, gate) }; };

export const REAL_LABELS = {
  full: 'Real: sign-in (pi.flow), agent token, token exchange and the tool server or the Agent Gateway',
  'idp-only': 'Real, identity provider only: two real calls (discovery and a client-credentials token)',
  none: 'Real is not configured',
};
// Every hop of the mock engine says where it ran (rule 19: REAL or MOCK by what actually ran, never mixed within a hop).
const withSource = (run) => ({ ...run, hops: run.hops.map((h) => ({ ...h, source: h.verdict === 'skip' ? 'not-run' : 'mock' })) });
export function createApp({
  health = createHealth(), configFile = CONFIG, env = process.env, bind = '127.0.0.1', openingMode = defaultMode(), workspaces = createWorkspaces({ defaultMode: openingMode }), webDist = WEB_DIST, live = createLive(), brain = createBrain(), real = createReal(),
  // The lab's own tool server (localServices.js; null when Real is not configured, the build is hosted or AAG_PROVIDER=se) and the providers made from it. A test may pass its own `providers`.
  local = null, providers = createProviders({ setting: real.providerSetting(), real, local, hosted: isHosted(env) }),
  runLog = createRunLog(),
} = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.use((req, res, next) => hostCheck(req, res, next, allowedExtraHosts(env)));
  // The shared lab-proxy's origin is the shelf's (SHELF_URL); null when unset or not a URL.
  const proxyOrigin = () => { try { const shelf = shelfInfo(env).shelfUrl; return shelf ? new URL(shelf).origin : null; } catch { return null; } };
  app.use((req, res, next) => sameOriginWrites(req, res, next, { proxyOrigin: proxyOrigin(), extraHosts: allowedExtraHosts(env) }));
  // The page loads nothing from any other origin: scripts, styles, images and calls are same-origin only (styles may be inline, React Flow positions boxes with them).
  const CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'";
  app.use((_req, res, next) => { res.set('X-Content-Type-Options', 'nosniff'); res.set('Content-Security-Policy', CSP); next(); });

  // POST/PUT bodies are JSON only: a write without a JSON content-type is refused (415), not parsed leniently.
  // Applied per write route, after routing, so unknown routes still answer their fixed 404/405 first.
  const jsonWrites = (req, res, next) => {
    if (!/application\/[^+]*\+?json/i.test(String(req.headers['content-type'] || ''))) {
      return res.status(415).json({ error: 'unsupported_media_type', message: 'writes must be application/json' });
    }
    next();
  };
  const api = express.Router();
  api.use(express.json({ limit: '8kb' }));
  // Defence in depth: every JSON answer is masked for credential SHAPES (keys, cloud and chat tokens), whatever path produced it. JWTs are not masked (rule 4, and owner 2026-11-14: tokens are
  // shown raw in this demo). The prose-style detectors are not used on answers: they turned hop titles into "[masked:assignment]" and what a visitor types is masked on the way in.
  api.use((_req, res, next) => {
    const send = res.json.bind(res);
    res.json = (b) => send(maskDeep(b, (b?.run?.tokens || []).map((t) => t.raw), true));
    next();
  });
  api.use('/health', health.router);
  const noStore = (res) => res.set('Cache-Control', 'no-store');
  const staticCatalog = (res) => noStore(res);
  const ws = (req, res) => { const id = workspaceFrom(req); if (!id) res.status(400).json({ error: 'bad_workspace' }); return id; };
  const bodyOf = (req) => (isObj(req.body) ? req.body : {});
  // A body may carry only the keys the endpoint takes. A refusal never names the key.
  const strict = (req, res, allowed) => {
    if (req.body !== undefined && !isObj(req.body)) { res.status(400).json({ error: 'bad_request' }); return false; }
    if (!Object.keys(bodyOf(req)).every((k) => allowed.includes(k))) { res.status(400).json({ error: 'unknown_field', detail: 'the body carries a field this endpoint does not take' }); return false; }
    return true;
  };
  const guardCtx = (req) => ({ env, bind, headers: req.headers });
  // Mock sign-in only: the shelf's own proxy headers are not a refusal (see trustedProxyHeaders). Live keeps the strict context above.
  // Rule 19: Real can be chosen when the guards hold AND the PingOne settings are complete; otherwise the fixed how-to (names only) is the reason.
  // Which Real this lab has: 'full' (sign-in, agent token, token exchange, Agent Gateway), 'idp-only' (the OLD two calls with the worker client, only
  // while none of the full-Real settings is set) or null. Once any AAG_* full-Real setting is there, the old path is ignored entirely.
  // Real A2A (owner, 2026-11-16): realGate's third argument: A2A runs Real only when the AAG_A2A_* settings are complete and the vertical is the one they name.
  const a2aOpts = (v) => {
    if (!real.a2aReady()) return { a2a: false, a2aWhy: real.a2aProblem() };
    return v === A2A_VERTICAL ? { a2a: true } : { a2a: false, a2aWhy: `the specialist agent set up for A2A Real is the ${A2A_VERTICAL} one` };
  };
  // What realGate needs per vertical: the A2A answer and what the providers can serve (sync, no network: the pick itself is made once per run, below).
  const gateOpts = (v) => ({ ...a2aOpts(v), ...providers.snapshot(), authorizeOn: Boolean(real.authorizeOn?.()) });
  const realLevel = () => (real.configured() ? 'full' : real.wanted() ? null : live.configured() ? 'idp-only' : null);
  // The approval service (owner 2026-11-13): the phone in both modes. A real approval is recorded with the HITL service of the provider that minted the challenge:
  // 'se' from the app's settings (write-only: the secret never reaches the page or a log; F1: it is read from the same settings as the rest, not from the
  // process environment, which takeLiveSettingsFromEnv empties), 'local' from the lab's own approval service (loopback, its secret made at start).
  const approvals = createApprovals({ hitl: (provider) => (provider === 'local' ? local?.hitl?.() ?? null : real.hitl()) });
  const realRefusal = (req) => liveRefusal(realCtx(req)) ?? (realLevel() ? null : notConfiguredText(real.missing(), real.problem()));
  const mockCtx = (req) => ({ env, bind, headers: trustedProxyHeaders(req.headers, proxyOrigin()) });
  // Owner 2026-11-13: Real gets the same trusted-proxy exception as Mock sign-in. The shared lab-proxy is the owner's own
  // process on this machine; when a request carries exactly its two headers (X-Forwarded-Host = the proxy origin, proto = its
  // scheme) and nothing else that names a proxy or a client address, the pair is dropped before the live guard runs. Any other
  // proxy header, or a mismatch, keeps the headers whole and Real stays refused — an untrusted caller cannot forge the pair.
  const realCtx = (req) => ({ env, bind, headers: trustedProxyHeaders(req.headers, proxyOrigin()) });
  // The opening mode is derived once at start-up, but the live guard decides per request (a proxy header, say). A workspace that sits on Real answers on the
  // lab's own steps for a request the guard refuses, so the page is never left with only refusals and no control to leave them. An explicit body.mode is
  // never changed by this (it keeps its 403).
  const modeFor = (req, m) => (m === 'live' && liveRefusal(realCtx(req)) ? 'mock' : m);
  // vertical: absent means the default; present must be a known id (an old airline id is mapped to airlines). Returns the id, or null after answering.
  const verticalOf = (raw, res) => {
    if (raw === undefined) return DEFAULT_VERTICAL;
    const v = canonicalVertical(raw);
    if (!isKnownVertical(v)) { res.status(400).json({ error: 'bad_vertical', detail: 'vertical is not one of the listed ids' }); return null; }
    return v;
  };

  // A Real run (full or identity provider only) joins the workspace's history. The network calls are done outside the workspace lock; the cap is
  // checked again inside it. lastRun keeps the full run object so tests (and only tests: the page never calls it) can read it without draining a
  // streamed answer; Reset clears it with the rest.
  const recordLive = async (id, uc, vertical, run, res) => {
    const out = await workspaces.write(id, (s) => {
      if (s.runs.length >= MAX_RUNS) throw refuse('workspace_full', `this workspace already holds ${MAX_RUNS} runs; Reset it to continue`, 409);
      s.seq += 1;
      s.runs.push({ seq: s.seq, id: uc.id, vertical, persona: null, outcome: run.outcome, matchesExpected: null, traceId: run.traceId });
      s.lastRun = { ...run, seq: s.seq };
      return { seq: s.seq, run };
    });
    // Rule 27: a Real run's hops are recorded the same way; its rows say which hops were real calls and which were MOCK-labelled.
    const obsId = runLog.mock(() => runEvents(run), { source: 'real' });
    res.set('traceparent', out.run.traceparent);
    return res.json({ ok: true, workspace: id, seq: out.seq, run: out.run, ...(obsId ? { obs: { id: obsId } } : { obs: null, obsNote: NO_RUN_BEGAN }) });
  };

  api.get('/info', (req, res) => {
    noStore(res);
    const realAvailable = realRefusal(req) === null;
    res.json({
      mode: modeFor(req, openingMode), modes: MODES, simulated: true,
      version: (() => { try { return JSON.parse(fs.readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version || null; } catch { return null; } })(),
      hosted: isHosted(env), hostedBanner: isHosted(env) ? HOSTED_BANNER : null, // the hosted build (mock only) and the banner the page shows for it
      total: MANIFEST.meta.total, counts: MANIFEST.meta.counts, sourceRef: MANIFEST.source, personas: PERSONAS, verticals: verticalList(),
      source: modeFor(req, workspaces.peek('default').mode) === 'live' ? 'real' : 'mock', // rule 19: the default workspace's current source
      realAvailable, // rule 19: whether Real (this app's live PingOne path) is configured
      guards: { mockSignIn: mockSignInRefusal(mockCtx(req)) === null ? 'allowed' : 'refused', live: realAvailable ? 'allowed' : 'refused' },
      shelfUrl: shelfInfo(env).shelfUrl, // the header Shelf button uses this one (a proxy-mounted page cannot reach /api/shelf with cookies omitted)
      liveSettings: { configured: live.configured() && !real.wanted(), origin: real.wanted() ? null : live.origin() }, // the old path's one origin (no environment id, no client)
      // Full Real (owner, 2026-11-10): which Real this lab has, the settings it still needs (names only), the redirect URI the user app must list,
      // and the origins a Real run may reach. Never a value of a setting.
      real: {
        level: realLevel(), label: REAL_LABELS[realLevel() ?? 'none'], missing: realLevel() === 'full' ? [] : real.missing(),
        redirectUri: REDIRECT_URI, origins: realLevel() === 'full' ? real.origins() : realLevel() === 'idp-only' ? [live.origin()] : [],
        note: NEEDS_PINGONE_NOTE, // PingFederate is design-only: the plain note a PingFederate-only user gets
      },
      // Which providers can answer a Real run (data, no URL, port, secret or token): the setting, hosted, whether the SE gateway and an SE tool server are set, the local tool server's state.
      provider: providers.info(),
    });
  });

  api.get('/story', (req, res) => {
    staticCatalog(res);
    const v = verticalOf(req.query.vertical, res); if (!v) return;
    if (!isFullVertical(v)) return res.status(501).json({ error: 'vertical_stub', detail: 'this vertical is a data stub: it has a name and no story yet' });
    res.json(buildStory(loadCast(configFile, v), v));
  });

  // Story mode (rule 27 family pattern): the wording at GET /api/story, from video/captions.md (the shared parser, pinned).
  api.get('/story/wording', (_req, res) => {
    staticCatalog(res);
    const { status, body } = storyResponse();
    res.status(status).json(body);
  });

  // The agent's instructions: the default, the presets and the phrases the simulated agent obeys (instructions.js). Static, cast filled.
  api.get('/instructions', (req, res) => {
    staticCatalog(res);
    const v = verticalOf(req.query.vertical, res); if (!v) return;
    if (!isFullVertical(v)) return res.status(501).json({ error: 'vertical_stub', detail: 'this vertical is a data stub: it has a name and no instructions yet' });
    res.json(instructionsConfig(loadCast(configFile, v)));
  });

  // A diagram by name (diagram-studio/1 data, cast filled). An unknown name falls back to the first one and is never echoed.
  api.get('/diagram', (req, res) => {
    staticCatalog(res);
    const v = verticalOf(req.query.vertical, res); if (!v) return;
    const name = typeof req.query.name === 'string' && DIAGRAM_NAMES.includes(req.query.name) ? req.query.name : DIAGRAM_NAMES[0];
    res.json({ names: DIAGRAM_NAMES, diagram: buildDiagram(loadCast(configFile, isFullVertical(v) ? v : DEFAULT_VERTICAL), name) });
  });

  api.get('/usecases', (req, res) => {
    staticCatalog(res);
    const v = verticalOf(req.query.vertical, res); if (!v) return;
    const track = req.query.track;
    if (track !== undefined && !(typeof track === 'string' && Object.hasOwn(TRACKS, track))) return res.status(400).json({ error: 'bad_track', detail: 'track is not one of the eight tracks' });
    const cast = loadCast(configFile, isFullVertical(v) ? v : DEFAULT_VERTICAL);
    const tracks = Object.keys(TRACKS).filter((t) => track === undefined || t === track).map((t) => {
      const items = MANIFEST.usecases.filter((u) => u.track === t).map((u) => view(u, cast, gateOpts(v), isFullVertical(v) ? v : DEFAULT_VERTICAL));
      return { track: t, count: items.length, usecases: items };
    });
    res.json({ schema: 'aeroguard-agent-governance-usecases/1', vertical: v, pack: isFullVertical(v) ? 'full' : 'stub', total: tracks.reduce((n, t) => n + t.count, 0), source: MANIFEST.source, meta: MANIFEST.meta, tracks });
  });

  // What to type, per vertical (data/prompts.json). A stub vertical answers 200 with no prompts: it has no demo pack yet.
  api.get('/prompts', (req, res) => {
    staticCatalog(res);
    const v = verticalOf(req.query.vertical, res); if (!v) return;
    res.json({ schema: 'aeroguard-agent-governance-prompts/1', vertical: v, pack: isFullVertical(v) ? 'full' : 'stub', prompts: promptsFor(v) });
  });

  // The llama.cpp brain (Step 2): is it there, and which use case of the vertical's What to type list fits the words. It returns an id or a
  // reason, never text of its own; the page runs the engine with the id and writes the reply from the run.
  // Without ?check=1 it only says whether a model is configured and calls nothing; the page checks only after the visitor picks llama.cpp.
  api.get('/brain', async (req, res) => {
    noStore(res);
    const s = req.query.check === '1' ? await brain.status() : { available: null, reason: brain.configured() ? null : brain.offReason() };
    res.json({ schema: 'aeroguard-agent-governance-brain/1', configured: brain.configured(), available: s.available, label: brain.label(), reason: s.reason, message: s.reason ? REASONS[s.reason] : null });
  });
  api.post('/brain/pick', jsonWrites, async (req, res, next) => {
    try {
      noStore(res);
      if (!strict(req, res, KEYS.pick)) return;
      const body = bodyOf(req);
      const vertical = verticalOf(body.vertical, res); if (!vertical) return;
      if (typeof body.text !== 'string' || body.text.length > 400) return res.status(400).json({ error: 'bad_text', detail: 'text must be a string of at most 400 characters' });
      const r = await brain.pick(body.text, promptsFor(vertical));
      res.json(r.ok ? { ok: true, uc: r.uc, ms: r.ms ?? null } : { ok: false, reason: r.reason, message: REASONS[r.reason] });
    } catch (e) { next(e); }
  });

  api.get('/usecases/:id', (req, res) => {
    staticCatalog(res);
    const uc = findUseCase(req.params.id);
    if (!uc) return res.status(404).json({ error: 'unknown_use_case' });
    const v = verticalOf(req.query.vertical, res); if (!v) return;
    res.json({ vertical: v, usecase: view(uc, loadCast(configFile, isFullVertical(v) ? v : DEFAULT_VERTICAL), gateOpts(v), isFullVertical(v) ? v : DEFAULT_VERTICAL) });
  });

  // The Sign in dialog (full Real). GET: whether sign-in is available, who is signed in, and the username to prefill (from AAG_DEMO_USERNAME).
  // POST {password}: the pi.flow sign-in on the server (real.js). The password is used once and never stored, logged or returned; errors are fixed text.
  const signInRefusal = (req) => liveRefusal(realCtx(req)) ?? (realLevel() === 'full' ? null : notConfiguredText(real.missing(), real.problem()));
  api.get('/signin', async (req, res, next) => {
    try {
    const id = ws(req, res); if (!id) return;
    noStore(res);
    const why = signInRefusal(req);
    // Owner 2026-11-16: a workspace with no token (a new tab, an expired token) signs in from the PingOne session when there is one: no password again.
    const s = why ? null : await real.ensureSession(id, parseTraceparent(req.headers.traceparent) ? req.headers.traceparent : randomTraceparent());
    res.json({ available: why === null, reason: why, method: 'pi.flow', redirect: false, username: why ? null : real.username(), signedIn: Boolean(s), user: s ? real.userOf(s) : null });
    } catch (e) { next(e); }
  });
  // One answer for every sign-in step: signed in, one more step for the dialog (more), or a fixed-text refusal. Never a password, a code or a secret.
  const signInAnswer = (res, out) => {
    if (out.ok) return res.json({ signedIn: true, user: out.user, steps: out.steps });
    if (out.more) return res.json({ signedIn: false, next: out.more, message: out.message, steps: out.steps });
    return res.status(out.status).json({ error: out.error, message: out.message, pingone: out.pingone ?? null, steps: out.steps });
  };
  const runSignIn = (key, handler) => async (req, res, next) => {
    try {
      const id = ws(req, res); if (!id) return;
      noStore(res);
      if (!strict(req, res, KEYS[key])) return;
      const why = signInRefusal(req);
      if (why) return res.status(409).json({ error: 'real_not_available', message: why });
      const tp = parseTraceparent(req.headers.traceparent) ? req.headers.traceparent : randomTraceparent();
      let out;
      try { out = await handler(id, bodyOf(req), tp, res); if (out === undefined) return; } catch (e) {
        if (e instanceof RealRefused) return res.status(e.status).json({ error: e.code, message: e.message });
        throw e;
      }
      return signInAnswer(res, out);
    } catch (e) { return next(e); }
  };
  const secretText = (v, res, what) => {
    if (typeof v !== 'string' || v.length < 1 || v.length > 256) { res.status(400).json({ error: 'bad_password', detail: `type ${what} (1 to 256 characters)` }); return null; }
    return v;
  };
  api.post('/signin', jsonWrites, runSignIn('signin', (id, b, tp, res) => {
    const pw = secretText(b.password, res, 'the password'); if (pw === null) return undefined;
    return real.signIn(id, pw, tp);
  }));
  // "Forgot password?", the code, the new password; and the forced change of a temporary or expired one (owner 2026-11-17). All drive PingOne's pi.flow
  // password actions on the server; a waiting flow lasts ten minutes and holds no password or code. Secrets are used once and never stored, logged or returned.
  // Whether PingOne's sign-on policy offers password recovery (the dialog shows "Forgot password?" only then): true, false, or null when PingOne could not be asked.
  api.get('/signin/options', async (req, res, next) => {
    try {
      const id = ws(req, res); if (!id) return;
      noStore(res);
      const why = signInRefusal(req);
      const recovery = why ? false : await real.recoveryOffered(parseTraceparent(req.headers.traceparent) ? req.headers.traceparent : randomTraceparent());
      res.json({ recovery: recovery === true });
    } catch (e) { next(e); }
  });
  api.post('/signin/forgot', jsonWrites, runSignIn('signinForgot', (id, b, tp) => real.forgot(id, tp)));
  api.post('/signin/code', jsonWrites, runSignIn('signinCode', (id) => real.sendCode(id)));
  api.post('/signin/recover', jsonWrites, runSignIn('signinRecover', (id, b, tp, res) => {
    const code = typeof b.recoveryCode === 'string' ? b.recoveryCode.trim() : '';
    if (!/^[A-Za-z0-9]{4,16}$/.test(code)) { res.status(400).json({ error: 'bad_code', detail: 'type the recovery code from the email (letters and digits)' }); return undefined; }
    const np = secretText(b.newPassword, res, 'the new password'); if (np === null) return undefined;
    return real.recover(id, code, np, tp);
  }));
  api.post('/signin/change', jsonWrites, runSignIn('signinChange', (id, b, tp, res) => {
    const cur = secretText(b.currentPassword, res, 'the current password'); if (cur === null) return undefined;
    const np = secretText(b.newPassword, res, 'the new password'); if (np === null) return undefined;
    return real.changePassword(id, cur, np, tp);
  }));
  api.post('/signin/cancel', jsonWrites, (req, res) => {
    const id = ws(req, res); if (!id) return;
    noStore(res);
    if (!strict(req, res, KEYS.signinCancel)) return;
    real.cancelSignIn(id);
    res.json({ cancelled: true });
  });
  api.post('/signout', jsonWrites, (req, res) => {
    const id = ws(req, res); if (!id) return;
    noStore(res);
    if (!strict(req, res, KEYS.signout)) return;
    real.signOut(id);
    real.forgetP1(); // an explicit Sign out also forgets the PingOne session: the next sign-in asks for the password
    res.json({ signedIn: false });
  });

  // Rule 19 (owner, 2026-11-02): GET /api/info gains source + realAvailable; POST /api/mode {source:"mock"|"real"}
  // switches at runtime. "real" maps onto this app's live machinery (PingOne credentials); the workspace PUT /mode stays.
  api.post('/mode', jsonWrites, async (req, res, next) => {
    try {
      const id = ws(req, res); if (!id) return;
      noStore(res);
      const b = bodyOf(req);
      if (!b || typeof b !== 'object' || Array.isArray(b) || Object.keys(b).length !== 1 || !['mock', 'real'].includes(b.source)) {
        return res.status(400).json({ error: 'bad_body', detail: 'body must be exactly {"source": "mock" or "real"}' });
      }
      const mode = b.source === 'real' ? 'live' : 'mock';
      if (mode === 'live') {
        const why = realRefusal(req);
        if (why) return res.status(409).json({ error: 'conflict', message: why });
      }
      await workspaces.write(id, (s) => { s.mode = mode; });
      return res.json({ source: b.source, workspace: id });
    } catch (e) { return next(e); }
  });

  api.get('/mode', (req, res) => {
    const id = ws(req, res); if (!id) return;
    noStore(res);
    const s = workspaces.peek(id);
    const why = realRefusal(req);
    res.json({ workspace: id, mode: modeFor(req, s.mode), modes: MODES, live: why === null ? 'allowed' : 'refused', liveReason: why });
  });

  // ---- The approval service (owner 2026-11-13): the mock phone, reusable for any hold ----
  // POST /api/approval/start {kind, tool, amount, description, challengeId?} — mock sessions mint a lab challenge;
  // real sessions REQUIRE the challengeId a REAL_HOLD run returned (the gateway minted it). The session id is
  // lab-minted random hex; the gateway's id never leaves the server.
  api.post('/approval/start', jsonWrites, (req, res) => {
    const id = ws(req, res); if (!id) return;
    noStore(res);
    const b = bodyOf(req);
    const kind = b.kind === 'real' ? 'real' : 'mock';
    if (kind === 'real' && (typeof b.challengeId !== 'string' || b.challengeId.length > 128 || !/^[A-Za-z0-9-]+$/.test(b.challengeId))) return res.status(400).json({ error: 'bad_challenge', detail: 'a real approval needs the challengeId the run returned' });
    if (b.tool !== undefined && (typeof b.tool !== 'string' || b.tool.length > 120)) return res.status(400).json({ error: 'bad_tool', detail: 'tool must be a short string' });
    if (b.amount !== undefined && b.amount !== null && !Number.isFinite(b.amount)) return res.status(400).json({ error: 'bad_amount', detail: 'amount must be a number' });
    if (b.description !== undefined && (typeof b.description !== 'string' || b.description.length > 300)) return res.status(400).json({ error: 'bad_description', detail: 'description must be a short string' });
    // Which provider minted the challenge (the run says: run.provider); a fixed enum, default the SE service.
    if (b.provider !== undefined && b.provider !== 'se' && b.provider !== 'local') return res.status(400).json({ error: 'bad_provider', detail: 'provider must be se or local' });
    return res.json({ ok: true, approval: approvals.start({ workspace: id, kind, tool: b.tool, amount: b.amount ?? null, description: b.description ?? '', challengeId: b.challengeId ?? null, provider: b.provider ?? 'se' }) });
  });
  // GET /api/approval/status?id= — the phone polls this while pending.
  api.get('/approval/status', (req, res) => {
    const id = ws(req, res); if (!id) return;
    noStore(res);
    const approval = approvals.status(id, req.query.id);
    if (!approval) return res.status(404).json({ error: 'unknown_approval', detail: 'no such approval session in this workspace' });
    return res.json({ ok: true, approval });
  });
  // POST /api/approval/decide {id, approved} — the mock phone's answer. A REAL approval is recorded with the SE HITL
  // service (fail closed: a failed record is not an approval) and the session then carries the receipt for the retry.
  api.post('/approval/decide', jsonWrites, async (req, res, next) => {
    const id = ws(req, res); if (!id) return;
    noStore(res);
    const b = bodyOf(req);
    if (typeof b.id !== 'string' || typeof b.approved !== 'boolean') return res.status(400).json({ error: 'bad_decision', detail: 'id and approved (boolean) are required' });
    try {
      const approval = await approvals.decide(id, b.id, b.approved);
      if (!approval) return res.status(404).json({ error: 'unknown_approval', detail: 'no such approval session in this workspace' });
      return res.json({ ok: true, approval });
    } catch (e) { next(e); }
  });

  api.put('/mode', jsonWrites, async (req, res, next) => {
    try {
      const id = ws(req, res); if (!id) return;
      noStore(res);
      if (!strict(req, res, KEYS.mode)) return;
      const mode = modeOf(bodyOf(req).mode);
      if (!mode) return res.status(400).json({ error: 'bad_mode', detail: 'mode must be mock or live' });
      if (mode === 'live') {
        const why = liveRefusal(realCtx(req));
        if (why) return res.status(403).json({ error: 'live_not_allowed', detail: why });
      }
      await workspaces.write(id, (s) => { s.mode = mode; });
      return res.json({ workspace: id, mode });
    } catch (e) { return next(e); }
  });

  // The record of one observability run (rule 27), asked for by the id the run's own answer carried.
  api.get('/run-record', async (req, res) => {
    noStore(res);
    if (Object.keys(req.query).some((k) => k !== 'runId')) return res.status(400).json({ error: 'unknown_field', detail: 'the query carries a parameter this route does not take' });
    const id = req.query.runId;
    if (typeof id !== 'string' || !/^run-[0-9a-f]{6}-[0-9]{1,9}$/.test(id)) return res.status(400).json({ error: 'bad_run_id', detail: 'runId must be the id of one run' });
    const run = runLog.get(id);
    if (!run) return res.json({ record: null, message: NO_LONGER_KEPT });
    try {
      return res.json({ record: await recordOf(run) });
    } catch (err) {
      if (err instanceof RunObsError) return res.status(err.status).json({ error: err.code, detail: err.message });
      reportFailure('record', err);
      return res.status(500).json({ error: 'server_error', detail: 'The lab could not build this run\'s record (the server log says why).' });
    }
  });

  api.get('/runs', (req, res) => {
    const id = ws(req, res); if (!id) return;
    noStore(res);
    const s = workspaces.peek(id);
    res.json({ workspace: id, mode: modeFor(req, s.mode), count: s.runs.length, max: MAX_RUNS, runs: s.runs });
  });

  // The workspace's last run, whole. The page never calls this (it holds its own runs); the e2e uses it so its checks do
  // not have to drain a streamed answer (Playwright's response body races the page's stream reader and can hang).
  api.get('/run-last', (req, res) => {
    const id = ws(req, res); if (!id) return;
    noStore(res);
    const s = workspaces.peek(id);
    res.json({ workspace: id, run: s.lastRun ?? null });
  });

  api.post('/run/:id', jsonWrites, async (req, res, next) => {
    try {
      const id = ws(req, res); if (!id) return;
      noStore(res);
      if (!strict(req, res, KEYS.run)) return;
      const body = bodyOf(req);
      const uc = findUseCase(req.params.id);
      if (!uc) return res.status(404).json({ error: 'unknown_use_case' });
      const vertical = verticalOf(body.vertical, res); if (!vertical) return;
      if (body.persona !== undefined && !isPersona(body.persona)) return res.status(400).json({ error: 'bad_persona', detail: 'persona must be standard or premium' });
      // The brain the browser actually used and what the visitor typed (or the chip text). `said` is data: it goes on the prompt hop only, cleaned
      // first like all free text (zero-width and bidi removed, control characters to spaces, every credential shape masked, long-blob included).
      if (body.brain !== undefined && body.brain !== 'scripted' && body.brain !== 'llama') return res.status(400).json({ error: 'bad_brain', detail: 'brain must be scripted or llama' });
      if (body.said !== undefined && (typeof body.said !== 'string' || body.said.length > 400)) return res.status(400).json({ error: 'bad_said', detail: 'said must be a string of at most 400 characters' });
      // An approved phone session of this workspace (the page sends it on the retry after an approval; unknown or unapproved ids are ignored below).
      if (body.approvalId !== undefined && (typeof body.approvalId !== 'string' || body.approvalId.length > 64)) return res.status(400).json({ error: 'bad_approval', detail: 'approvalId must be a string of at most 64 characters' });
      // The agent's instructions (Mock only: a Real run sends no instructions to anything). Free text: cleaned like `said`.
      if (body.instructions !== undefined && (typeof body.instructions !== 'string' || body.instructions.length > MAX_INSTRUCTIONS)) return res.status(400).json({ error: 'bad_instructions', detail: `instructions must be a string of at most ${MAX_INSTRUCTIONS} characters` });
      const requested = body.mode === undefined ? modeFor(req, workspaces.peek(id).mode) : modeOf(body.mode);
      if (!requested) return res.status(400).json({ error: 'bad_mode', detail: 'mode must be mock or live' });
      if (!isFullVertical(vertical)) return res.status(501).json({ error: 'vertical_stub', detail: 'this vertical is a data stub: it has a name and no pack yet' });
      // The mock engine's run. `gate` is set when this is a Real-mode request for a use case that cannot run Real: it runs here, labelled.
      const runMock = async (gate) => {
        const why = mockSignInRefusal(mockCtx(req));
        if (why) {
          // A use case that cannot run Real is run on the mock engine instead (owner 2026-11-16); if the mock engine is not available here, say so.
          if (gate) return res.status(403).json({ error: 'mock_in_real_refused', detail: `“${uc.title}” cannot run Real (${gate.reason}) and sign-in is not available here to run it on the lab's own steps instead: ${why}`, live: liveNote(uc) });
          return res.status(403).json({ error: 'mock_signin_refused', detail: why });
        }
        const out = await workspaces.write(id, (s) => {
          if (s.runs.length >= MAX_RUNS) throw refuse('workspace_full', `this workspace already holds ${MAX_RUNS} runs; Reset it to continue`, 409);
          const run = withSource(runUseCase(uc, { cast: loadCast(configFile, vertical), vertical, persona: body.persona, brain: body.brain, said: body.said === undefined ? undefined : cleanFree(body.said, 400), instructions: body.instructions === undefined ? undefined : cleanFree(body.instructions, MAX_INSTRUCTIONS), traceparent: parseTraceparent(req.headers.traceparent) ? req.headers.traceparent : randomTraceparent(), seed: 'run' }));
          // Run in Real mode on the mock engine: the run says why (the same realGate the picker shows), and every hop is already labelled MOCK.
          if (gate) { run.realGate = { real: false, reason: gate.reason }; run.live = liveNote(uc); }
          s.seq += 1;
          s.runs.push({ seq: s.seq, id: uc.id, vertical, persona: run.persona, outcome: run.outcome, matchesExpected: run.matchesExpected, ...(run.useCase?.labelSource ? { labelSource: run.useCase.labelSource } : {}), traceId: run.traceId });
          s.lastRun = { ...run, seq: s.seq };
          return { seq: s.seq, run };
        });
        // Rule 27: the run's hops become the observability record, computed once. The head key is `obs` (the answer already carries `run`, the engine's full run object).
        const obsId = runLog.mock(() => runEvents(out.run), { source: 'mock' });
        const head = obsId ? { obs: { id: obsId } } : { obs: null, obsNote: NO_RUN_BEGAN };
        res.set('traceparent', out.run.traceparent);
        return res.json({ ok: true, workspace: id, seq: out.seq, run: out.run, ...head });
      };
      if (requested === 'live') {
        const why = liveRefusal(realCtx(req));
        if (why) return res.status(403).json({ error: 'live_not_allowed', detail: why, live: liveNote(uc) });
        const level = realLevel();
        if (!level) return res.status(503).json({ error: 'live_not_configured', detail: notConfiguredText(real.missing(), real.problem()), live: liveNote(uc) });
        if (workspaces.peek(id).runs.length >= MAX_RUNS) return res.status(409).json({ error: 'workspace_full', detail: `this workspace already holds ${MAX_RUNS} runs; Reset it to continue` });
        const traceparent = parseTraceparent(req.headers.traceparent) ? req.headers.traceparent : randomTraceparent();
        const cast = loadCast(configFile, vertical);
        if (level === 'full') {
          await providers.prepare?.();   // a tool server mid-restart is waited for (up to 5 s) so the gate below sees it, not the lab's own steps
          const gate = realGate(uc, cast, gateOpts(vertical));
          if (!gate.real) {
            // Owner 2026-11-16 (reversing 2026-11-13): a use case that cannot run Real runs on the labelled mock engine instead. Every hop says MOCK and
            // the run carries the reason (the same one the picker shows), so it is never mistaken for a real run.
            return await runMock(gate);
          }
          // The provider is chosen ONCE per run, here, and real.run never chooses again: a failure of the picked provider is an honest "no decision", never a switch.
          const pick = await providers.choose({ capability: gate.capability, pack: toolPackOf(gate.tool) });
          if (!pick) return await runMock({ real: false, reason: 'no provider is available for this run' });
          const session = await real.ensureSession(id, traceparent);
          if (!session) return res.status(401).json({ error: 'sign_in_required', detail: 'Sign in first: this run is made as you. Use Sign in (pi.flow, the username is filled in for you).' });
          let run;
          // Owner 2026-11-13: body.approvalId carries an APPROVED HITL session id; the lab swaps it for the gateway's
          // challenge id (server-side only) so the retry discharges the consent. The approval must belong to this
          // workspace and be approved — otherwise it is ignored (a plain run).
          const approvalReceipt = typeof body.approvalId === 'string' ? approvals.receiptOf(id, body.approvalId) : null;
          // Owner 2026-11-28: body.stream = true draws the sequence live. The answer is NDJSON (text/x-ndjson): one
          // {type:"hop", hop} line the moment the run finishes each hop (enriched, the same shape the finished run carries),
          // then the ordinary full answer as one {type:"done", ...} line. A hop line and the done line never disagree:
          // the done line's run is authoritative. An error before any hop still answers JSON with its status, so the
          // page's existing error handling works; once the stream has begun it ends with {type:"error", ...} and status
          // 200 on the line (the headers are already sent). Mock runs and the identity-provider-only Real path ignore
          // stream: they are fast, and their answer shape is pinned by tests.
          if (body.stream === true) {
            res.status(200);
            res.set('Content-Type', 'text/x-ndjson; charset=utf-8');
            res.set('Cache-Control', 'no-store');
            res.set('X-Accel-Buffering', 'no');
            res.flushHeaders?.();
            const line = (obj) => { if (!res.writableEnded) res.write(`${JSON.stringify(obj)}\n`); };
            try {
              run = await real.run(uc, {
                vertical, tool: gate.tool, traceparent, session, receipt: approvalReceipt ?? null, a2a: gate.a2a === true, pick,
                onHop: (hop) => line({ type: 'hop', hop }),
              });
              return recordLive(id, uc, vertical, run, { set: () => {}, json: (payload) => { line({ type: 'done', ...payload }); res.end(); } });
            } catch (e) {
              if (e instanceof RealRefused) { line({ type: 'error', error: e.code === 'busy' ? 'live_busy' : e.code, detail: e.message }); return res.end(); }
              // A non-refusal failure (a bug, a network collapse): the headers are already ndjson, so the error handler
              // cannot answer JSON. End the stream with an error line instead — an open stream would leave the page's
              // postJsonStream waiting forever and `running` stuck true, refusing every later run.
              reportFailure('run-stream', e);
              line({ type: 'error', error: 'internal_error', detail: 'The run failed unexpectedly; the server log says why.' });
              return res.end();
            }
          }
          try { run = await real.run(uc, { vertical, tool: gate.tool, traceparent, session, receipt: approvalReceipt ?? null, a2a: gate.a2a === true, pick }); } catch (e) {
            if (e instanceof RealRefused) return res.status(e.code === 'busy' ? 429 : e.status).json({ error: e.code === 'busy' ? 'live_busy' : e.code, detail: e.message });
            throw e;
          }
          return recordLive(id, uc, vertical, run, res);
        }
        let run;
        try { run = await live.run(uc, { vertical, traceparent }); } catch (e) {
          if (e instanceof LiveRefused) {
            const [status, error] = e.code === 'busy' ? [429, 'live_busy'] : e.code === 'not_configured' ? [503, 'live_not_configured'] : [502, 'live_refused'];
            return res.status(status).json({ error, detail: e.message });
          }
          throw e;
        }
        return recordLive(id, uc, vertical, run, res);
      }
      return await runMock(null);
    } catch (e) { return next(e); }
  });

  // Reset clears this workspace's mode and runs and nothing else.
  api.post('/reset', jsonWrites, async (req, res, next) => {
    try {
      const id = ws(req, res); if (!id) return;
      noStore(res);
      if (!strict(req, res, KEYS.reset)) return;
      await workspaces.reset(id);
      real.signOut(id); // Reset also ends this workspace's Real token session; the PingOne session stays, so the next run signs in silently
      runLog.clear(); // Reset clears the observability records too (rule 27).
      return res.json({ reset: 'ok', workspace: id });
    } catch (e) { return next(e); }
  });

  // The header "Shelf" button. Must sit before the api 404 handler and outside the webDist check (it was unreachable behind both).
  api.get('/shelf', (_req, res) => { res.set('Cache-Control', 'no-store'); res.json(shelfInfo(env)); });

  api.use((_req, res) => res.status(404).json({ error: 'not_found' }));
  app.use('/api', api);
  if (fs.existsSync(path.join(webDist, 'index.html'))) {
    if (isHosted(env)) {
      // Hosted: the served HTML already carries the hosted banner inside #root (fixed text, React replaces it on load), so the page says it is
      // hosted before any script runs and to a reader without scripts.
      const html = fs.readFileSync(path.join(webDist, 'index.html'), 'utf8')
        .replace('<div id="root"></div>', `<div id="root"><p class="banner" role="note" data-state="hosted" data-testid="banner">${HOSTED_BANNER.replace(/'/g, '&#39;')}</p></div>`);
      const page = (_req, res) => { res.set('Cache-Control', 'no-store'); res.type('html').send(html); };
      app.get(['/', '/index.html'], page);
      app.use(express.static(webDist, { index: false }));
      app.get(/^\/(?!api\/).*/, page);
    } else {
      app.use(express.static(webDist));
      app.get(/^\/(?!api\/).*/, (_req, res) => res.sendFile(path.join(webDist, 'index.html')));
    }
  }
  // The last two handlers catch everything that is left, for every method and every path: Express's default answers ("Cannot POST /<path>", or an
  // HTML stack trace with file paths) would echo the path the visitor typed, which may be a token. Fixed JSON, no path.
  app.use((_req, res) => res.status(404).json({ error: 'not_found' }));
  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => {
    const status = Number(err?.status || err?.statusCode);
    if (err instanceof InputError) return res.status(err.status).json({ error: err.code, detail: err.message });
    if (status === 413) return res.status(413).json({ error: 'payload_too_large' });
    if (status >= 400 && status < 500) return res.status(status).json({ error: 'bad_request' });
    return res.status(500).json({ error: 'internal_error' });
  });
  return app;
}

export function startHttpServer({ port, host, app = createApp({ bind: host }) } = {}) {
  return new Promise((resolve, reject) => {
    const server = app.listen(port, host, () => resolve({ server, url: `http://${host}:${server.address().port}/` }));
    server.once('error', reject);
  });
}
