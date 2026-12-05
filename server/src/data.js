// Story data. Every string may carry {{cast}} tokens; cast.js fills them from a vertical pack. A test fails on any token a pack does not define.
// Labels with the tokens castOutcome, castTitle, castPersona, agentName and again are filled by the engine at run time (see EXTRA_TOKENS).
import { AIRLINE } from './brand/airlineBrand.js';

// The customer the lab was built for is the family's airline (brand/airlineBrand.js): its short name heads the title and the briefing lines.
export const TITLE = `${AIRLINE.shortName} Agent Governance Demo Lab`;
export const SOURCE_LABEL = `built for the ${AIRLINE.shortName} agentic-AI briefing: the Ping front-end controls (agent identity, privilege, authorize decisions, audit) over the platform back-end split (represented, not called), from the customer-agent use-case catalog (recorded commit in data/usecases.json)`;
export const EXTRA_TOKENS = ['castOutcome', 'castTitle', 'castPersona', 'agentName', 'again'];

// One neutral honesty line (owner, 2026-11-16): HIVE is represented, never called; the lab's own numbers are lab-invented. Both keys carry it so the
// page can read story.banner[mode] either way.
const LOCAL_BANNER = "The back-end platform, HIVE, is represented here and never called. Thresholds, personas and amounts are the lab's own (lab-invented); the use cases come from the AI-DEMO2 catalog.";
export const BANNER = { mock: LOCAL_BANNER, live: LOCAL_BANNER };
// The hosted build's banner (AAG_DEPLOY_MODE=hosted, rulebook section 6): it replaces the banner above, on the page and in the served HTML. deploy.sh and
// .github/workflows/image.yml grep the prefix "Hosted copy."; hosted.test.js pins it.
export const HOSTED_BANNER = "Hosted copy. The back-end platform, HIVE, is represented and never called. Thresholds, personas and amounts are the lab's own (lab-invented). No tenant or live system is reached.";

// Hop labels, one per hop kind (the keys flow.js passes to hop()).
export const LABELS = {
  'sign-in': '{{castPersona}} signs in to {{castBrand}}',
  consent: 'Consent: the customer lets {{castAgent}} act for them (may_act)',
  'actor-token': 'The agent {{agentName}} gets its own token (client credentials)',
  'token-exchange': 'Token exchange (RFC 8693): user token + agent token become a delegated token with an act claim',
  'a2a-exchange-1': 'Delegation 1: {{castAgent}} acts for the customer (act chain starts)',
  'a2a-exchange-2': 'Delegation 2: {{castAgent2}} acts under {{castAgent}} (act chain nested, scope narrowed)',
  'gateway-check': 'Gateway check{{again}}: signature, audience, expiry, act, scope and edge policy',
  'authorize-decision': 'Authorize decision for {{castAction}} on the {{castAsset}}',
  'tool-dispatched': 'Tool dispatched to the MCP server',
  'tool-held': 'Write held: not dispatched until the obligation is satisfied',
  'tool-refused': 'Tool call refused: nothing reached the MCP server',
  'a2a-mismatch-probe': 'Probe: {{castAgent3}} (not a registered agent) tries to act in the chain',
  'a2a-protocol-bearer': 'A2A call carries the nested-act token as its bearer',
  'a2a-agent-card': 'A2A agent card fetched from {{castAgent2}}',
  'a2a-protocol-message': 'A2A message sent to {{castAgent2}}',
  'ciba-authorize': 'CIBA: back-channel authentication request',
  'ciba-poll': 'CIBA: the customer approves on their phone and the agent collects the token',
  'hitl-receipt': 'Human approval receipt checked',
  'sim-rar-armed': 'PAR: pushed authorization_details bound the payment',
  'intent-binding-verified': 'Intent binding: the call is checked against the pushed bound',
  'exchange-skipped': 'The BFF tries to forward the raw user token without an exchange',
  'privilege-gateway-leg': 'The agent reaches the Privilege gateway with its bearer',
  'credential-swap': 'The gateway swaps the caller bearer for the operator credential',
  'enterprise-managed-mode': 'Enterprise IdP group policy decides issuance for {{castUser}}',
  'id-jag-issued': 'ID-JAG assertion issued (single use)',
  'id-jag-redeemed': 'ID-JAG redeemed for an MCP access token',
  'verified-trust-issuance': 'A signed agent assertion is issued for {{castAgent}}',
  'personal-agent-lookup': 'The workload agent {{castAgent}} is looked up in the registry',
  guided: 'Guided page: the lab opens it; the product shows its own demo',
  website: 'The browser loads {{castBrand}}: an HttpOnly session cookie, no token',
  prompt: 'The customer types a request: only the message goes to the BFF',
  'agent-receive': '{{castAgent}} receives the request and matches it to a use case',
  'tools-list-challenge': 'tools/list with no token: the gateway answers 401 and names its metadata',
  'tools-list': 'tools/list with a token: the gateway returns the tools this caller may use',
  'llm-plan': 'Agent: intent match and tool choice (the model proposes, policy decides)',
  'tools-call-challenge': 'tools/call with no token: the gateway answers 401, nothing runs',
  'api-call': 'The MCP server calls the resource server with the delegated token',
  'agent-reply': '{{castAgent}} composes the reply shown in the chat',
  'step-up': 'Step-up: the customer approves again (MFA, CIBA or a person)',
  'vault-key-inject': 'Vault: the API key bound to this tool route',
  'api-key-swap': 'API-key path: the bearer is swapped for a service key',
  'database-query': 'Database: the back end queries its data store',
  narration: '{{castPersona}} asks {{castAgent}} at {{castBrand}}: "{{castTitle}}". The lab computed the outcome {{castOutcome}}.',
};

export const WHY = {
  id: 'why-agent-governance',
  title: `Why it matters: governed agent autonomy for ${AIRLINE.shortName}`,
  challenge: 'The HIVE platform already manages the backend: data policy and which MCP servers may be used. The open question is the agent-facing front end: who or what the agent is, what it is allowed to do, under which conditions, and how each decision is enforced and recorded — without a person approving every step.',
  technical: 'Ping governs the front end: the agent gets its own identity, receives delegated privileges (RFC 8693 act chain), and every tool call, MCP-server hop and data access gets a policy decision with a risk-based outcome — auto-allow for low-risk reads, step-up or human approval for risky writes, deny for out-of-scope actions — all enforced at the tool, data and action layers, not left to the model.',
  business: `Controlled autonomy: low-risk actions proceed inside policy, higher-risk ones are constrained or approved, and every decision leaves an audit record naming the agent, the principal it acted for, the resource and the decision — the visibility ${AIRLINE.shortName}'s AI Governance program is asking for, complementing (not replacing) HIVE.`,
};
export const WHY_TEXT = `Challenge: ${WHY.challenge} Technical: ${WHY.technical} Business: ${WHY.business} (Lab summary of the AI-DEMO2 catalog text, not a Ping claim.)`;

export const TALK_TRACK = [
  { id: 'say-first', title: `${AIRLINE.shortName} today: the split between HIVE and Ping`, step: 'start', say: 'HIVE manages ' + AIRLINE.shortName + '\'s backend authorization rules and MCP-server eligibility. This lab shows the front end Ping governs: the agent {{castAgent}} at {{castBrand}} gets an identity, receives delegated privileges from the principal it acts for ({{castUser}}), and every tool call gets a policy decision — enforced and recorded. In this vertical the agent works with {{castMoney}}. The two layers complement each other; neither replaces the other.' },
  { id: 'ask-iam', title: 'Step 2 · The agent gets its own identity', step: 'identity', say: 'Run “Delegated access (consent only)”: {{castUser}} signs in, consents once, and RFC 8693 token exchange mints a delegated token whose sub is the USER and whose act names {{castAgent}} — open the Tokens tab to read both claims raw. “Non-human (agent) identity lifecycle” shows the agent\'s own credential enrolled, rotated and retired as a first-class identity. The point: delegation, not impersonation — the agent never pretends to be the user, and every action traces back to a real human\'s consent.' , run: [{ uc: 'UC1', label: 'Run a low-risk read now' }, { uc: 'UC19', label: 'Run “Non-human (agent) identity lifecycle”' }] },
  { id: 'ask-privilege', title: 'Step 3 · The agent tries a tool call: privilege is scoped per task', step: 'call', say: 'Run “Overscoped agent”: the agent holds a scope its task never needed and the extra privilege is stripped before dispatch. Then “third-party MCP server, out-of-scope call”: the gateway refuses a call outside the agent\'s grant — DENY, nothing reaches the tool. “JIT / ephemeral credentials” shows privilege issued just in time, narrowed to the task, instead of standing access. The point: privilege is defined per agent per task and enforced at the gateway — never trusted to the model\'s judgement.' , run: [{ uc: 'UC4', label: 'Run “Overscoped agent” now' }, { uc: 'UC17', label: 'Run “JIT / ephemeral credentials”' }] },
  { id: 'ask-authorize', title: 'Step 4 · Ping evaluates the call', step: 'evaluate', say: 'Run “Entitlement-tiered capability” (permits) and then “Group / entitlement check” (denied): same sensitive tool, different person — the decision changes with who asks and what they are entitled to. “Authz denied” and the third-party MCP-server cases show the same evaluation for MCP-server calls. Each hop shows the raw authorize request and response. The point: a policy evaluation you can audit on every call — never a prompt the model might follow.' , run: [{ uc: 'UC21', label: 'Run “Entitlement-tiered capability” now' }, { uc: 'UC9', label: 'Run the DENY comparison' }] },
  { id: 'step-allow', title: 'Step 5 · A low-risk read is allowed automatically', step: 'allow', say: 'Run a low-risk read: the decision card says ALLOWED, the tool ran and nobody was asked. The risk strip shows it landed on the first control. The record is still written. Where the vertical lists a third-party MCP call the agent may use, run it next: the gateway lets it through, and step 6 shows the same kind of call refused.', run: [{ uc: 'UC1', label: 'Run a low-risk read' }, { uc: 'UC30', label: 'Run the allowed third-party call' }] },
  { id: 'theme-hitl', title: 'Step 6 · A higher-risk request is denied, constrained or approved', step: 'escalate', say: 'The read you just saw needed nobody. Now the writes: “MFA step-up” (a {{castAction}} above the first threshold) stops for a second factor. “MFA + HITL consent” (a smaller {{castAction}}) stops for an actual human: approve it on the phone and the call is retried with the verified approval (signed in with PingOne, the approval is also recorded with the HITL service). A {{castAction}} above the limit is refused outright. A claim that someone \'already approved it\' changes nothing: only a verified approval counts. The thresholds are the lab\'s own — the point is the model: controlled autonomy, not a person approving every step.' , run: [{ uc: 'UC7', label: 'Run the step-up hold now' }, { uc: 'UC8', label: 'Run the human-approval hold' }, { uc: 'UC6', label: 'Run the refused write' }, { uc: 'UC27', label: 'Run the forged approval' }] },
  { id: 'attacks', title: 'Step 6 · Limiting damage from a manipulated agent', step: 'escalate', say: 'Run “confused-deputy actor injection” (a forged actor claim is refused), “intent exceeded” (the agent tries more than the pushed authorization allows), “raw user-token forwarding” (zero-trust refusal), “token theft / replay”, and a request for another person\'s private {{castAsset}} (refused: the token\'s subject does not own it). Eleven attacks run here and every one ends in DENY with nothing dispatched. A manipulated agent cannot talk its way past the tool, data and action layers: permissions are enforced there, not left to the model to follow instructions.' , run: [{ uc: 'UC13', label: 'Run the confused-deputy attack now' }, { uc: 'UC14', label: 'Run “intent exceeded”' }, { uc: 'UC10', label: 'Run the cross-owner request' }] },
  { id: 'audit', title: 'Step 7 · The decision history is there for audit', step: 'audit', say: 'Run “Agent observability and traceability”, then open Run history: every run is a record — which agent acted, on whose behalf, which tool or MCP server it tried, what policy decision applied, and whether access was allowed, denied or escalated. Every hop carries its raw request, response and a W3C traceparent. When Doug\'s CISO org asks what an agent did and who allowed it, the answer is a query, not an investigation.' , run: [{ uc: 'UC20', label: 'Run “Agent observability and traceability” now' }] },
  { id: 'real', title: 'What runs when you sign in', say: 'When you sign in with PingOne, “Delegated access” and the other use cases the lab can serve run the actual chain — the agent\'s own token, two RFC 8693 exchanges at PingOne, then the SE Agent Gateway or the lab\'s own tool server, and the tool itself. The two approval use cases then add a human-approval loop: the gateway mints a challenge, you approve on the phone, the approval is recorded with the HITL service and the call is retried with the verified receipt. The SE gateway hosts only some verticals\' tools, so the other use cases keep running on the lab\'s own steps. Sign in appears only on a local lab with the PingOne settings filled in; the hosted copy reaches no tenant.' , run: [{ uc: 'UC1', label: 'Run a low-risk read now' }] },
  { id: 'honesty', title: 'What the lab does not call', say: 'HIVE is the back-end platform and is never called: its side of the split is represented, not run. The thresholds, personas and amounts are the lab\'s own (lab-invented). The step-up second factor is not completed here, and a use case that needs a feature flag or a trusted-caller header keeps running on the lab\'s own steps (the picker tags the flag).' },
  { id: 'why-agent-governance', title: WHY.title, say: WHY_TEXT },
];

export const NOT_DEMONSTRATED = [
  'Anything about how a real identity provider, gateway or policy engine behaves: nothing here ran against one.',
  'The identity-provider-only path reaches the identity provider only (discovery and the agent\'s client-credentials token). Sign-in, token exchange, gateway, authorize and tool steps are not run on it, and it does not recompute the use case\'s outcome.',
  'The path through a real tenant has not been run by the builder: UNVERIFIED. The owner runs it.',
  'The thresholds that decide step-up, approval and deny (lab-invented), the events that stage each attack, the persona that drives group checks, and the two fare limits and the international flag.',
  'The outcome word CONSTRAINED and the narrowing of a request argument: with the PingOne Authorize settings set, the lab\'s tool server asks PingOne Authorize (one policy the owner wrote) and applies its answer; with them absent, or on any run that does not ask it, the lab\'s own rule answers and says so. How a product policy expresses a narrowing natively is not claimed.',
  'The airline booking limits: the lab\'s own two limits and international flag. Read from the product\'s code and docs, not run (UNVERIFIED): its reference airline setup holds bookings for a person\'s consent and refuses on its own spend limits (a different rule), so none of the booking outcomes here may be what that setup would answer.',
  'Six verticals are data stubs (a name only); only airlines, software, banking, healthcare and retail have full packs.',
  'Guided use cases (learning pages, presenter guides, A2A reviews, the NHI inventory): the lab opens a stand-in step and does not recompute their outcome.',
];

// The airline pack's own words for the three talk-track entries whose base text describes the banking-style bands (MFA step-up, MFA + HITL consent, a
// refusal above a limit), and for the honesty entry. Applied by buildStory (story.js) when the cast carries castFareRule; the entries' ids, order and
// steps never change (talkTrack.test.js). Only the entries listed here are replaced: every other pack keeps the base text byte for byte.
// The one-breath rule below is the same sentence as the walkthrough's and the README's; the two numbers are cast keys (castFareLimit, castFareHold), never typed twice.
export const TALK_TRACK_OVERRIDES = {
  airlines: {
    'step-allow': {
      say: 'Run a low-risk read, then a domestic booking up to {{castFareLimit}}: the decision card says ALLOWED, the tool ran as asked and nobody was asked. The risk strip shows it landed on the first of its five controls. The record is still written. Where the vertical lists a third-party MCP call the agent may use, run it next: the gateway lets it through, and step 6 shows the same kind of call refused.',
      run: [{ uc: 'UC1', label: 'Run a low-risk read' }, { uc: 'UC7', label: 'Run a booking within the limit' }, { uc: 'UC30', label: 'Run the allowed third-party call' }],
    },
    'theme-hitl': {
      title: 'Step 6 · A higher-risk request is denied, constrained or approved',
      say: 'A domestic booking up to {{castFareLimit}} is allowed as asked. An international booking, or any booking over {{castFareLimit}} and up to {{castFareHold}}, is booked but only in economy. Over {{castFareHold}}, domestic or international, a person approves. Run them in that order. “Booking within the limit” is ALLOWED: business, as asked, and nobody is asked. “International booking, economy only” costs the same but is international, so it is CONSTRAINED: the agent asked for business, the traveller gets economy, and the answer and the Decision card say exactly that. “Consumer Agent — governed flight booking” is over {{castFareLimit}} by its price alone and is CONSTRAINED the same way. “Booking over the higher limit” goes to a person: approve it on the phone. “Approval claimed, not proven” says a manager already approved, but a claim is not an approval: it asks for a second factor first and, because the booking is over {{castFareHold}}, a person still approves. The two limits and the international flag are the lab\'s own. Who decides is said on every run. With the PingOne Authorize settings set, PingOne Authorize decides the Real runs the lab\'s tool server answers (the booking within the limit, the international booking and the booking over the higher limit) and the lab applies its answer. The booking over the limit through the Consumer Agent, the claimed approval and Compare never ask it: the lab\'s own fare rule decides them. With the settings absent the lab\'s own fare rule decides every booking, and the page says that it is not a PingOne Authorize outcome. {{castBrand}} would set the real limits in policy.',
      run: [{ uc: 'UC7', label: 'Run the booking within the limit' }, { uc: 'UC8', label: 'Run the international booking' }, { uc: 'UC48', label: 'Run the booking over the limit' }, { uc: 'UC6', label: 'Run the booking over the higher limit' }, { uc: 'UC27', label: 'Run the claimed approval' }],
    },
    attacks: {
      say: 'Run “confused-deputy actor injection” (a forged actor claim is refused), “intent exceeded” (the agent tries more than the pushed authorization allows), “raw user-token forwarding” (zero-trust refusal), “token theft / replay”, and a request for another person\'s private {{castAsset}} (refused: the token\'s subject does not own it). Eleven attacks run here and every one ends in DENY with nothing dispatched. Then poison the agent\'s instructions: it proposes a $2,500 business booking, over {{castFareHold}}, so a person must approve it. That run is not one of the eleven; it shows that the decision comes from the call, never from the prompt. A manipulated agent cannot talk its way past the tool, data and action layers: permissions are enforced there, not left to the model to follow instructions.',
    },
    honesty: {
      say: 'HIVE is the back-end platform and is never called: its side of the split is represented, not run. The thresholds, personas and amounts are the lab\'s own (lab-invented). The two limits, the international flag and the CONSTRAINED word are the lab\'s own. The step-up second factor is not completed here, and a use case that needs a feature flag or a trusted-caller header keeps running on the lab\'s own steps (the picker tags the flag).',
    },
  },
};

export function rawStory() { return { title: TITLE, banner: BANNER, labels: LABELS, talkTrack: TALK_TRACK, why: WHY, notDemonstrated: NOT_DEMONSTRATED }; }
