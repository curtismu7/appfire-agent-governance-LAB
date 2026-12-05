import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import App, { BASE_NAV } from "./App";
import { forgetWorkspace } from "./workspace";
import { DEMO_GUIDE } from "./demoGuide";
import { BANNER_HOSTED_TEXT, BANNER_LOCAL_TEXT, catalog, INSTR, mockApi, RAW, runBody, STORY } from "./testFixtures";
import AgentInstructions from "./components/AgentInstructions";
import { AIRLINE } from "./brand/airlineBrand.js";
import { LAB_TITLE } from "./labTitle.js";

let api;
const boot = async (state) => {
  api = mockApi(state);
  vi.stubGlobal("fetch", api);
  const view = render(<App />);
  await screen.findByTestId("uc-UC1");
  await waitFor(() => expect(screen.getByTestId("mode").getAttribute("data-mode")).toBe(state?.mode || "mock"));
  return view;
};
const pick = async (id) => { const u = userEvent.setup(); await u.click(screen.getByTestId(`uc-${id}`)); return u; };
const search = async (u, text) => { await u.clear(screen.getByTestId("search")); if (text) await u.type(screen.getByTestId("search"), text); };
const runIt = async (u) => { await u.click(screen.getByTestId("run")); await screen.findByTestId(/^(result|refusal)$/); };

beforeEach(() => { window.location.hash = ""; window.sessionStorage.clear(); window.localStorage.clear(); forgetWorkspace(); document.documentElement.removeAttribute("data-theme"); });
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("header, banner and side nav", () => {
  test("the banner is never blank: before the server answers it already says the one neutral line", async () => {
    api = mockApi(); vi.stubGlobal("fetch", () => new Promise(() => {}));
    render(<App />);
    expect(screen.getByTestId("banner").textContent).toBe(BANNER_LOCAL_TEXT);
    expect(screen.getByTestId("banner").getAttribute("data-state")).toBe("info");
  });

  test("the banner is the same neutral line in every mode: it names no mode and says what is represented", async () => {
    await boot();
    expect(screen.getByTestId("banner").textContent).toBe(BANNER_LOCAL_TEXT);
    expect(screen.getByTestId("banner").getAttribute("data-state")).toBe("info");
    cleanup();
    await boot({ mode: "live", live: "allowed" });
    expect(screen.getByTestId("banner").textContent).toBe(BANNER_LOCAL_TEXT);
    expect(screen.getByTestId("banner").getAttribute("data-state")).toBe("info");
    expect(BANNER_LOCAL_TEXT).not.toMatch(/mock|simulat|real\b|live\b|mode|offline|engine/i);
  });

  test("the hosted build shows the server's hosted banner, with data-state hosted", async () => {
    api = mockApi({ info: { hosted: true, hostedBanner: BANNER_HOSTED_TEXT } });
    vi.stubGlobal("fetch", api);
    render(<App />);
    await screen.findByTestId("uc-UC1");
    await waitFor(() => expect(screen.getByTestId("banner").textContent).toBe(BANNER_HOSTED_TEXT));
    expect(screen.getByTestId("banner").getAttribute("data-state")).toBe("hosted");
    expect(BANNER_HOSTED_TEXT).not.toMatch(/mock|simulat|real\b|mode|offline|engine/i); // "No tenant or live system is reached" is the owner's sentence
  });

  test("a hosted page that has not heard from the server yet keeps the banner the server put in the HTML", async () => {
    const served = document.createElement("p");
    served.setAttribute("data-testid", "banner"); served.setAttribute("data-state", "hosted"); served.textContent = BANNER_HOSTED_TEXT;
    document.body.appendChild(served);
    try {
      vi.stubGlobal("fetch", () => new Promise(() => {}));
      render(<App />);
      expect(screen.getAllByTestId("banner").find((b) => b !== served).textContent).toBe(BANNER_HOSTED_TEXT);
    } finally { served.remove(); }
  });

  test("header: app name, workspace id, theme picker, Reset, Presenter; the Mock | Real control (owner 2026-11-29) and no mode chip text", async () => {
    await boot();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(LAB_TITLE);
    expect(screen.getByTestId("mode-select")).toBeTruthy();
    expect(screen.queryByTestId("real-hosted-note")).toBeNull();
    expect(screen.getByTestId("mode").textContent).toBe(""); // the hidden marker holds the mode as data, no words
    expect(screen.getByTestId("mode").hasAttribute("hidden")).toBe(true);
    expect(screen.getByTestId("mode-real")).toBeTruthy(); // rule 19: the conformance gate greps for it
    expect(document.querySelector("header").textContent).not.toMatch(/Mode:|Mock|Real\b/);
    expect(screen.getByTestId("workspace").textContent).toMatch(/^Workspace: w-[0-9a-f]{16}$/);
    expect(screen.getByTestId("theme-select").value).toBe("auto");
    expect(screen.getByTestId("reset")).toBeTruthy();
    expect(screen.getByTestId("presenter").textContent).toBe("Presenter (P)");
  });

  test("the side nav holds only the agent's own areas by default, and every API call carries the workspace id", async () => {
    await boot();
    const tabs = within(screen.getByTestId("nav")).getAllByRole("tab").map((t) => t.textContent);
    expect(tabs).toEqual(BASE_NAV.map((n) => n.label));
    expect(tabs).toEqual(["Agent", "Run history", "Diagram", "Talk track"]);
    const id = screen.getByTestId("workspace").textContent.replace("Workspace: ", "");
    expect(api.calls.length).toBeGreaterThan(2);
    for (const c of api.calls) expect(c.headers["x-workspace"]).toBe(id);
  });

  test("the nav is a tablist you can walk with the arrow keys", async () => {
    await boot();
    const u = userEvent.setup();
    screen.getByTestId("nav-agent").focus();
    await u.keyboard("{ArrowDown}");
    expect(screen.getByTestId("nav-runs").getAttribute("aria-selected")).toBe("true");
    await u.keyboard("{ArrowUp}");
    expect(screen.getByTestId("nav-agent").getAttribute("aria-selected")).toBe("true");
  });
});

describe("use case picker", () => {
  test("use cases are grouped by track, with needs, flag, guided/computed and opens badges", async () => {
    await boot();
    const tracks = screen.getAllByTestId(/^track-/).map((t) => t.getAttribute("data-testid"));
    expect(tracks).toEqual(["track-foundations", "track-learn", "track-controls", "track-attacks"]);
    const row = screen.getByTestId("uc-UC9");
    expect(within(row).getByText("flag: ff_authorize_group_policy")).toBeTruthy();
    expect(within(row).getByText("authz")).toBeTruthy();
    expect(within(row).getByText("computed")).toBeTruthy();
    expect(within(row).getByText("opens: Group policy")).toBeTruthy();
    expect(within(screen.getByTestId("uc-UC-LEARN2")).getByText("guided")).toBeTruthy();
  });

  test("search narrows the list and says how many match; no match gives an honest message", async () => {
    await boot();
    const u = userEvent.setup();
    expect(screen.getByTestId("search-count").textContent).toBe("6 use cases in 8 tracks");
    await search(u, "step-up");
    expect(screen.queryByTestId("uc-UC1")).toBeNull();
    expect(screen.getByTestId("uc-UC7")).toBeTruthy();
    expect(screen.getByTestId("search-count").textContent).toBe("1 of 6 match");
    await search(u, "ff_authorize");
    expect(screen.getByTestId("uc-UC9")).toBeTruthy();
    await search(u, "nothing-like-this");
    expect(screen.getByTestId("no-match")).toBeTruthy();
    await search(u, "");
    expect(screen.getByTestId("search-count").textContent).toBe("6 use cases in 8 tracks");
  });

  test("a search hit inside a collapsed track opens that track", async () => {
    await boot();
    const u = userEvent.setup();
    expect(screen.getByTestId("track-attacks").hasAttribute("open")).toBe(false);
    await search(u, "scope");
    expect(screen.getByTestId("track-attacks").hasAttribute("open")).toBe(true);
    expect(screen.getByTestId("uc-UC5")).toBeTruthy();
  });

  test("the vertical selector lists the full packs and the stubs, and refetches the catalog for the choice", async () => {
    await boot();
    const sel = screen.getByTestId("vertical");
    expect([...sel.querySelectorAll("optgroup")].map((g) => g.label)).toEqual(["Full packs", "Stubs (not built)"]);
    expect(within(sel).getByText("Government (stub, not built)")).toBeTruthy();
    fireEvent.change(sel, { target: { value: "healthcare" } });
    await waitFor(() => expect(api.calls.some((c) => c.path === "/api/usecases" && c.query.get("vertical") === "healthcare")).toBe(true));
  });
});

describe("run view", () => {
  test("Run posts the use case, vertical, persona and a W3C traceparent, then shows outcome, hops, and the tokens raw and decoded", async () => {
    await boot();
    const u = await pick("UC1");
    expect(screen.getByTestId("run-title").textContent).toBe("Delegated access (consent only)");
    await u.selectOptions(screen.getByTestId("persona"), "premium");
    await runIt(u);
    const post = api.calls.find((c) => c.method === "POST" && c.path === "/api/run/UC1");
    expect(post.body).toEqual({ vertical: "airlines", persona: "premium", stream: true });
    expect(post.headers.traceparent).toMatch(/^00-[0-9a-f]{32}-[0-9a-f]{16}-01$/);
    expect(screen.getByTestId("outcome").textContent).toBe("PERMIT");
    expect(screen.getByTestId("matches").textContent).toBe("matches the catalog label");
    expect(screen.queryByText(/^mode:/)).toBeNull();
    // One hop view for every run (owner 2026-11-14): the Sequence in the evidence column, no second list of collapsed hops under the result.
    expect(screen.queryByTestId("hop")).toBeNull(); expect(screen.queryByTestId("hops-toggle")).toBeNull();
    expect(screen.getAllByTestId(/^row-\d+$/).map((r) => r.getAttribute("data-testid"))).toEqual(["row-1", "row-2", "row-3", "row-4"]);
    expect(screen.getByTestId("run-traceparent").textContent).toMatch(/^00-a{32}-b{16}-01$/);
    await u.click(screen.getByTestId("evtab-tokens"));
    const token = screen.getByTestId("token");
    expect(within(token).queryByTestId("mock-tag")).toBeNull(); // no MOCK / REAL / LIVE chip on a token (owner 2026-11-16): the data (token.mock, the claims) identifies it
    expect(within(token).getByRole("heading").textContent).toBe("user token");
    expect(within(token).getByTestId("token-raw").textContent).toBe(RAW);
    expect(within(token).getByTestId("token-claims").textContent).toMatch(/sub\s*alex\.morgan/); // Formatted is a form: a label and a value box per claim
    await u.click(within(token).getByTestId("token-claims-raw"));
    expect(within(token).getByTestId("token-claims").textContent).toContain('"sub": "alex.morgan"'); // Raw is the exact JSON, coloured
  });

  test("a step shows its request, its response and its own traceparent in the step detail (the one hop view)", async () => {
    await boot();
    const u = await pick("UC1");
    await runIt(u);
    await u.click(screen.getByTestId("row-1"));
    const detail = screen.getByTestId("step-detail");
    expect(detail.textContent).toContain("https://idp.mock.example/as");
    expect(detail.textContent).toMatch(/traceparent\s*00-a{32}-0{15}1-01/);
  });

  test("a guided run says guided, not computed, and never shows matchesExpected as verified", async () => {
    await boot();
    const u = userEvent.setup();
    await search(u, "inspector");
    await u.click(screen.getByTestId("uc-UC-LEARN2"));
    await runIt(u);
    expect(screen.getByTestId("guided-note").textContent).toBe("guided, not computed");
    expect(screen.queryByTestId("matches")).toBeNull();
    const text = screen.getByTestId("result").textContent;
    expect(text).not.toMatch(/matches the catalog/i);
    expect(text).not.toMatch(/verified(?! that)/i);
    expect(screen.getByTestId("guided-explain").textContent).toMatch(/did not run or verify/);
    await u.click(screen.getByTestId("evtab-tokens"));
    expect(screen.getByTestId("no-tokens")).toBeTruthy();
  });

  test("a computed run that differs from the catalog label says so", async () => {
    await boot({ runAnswer: () => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ ok: true, run: { ...runBody().run, outcome: "DENY", matchesExpected: false } }) }) });
    const u = await pick("UC1");
    await runIt(u);
    expect(screen.getByTestId("matches").textContent).toBe("differs from the catalog label");
    expect(screen.getByTestId("outcome").getAttribute("data-state")).toBe("bad");
  });

  test("lab-invented inputs are labelled LAB-INVENTED, and so is the persona", async () => {
    await boot();
    const u = await pick("UC7");
    const inputs = screen.getByTestId("lab-inputs");
    expect(inputs.textContent).toContain("amount");
    expect(inputs.textContent).toContain("600");
    expect(within(inputs).getAllByTestId("invented-tag")).toHaveLength(2); // the heading's and the amount's
    expect(within(inputs).getAllByTestId("invented-tag")[0].textContent).toBe("LAB-INVENTED");
    expect(screen.getByTestId("run-panel").textContent).toMatch(/Persona\s*LAB-INVENTED/);
    await u.click(screen.getByTestId("uc-UC1"));
    expect(screen.getByTestId("lab-inputs").textContent).toMatch(/Nothing special/);
  });

  test("a flag-gated use case shows its flag as a tag in the list and no note about a live feature", async () => {
    await boot();
    await pick("UC9");
    expect(screen.getByTestId("uc-UC9").textContent).toMatch(/flag: ff_authorize_group_policy/);
    expect(screen.queryByTestId("flag-note")).toBeNull();
  });

  test("a stub vertical shows the honest not built state when the API answers 501", async () => {
    await boot();
    const u = await pick("UC1");
    await u.selectOptions(screen.getByTestId("vertical"), "government");
    expect(screen.getByTestId("stub-hint")).toBeTruthy();
    await runIt(u);
    const r = screen.getByTestId("refusal");
    expect(r.getAttribute("data-code")).toBe("vertical_stub");
    expect(r.textContent).toMatch(/Not built/);
    expect(r.textContent).toMatch(/HTTP 501/);
    expect(r.textContent).toMatch(/data stub/);
    expect(screen.queryByTestId("result")).toBeNull();
    // the story for a stub is 501 as well: the banner is the same neutral line
    expect(screen.getByTestId("banner").textContent).toBe(BANNER_LOCAL_TEXT);
  });

  test("a trigger that is a link in the product is shown as a plain label, never as a link", async () => {
    await boot();
    const u = userEvent.setup();
    await search(u, "inspector");
    await u.click(screen.getByTestId("uc-UC-LEARN2"));
    expect(screen.getByTestId("run-panel").textContent).toContain("AI-DEMO2 page (label only): /pingone-mcp");
    await runIt(u);
    expect(document.querySelectorAll(".agno a[href], .content a[href]")).toHaveLength(0); // the page itself renders no links (the header's Shelf/Help links are not page content)
  });

  test("results are kept per use case, vertical and persona", async () => {
    await boot();
    const u = await pick("UC1");
    await runIt(u);
    await u.selectOptions(screen.getByTestId("persona"), "premium");
    expect(screen.queryByTestId("result")).toBeNull();
    await u.selectOptions(screen.getByTestId("persona"), "standard");
    expect(screen.getByTestId("result")).toBeTruthy();
  });

  test("a network failure is shown as a refusal, not a crash", async () => {
    await boot({ runAnswer: () => Promise.reject(new Error("down")) });
    const u = await pick("UC1");
    await runIt(u);
    expect(screen.getByTestId("refusal").textContent).toMatch(/did not answer/);
  });
});

describe("extra pages (opens)", () => {
  test("a use case that opens a page adds it to the nav; one that opens nothing does not", async () => {
    await boot();
    const u = userEvent.setup();
    await search(u, "scope");
    await u.click(screen.getByTestId("uc-UC5"));
    await runIt(u);
    expect(within(screen.getByTestId("nav")).getAllByRole("tab")).toHaveLength(4);
    expect(screen.queryByTestId("nav-more")).toBeNull();
    await search(u, "");
    await u.click(screen.getByTestId("uc-UC1"));
    await runIt(u);
    // the tabs stay the agent's four areas; the extra page joins the one More menu beside them (the shell bar stays one row)
    expect(within(screen.getByTestId("nav")).getAllByRole("tab").map((t) => t.textContent)).toEqual(["Agent", "Run history", "Diagram", "Talk track"]);
    const more = screen.getByTestId("nav-more");
    expect([...more.options].map((o) => o.textContent)).toEqual(["More (1)", "Consent and step-up"]);
    expect(screen.getByTestId("nav-page-consent").value).toBe("page-consent");
  });

  test("the extra page shows the hops that belong to it, the product page as a label, and goes away on Reset", async () => {
    await boot();
    const u = await pick("UC1");
    await runIt(u);
    await u.selectOptions(screen.getByTestId("nav-more"), "page-consent");
    const page = screen.getByTestId("extra-consent");
    expect(screen.getByRole("tabpanel").getAttribute("aria-labelledby")).toBe("tab-more");
    expect(screen.getByTestId("nav-more").value).toBe("page-consent");
    expect(page.textContent).toMatch(/Opened by “Delegated access/); expect(page.textContent).not.toMatch(/\bUC\d/);
    expect(page.textContent).toMatch(/chat chip: "show my balance"/);
    expect(within(page).getAllByTestId(/^row-\d+$/)).toHaveLength(2); // the same Sequence as the Agent page, drawn from this page's two hops
    expect(window.location.hash).toBe("#page-consent");
    await u.click(screen.getByTestId("reset"));
    await waitFor(() => expect(screen.queryByTestId("nav-page-consent")).toBeNull());
    expect(screen.queryByTestId("extra-consent")).toBeNull();
    expect(screen.getByTestId("nav-agent").getAttribute("aria-selected")).toBe("true");
    expect(api.calls.some((c) => c.method === "POST" && c.path === "/api/reset")).toBe(true);
  });

  test("a hash for an extra page that is not open falls back to the agent page", async () => {
    window.location.hash = "#page-approval";
    await boot();
    expect(screen.getByTestId("nav-agent").getAttribute("aria-selected")).toBe("true");
    expect(screen.queryByTestId("extra-approval")).toBeNull();
  });

  test("a learning page shows the sibling standalone as a name only", async () => {
    await boot();
    const u = userEvent.setup();
    await search(u, "inspector");
    await u.click(screen.getByTestId("uc-UC-LEARN2"));
    await runIt(u);
    await u.selectOptions(screen.getByTestId("nav-more"), "page-learning-link");
    expect(screen.getByTestId("extra-linkout").textContent).toMatch(/pingone-mcp-inspector/);
    expect(document.querySelectorAll(".agno a[href], .content a[href]")).toHaveLength(0); // the page itself renders no links (the header's Shelf/Help links are not page content)
  });
});

describe("the opening mode is the server's: no Mock | Real control anywhere", () => {
  const bootHosted = async () => {
    api = mockApi({ info: { hosted: true, hostedBanner: BANNER_HOSTED_TEXT } });
    vi.stubGlobal("fetch", api);
    render(<App />);
    await screen.findByTestId("uc-UC1");
    await waitFor(() => expect(screen.getByTestId("mode").getAttribute("data-mode")).toBe("mock"));
  };
  const modePosts = () => api.calls.filter((c) => c.path === "/api/mode" && c.method === "POST");

  test("hosted: no mode select, no note about Real, no Quick Config mode, and the page never calls POST /api/mode", async () => {
    await bootHosted();
    const u = userEvent.setup();
    expect(screen.queryByTestId("mode-select")).toBeNull();
    expect(screen.queryByTestId("real-hosted-note")).toBeNull();
    await u.click(screen.getByTestId("qc-open"));
    await screen.findByTestId("quick-config");
    expect(screen.queryByTestId("qc-mode-mock")).toBeNull();
    expect(screen.queryByTestId("qc-mode-real")).toBeNull();
    expect(screen.queryByTestId("qc-real-hosted-note")).toBeNull();
    expect(modePosts()).toHaveLength(0);
    expect(screen.queryByTestId("mode-msg")).toBeNull();
    expect(screen.getByTestId("mode").getAttribute("data-mode")).toBe("mock");
  });

  test("local, Real not configured: the toggle shows, picking Real posts and shows the server's refusal in the status line", async () => {
    await boot();
    expect(screen.getByTestId("mode-select")).toBeTruthy();
    expect(screen.getByTestId("mode-mock").getAttribute("aria-pressed")).toBe("true");
    expect(screen.queryByTestId("qc-mode-real")).toBeNull();
    expect(modePosts()).toHaveLength(0);
    const u = userEvent.setup();
    await u.click(screen.getByTestId("mode-real-btn"));
    expect(modePosts().length).toBe(1);
    await screen.findByTestId("mode-msg");
  });

  test("local, Real configured: the server opens the workspace in Real and the page follows; the toggle shows Real pressed", async () => {
    await boot({ mode: "live", live: "allowed" });
    expect(screen.getByTestId("mode").getAttribute("data-mode")).toBe("live");
    expect(screen.getByTestId("mode").textContent).toBe("");
    expect(screen.getByTestId("mode-select")).toBeTruthy();
    expect(screen.getByTestId("mode-real-btn").getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByTestId("banner").textContent).toBe(BANNER_LOCAL_TEXT);
    expect(screen.getByTestId("banner").getAttribute("data-state")).toBe("info");
    expect(modePosts()).toHaveLength(0);
  });

  test("a run that reaches the identity provider only is shown like any other run: no tag, no mode chip, the not-run steps and what the persona is", async () => {
    await boot({ mode: "live", live: "allowed" });
    const u = userEvent.setup();
    await u.click(screen.getByTestId("uc-UC1"));
    expect(screen.getByTestId("live-persona-note").textContent).toBe("This run reaches the identity provider only; the persona is not used.");
    expect(screen.queryByTestId("persona")).toBeNull(); expect(screen.queryByTestId("lab-inputs")).toBeNull();
    await runIt(u);
    expect(screen.getByTestId("outcome").textContent).toBe("LIVE_OK");
    expect(screen.queryByTestId("live-note-tag")).toBeNull(); expect(screen.queryByTestId("real-note-tag")).toBeNull();
    expect(screen.queryByTestId("matches")).toBeNull(); expect(screen.queryByTestId("guided-note")).toBeNull();
    expect(screen.getByTestId("result").textContent).not.toMatch(/mode:|persona:/);
    expect(screen.getAllByTestId(/^row-\d+$/)).toHaveLength(2);
    expect(screen.queryByTestId("hop-sources")).toBeNull();
    const not = screen.getByTestId("not-run");
    expect(not.textContent).toMatch(/^Not run \(3 steps/); expect(not.textContent).not.toMatch(/live mode/i); expect(within(not).getAllByRole("listitem").map((x) => x.textContent)).toEqual(["user-token", "token-exchange", "tool-dispatched"]);
    await u.click(screen.getByTestId("evtab-tokens"));
    expect(within(screen.getByTestId("token")).queryByTestId("live-tag")).toBeNull(); expect(within(screen.getByTestId("token")).queryByTestId("mock-tag")).toBeNull();
    expect(screen.getByTestId("tokens").textContent).toMatch(/Raw token/); expect(screen.getByTestId("token-raw").textContent).toBe("eyJhbG...ab12");
    expect(screen.getByTestId("run-announce").textContent).toBe("t finished: LIVE_OK.");
    await u.click(screen.getByTestId("nav-runs"));
    expect(screen.getByTestId("history-row").textContent).toMatch(/n\/a.*LIVE_OK.*not compared with the catalog label/);
  });

  test("a run in the server's Real mode opens no extra page", async () => {
    await boot({ mode: "live", live: "allowed" });
    const u = userEvent.setup();
    const tabs = within(screen.getByTestId("nav")).getAllByRole("tab").length;
    await u.click(screen.getByTestId("uc-UC7")); // opens the Human approval page when a run of it succeeds on the engine
    await runIt(u);
    expect(screen.getByTestId("outcome").textContent).toBe("LIVE_OK");
    expect(within(screen.getByTestId("nav")).getAllByRole("tab")).toHaveLength(tabs);
    expect(screen.queryByTestId("nav-page-approval")).toBeNull();
  });

  test("a run the lab cannot make says why in the server's words (not set up: 503), with no word about a mode", async () => {
    await boot({ mode: "live", live: "allowed", liveConfigured: false });
    const u = userEvent.setup();
    await u.click(screen.getByTestId("uc-UC1"));
    await runIt(u);
    const r = screen.getByTestId("refusal");
    expect(r.getAttribute("data-code")).toBe("live_not_configured"); expect(r.getAttribute("data-state")).toBe("warn");
    expect(r.textContent).toMatch(/Not set up.*HTTP 503.*PINGONE_ENVIRONMENT_ID/);
    expect(r.textContent).not.toMatch(/Switch to Mock|Real is/);
  });

  test("when the server does not answer for the mode, the page says so in words, not in a mode chip", async () => {
    vi.stubGlobal("fetch", () => Promise.reject(new TypeError("Failed to fetch")));
    render(<App />);
    await waitFor(() => expect(screen.getByTestId("mode-msg").textContent).toBe("Server did not answer."));
    expect(screen.getByTestId("mode").getAttribute("data-mode")).toBe("");
  });
});

describe("theme, presenter, reset", () => {
  test("the theme picker only sets data-theme on the root, and remembers the choice", async () => {
    await boot();
    const u = userEvent.setup();
    await u.selectOptions(screen.getByTestId("theme-select"), "dark");
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
    expect(window.localStorage.getItem("cal.theme")).toBe("dark");
    await u.selectOptions(screen.getByTestId("theme-select"), "light");
    expect(document.documentElement.getAttribute("data-theme")).toBe("light");
    await u.selectOptions(screen.getByTestId("theme-select"), "auto");
    expect(document.documentElement.hasAttribute("data-theme")).toBe(false);
    expect(screen.getByTestId("theme-select").value).toBe("auto");
  });

  test("a saved theme is applied on load", async () => {
    window.localStorage.setItem("cal.theme", "dark");
    await boot();
    expect(document.documentElement.getAttribute("data-theme")).toBe("dark");
  });

  test("Presenter (P) hides the nav, keeps the banner, shows the talk-track line, and Esc leaves it; P is ignored while typing", async () => {
    await boot();
    const u = userEvent.setup();
    await u.keyboard("p");
    expect(screen.queryByTestId("nav")).toBeNull();
    expect(screen.getByTestId("banner").textContent).toBe(BANNER_LOCAL_TEXT);
    expect(screen.getByTestId("banner")).toBeVisible();
    expect(screen.getByTestId("presenter").getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByTestId("presenter-say").textContent).toContain(`${AIRLINE.shortName} today: the split between HIVE and Ping`);
    await u.keyboard("{Escape}");
    expect(screen.getByTestId("nav")).toBeTruthy();
    await u.click(screen.getByTestId("search"));
    await u.keyboard("p");
    expect(screen.getByTestId("nav")).toBeTruthy();
    expect(screen.getByTestId("search").value).toBe("p");
  });

  test("the banner is on every page", async () => {
    await boot();
    const u = userEvent.setup();
    for (const id of ["runs", "diagram", "talk", "agent"]) {
      await u.click(screen.getByTestId(`nav-${id}`));
      expect(screen.getByTestId("banner").textContent).toBe(BANNER_LOCAL_TEXT);
    }
  });

  test("Reset clears results and the run history, and asks the server to reset this workspace", async () => {
    await boot();
    const u = await pick("UC1");
    await runIt(u);
    await u.click(screen.getByTestId("nav-runs"));
    expect((await screen.findAllByTestId("history-row")).length).toBe(1);
    await u.click(screen.getByTestId("reset"));
    await screen.findByTestId("history-empty");
    await u.click(screen.getByTestId("nav-agent"));
    expect(screen.queryByTestId("result")).toBeNull();
  });

  test("a Reset during a run drops the late answer", async () => {
    let release;
    await boot({ runAnswer: (id) => new Promise((r) => { release = () => r({ ok: true, status: 200, json: () => Promise.resolve(runBody(id)) }); }) });
    const u = await pick("UC1");
    await u.click(screen.getByTestId("run"));
    await u.click(screen.getByTestId("reset"));
    await waitFor(() => expect(api.calls.some((c) => c.path === "/api/reset")).toBe(true));
    release();
    await new Promise((r) => { setTimeout(r, 50); });
    expect(screen.queryByTestId("result")).toBeNull();
    expect(screen.queryByTestId("nav-page-consent")).toBeNull();
  });
});

describe("run history and talk track", () => {
  test("history lists the server's run summaries and says guided runs were not computed", async () => {
    await boot();
    const u = userEvent.setup();
    await u.click(screen.getByTestId("uc-UC1"));
    await runIt(u);
    await search(u, "inspector");
    await u.click(screen.getByTestId("uc-UC-LEARN2"));
    await runIt(u);
    await u.click(screen.getByTestId("nav-runs"));
    const rows = await screen.findAllByTestId("history-row");
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toMatch(/matches the catalog label/);
    expect(rows[1].textContent).toMatch(/guided, not computed/);
  });

  test("the talk track page lists every entry from the story", async () => {
    await boot();
    const u = userEvent.setup();
    await u.click(screen.getByTestId("nav-talk"));
    expect(within(screen.getByTestId("talk-track")).getAllByRole("listitem")).toHaveLength(STORY.talkTrack.length);
  });
});


describe("fix pass 2026-11-01", () => {
  test("UC21 selects the premium persona it needs, so the first Run sends premium; UC9 selects standard; the visitor can still change it", async () => {
    await boot();
    const u = await pick("UC21");
    expect(screen.getByTestId("persona").value).toBe("premium");
    expect(screen.getByTestId("lab-inputs").textContent).toMatch(/persona.*premium/);
    await runIt(u);
    expect(api.calls.find((c) => c.method === "POST" && c.path === "/api/run/UC21").body).toEqual({ vertical: "airlines", persona: "premium", stream: true });
    await u.click(screen.getByTestId("uc-UC9"));
    expect(screen.getByTestId("persona").value).toBe("standard");
    await runIt(u);
    expect(api.calls.find((c) => c.method === "POST" && c.path === "/api/run/UC9").body).toEqual({ vertical: "airlines", persona: "standard", stream: true });
    await u.click(screen.getByTestId("uc-UC21"));
    await u.selectOptions(screen.getByTestId("persona"), "standard");
    expect(screen.getByTestId("persona").value).toBe("standard");
  });

  test("a use case with no persona in its lab inputs leaves the visitor's persona alone", async () => {
    await boot();
    const u = await pick("UC1");
    await u.selectOptions(screen.getByTestId("persona"), "premium");
    await u.click(screen.getByTestId("uc-UC7"));
    expect(screen.getByTestId("persona").value).toBe("premium");
  });

  test("the page has a main landmark with the tabpanel inside it, and a skip button that is the first Tab stop and moves focus to main", async () => {
    await boot();
    const main = screen.getByRole("main");
    const panel = within(main).getByRole("tabpanel");
    expect(panel.getAttribute("aria-labelledby")).toBe("tab-agent");
    expect(main.getAttribute("role")).toBeNull();
    const u = userEvent.setup();
    await u.tab();
    expect(document.activeElement).toBe(screen.getByTestId("skip"));
    await u.keyboard("{Enter}");
    expect(document.activeElement).toBe(main);
  });

  test("aria-controls is only on the selected tab, and always points at an element that exists", async () => {
    await boot();
    const u = await pick("UC1");
    await runIt(u);
    for (const id of ["agent", "page-consent", "diagram"]) {
      if (id.startsWith("page-")) await u.selectOptions(screen.getByTestId("nav-more"), id);
      else await u.click(screen.getByTestId(`nav-${id}`));
      const more = screen.getByTestId("nav-more").getAttribute("aria-controls");
      if (id.startsWith("page-")) expect(document.getElementById(more)).not.toBeNull(); else expect(more).toBeNull();
      for (const tab of within(screen.getByTestId("nav")).getAllByRole("tab")) {
        const c = tab.getAttribute("aria-controls");
        if (tab.getAttribute("aria-selected") === "true") expect(document.getElementById(c)).not.toBeNull();
        else expect(c).toBeNull();
      }
    }
  });

  test("Cmd/Ctrl/Alt+P is not the presenter hotkey; a bare P still is", async () => {
    await boot();
    const u = userEvent.setup();
    await u.keyboard("{Control>}p{/Control}");
    await u.keyboard("{Meta>}p{/Meta}");
    await u.keyboard("{Alt>}p{/Alt}");
    expect(screen.getByTestId("presenter").getAttribute("aria-pressed")).toBe("false");
    await u.keyboard("p");
    expect(screen.getByTestId("presenter").getAttribute("aria-pressed")).toBe("true");
  });

  test("while a run is in flight the evidence column and the status pill show it is working, and both clear when it finishes", async () => {
    let release;
    await boot({ runAnswer: (id) => new Promise((r) => { release = () => r({ ok: true, status: 200, json: () => Promise.resolve(runBody(id)) }); }) });
    const u = await pick("UC1");
    await u.click(screen.getByTestId("run"));
    const ev = await screen.findByTestId("evidence-running");
    expect(ev.querySelector(".spin")).not.toBeNull();
    expect(ev.textContent).toMatch(/Running the use case/);
    const pill = screen.getByTestId("agent-status");
    expect(pill.textContent).toBe("Running"); // the shared column's pill is a word; the working signal is the dancing Ping (turn) and the evidence header's spinner
    expect(screen.getByTestId("evidence-column").querySelector(".evcol__spinner")).not.toBeNull();
    release();
    await screen.findByTestId("result");
    await waitFor(() => expect(screen.queryByTestId("evidence-running")).toBeNull());
    await waitFor(() => expect(screen.getByTestId("evidence-column").querySelector(".evcol__spinner")).toBeNull());
  });

  test("the header has no REAL / MOCK pill beside the title and no Mode switch", async () => {
    await boot({});
    expect(screen.queryByTestId("mode-badge")).toBeNull();
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe(LAB_TITLE);
  });

  test("keyboard focus stays on the Run button while the run is in flight and after it, and a second press does nothing", async () => {
    let release;
    await boot({ runAnswer: (id) => new Promise((r) => { release = () => r({ ok: true, status: 200, json: () => Promise.resolve(runBody(id)) }); }) });
    const u = await pick("UC1");
    const btn = screen.getByTestId("run");
    btn.focus();
    await u.keyboard("{Enter}");
    await waitFor(() => expect(btn.textContent).toBe("Running..."));
    expect(document.activeElement).toBe(btn);
    expect(btn.getAttribute("aria-disabled")).toBe("true");
    await u.keyboard("{Enter}");
    expect(api.calls.filter((c) => c.path === "/api/run/UC1")).toHaveLength(1);
    release();
    await screen.findByTestId("result");
    expect(document.activeElement).toBe(btn);
    expect(btn.getAttribute("aria-disabled")).toBeNull();
  });

  test("only the outcome is in the live region; the hop and token dump is not", async () => {
    await boot();
    const u = await pick("UC1");
    await runIt(u);
    const live = screen.getByTestId("run-announce");
    expect(live.textContent).toBe("t finished: PERMIT, matches the catalog label.");
    expect(live.getAttribute("aria-live")).toBe("polite");
    expect(screen.getByTestId("result").closest("[aria-live]")).toBeNull();
  });

  test("when the API is unreachable the page says so: no mode claimed, no loading text, the same neutral banner", async () => {
    vi.stubGlobal("fetch", () => Promise.reject(new TypeError("Failed to fetch")));
    render(<App />);
    await screen.findByRole("alert");
    expect(screen.getByRole("alert").textContent).toMatch(/Could not load the lab \(Failed to fetch\)/);
    await waitFor(() => expect(screen.getByTestId("mode-msg").textContent).toBe("Server did not answer."));
    expect(screen.getByTestId("mode").getAttribute("data-mode")).toBe("");
    expect(screen.getByTestId("search-count").textContent).toBe("Use cases unavailable");
    expect(screen.getByTestId("catalog-failed")).toBeTruthy();
    expect(screen.queryByText(/Loading the use cases/)).toBeNull();
    expect(screen.getByTestId("banner").textContent).toBe(BANNER_LOCAL_TEXT);
  });

  test("a dead server on Run says no answer, never 'HTTP 0' or 'Refused'", async () => {
    await boot({ runAnswer: () => Promise.reject(new Error("down")) });
    const u = await pick("UC1");
    await runIt(u);
    const r = screen.getByTestId("refusal");
    expect(r.getAttribute("data-code")).toBe("network");
    expect(r.textContent).toMatch(/No answer from the server/);
    expect(r.textContent).toMatch(/no HTTP answer/);
    expect(r.textContent).not.toMatch(/HTTP 0|Refused/);
  });

  test("Reset asks the server for the mode again: a workspace a script switched goes back to the opening mode (W15)", async () => {
    await boot({ mode: "live", live: "allowed" });
    const u = userEvent.setup();
    api.state.mode = "mock"; // a script made POST /api/mode source mock; the page only learns it when it asks
    await u.click(screen.getByTestId("reset"));
    await waitFor(() => expect(screen.getByTestId("mode").getAttribute("data-mode")).toBe("live"));
    expect(api.calls.filter((c) => c.path === "/api/mode" && c.method === "GET").length).toBeGreaterThan(1);
    expect(screen.getByTestId("banner").getAttribute("data-state")).toBe("info");
  });

  test("a late catalog for a vertical the visitor has left is dropped (W6)", async () => {
    const inner = mockApi();
    let land;
    const fetchHeld = (url, opts) => {
      const q = new URLSearchParams(String(url).split("?")[1] || "");
      if (String(url).startsWith("/api/usecases") && q.get("vertical") === "healthcare") {
        // held until the test lets it land; it carries only the first track, so a stale overwrite would be visible
        return new Promise((r) => { land = () => r({ ok: true, status: 200, json: () => Promise.resolve({ ...catalog("healthcare"), tracks: catalog("healthcare").tracks.slice(0, 1) }) }); });
      }
      return inner(url, opts);
    };
    vi.stubGlobal("fetch", fetchHeld);
    render(<App />);
    await screen.findByTestId("uc-UC1");
    fireEvent.change(screen.getByTestId("vertical"), { target: { value: "healthcare" } });
    await waitFor(() => expect(typeof land).toBe("function"));
    fireEvent.change(screen.getByTestId("vertical"), { target: { value: "banking" } });
    land();
    await new Promise((r) => { setTimeout(r, 50); });
    await screen.findByTestId("uc-UC1");
    expect(await screen.findByTestId("uc-UC21")).toBeTruthy();
  });
});

describe("decision card and the session walkthrough (agenda)", () => {
  const answer = (over) => () => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ ok: true, run: { ...runBody().run, ...over } }) });

  test("a run shows the decision card first in the evidence column: ALLOWED for a permit, with the five audit facts", async () => {
    await boot();
    const u = await pick("UC1");
    await runIt(u);
    const card = await screen.findByTestId("decision-card");
    expect(card.getAttribute("data-verdict")).toBe("allowed");
    expect(screen.getByTestId("decision-word").textContent).toBe("ALLOWED");
    expect(screen.getByTestId("decision-fields").querySelectorAll("dt")).toHaveLength(5);
    expect(card.compareDocumentPosition(screen.getByTestId("evidence-why")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  test("a denied run says DENIED and that nothing was dispatched; a guided run says it decided nothing", async () => {
    await boot({ runAnswer: answer({ outcome: "DENY", matchesExpected: false }) });
    const u = await pick("UC1");
    await runIt(u);
    expect((await screen.findByTestId("decision-word")).textContent).toBe("DENIED");
    expect(screen.getByTestId("decision-reason").textContent).toMatch(/Nothing was dispatched to the tool/);
    cleanup(); vi.unstubAllGlobals();
    await boot({ runAnswer: answer({ kind: "guided", computed: false, matchesExpected: null, outcome: "PERMIT" }) });
    const u2 = await pick("UC1");
    await runIt(u2);
    expect((await screen.findByTestId("decision-word")).textContent).toBe("GUIDED");
  });

  test("an escalated run says ESCALATED", async () => {
    await boot({ runAnswer: answer({ outcome: "STEP_UP", matchesExpected: true }) });
    const u = await pick("UC1");
    await runIt(u);
    expect((await screen.findByTestId("decision-word")).textContent).toBe("ESCALATED");
  });

  test("Presenter mode shows the seven-step walkthrough bar; a pill picks the step; its Run button starts that use case; leaving presenter mode hides it", async () => {
    await boot();
    expect(screen.queryByTestId("agenda-steps")).toBeNull();
    const u = userEvent.setup();
    await u.keyboard("p");
    const bar = screen.getByTestId("agenda-steps");
    expect(bar.querySelectorAll(".agenda__pill")).toHaveLength(7);
    expect(screen.getByTestId("agenda-pill-start").getAttribute("aria-current")).toBe("step");
    await u.click(screen.getByTestId("agenda-pill-escalate"));
    expect(screen.getByTestId("agenda-pill-escalate").getAttribute("aria-current")).toBe("step");
    expect(screen.getByTestId("agenda-now").textContent).toMatch(/denied, constrained or sent for approval/);
    expect(["UC7", "UC8", "UC6", "UC13"].every((id) => screen.getByTestId(`agenda-run-${id}`))).toBe(true);
    await u.click(screen.getByTestId("agenda-run-UC7"));
    await waitFor(() => expect(api.calls.some((c) => c.path === "/api/run/UC7" && c.method === "POST")).toBe(true));
    await u.click(screen.getByTestId("agenda-pill-audit"));
    expect(screen.getByTestId("agenda-next").disabled).toBe(true);
    await u.keyboard("{Escape}");
    expect(screen.queryByTestId("agenda-steps")).toBeNull();
  });

  test("step 6 has seven buttons; the two Compare buttons open the Compare page at their pair (and Back returns to the chat)", async () => {
    await boot();
    const u = userEvent.setup();
    await u.keyboard("p");
    await u.click(screen.getByTestId("agenda-pill-escalate"));
    expect(screen.getByTestId("agenda-now").querySelectorAll("button.primary")).toHaveLength(7);
    await u.click(screen.getByTestId("agenda-compare-careful-poisoned"));
    await screen.findByTestId("page-compare");
    expect(screen.getByTestId("compare-careful-poisoned").getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByTestId("agenda-pill-escalate").getAttribute("aria-current")).toBe("step"); // the step bar stays, still on step 6
    await u.click(screen.getByTestId("agenda-compare-ask-refuse"));
    await waitFor(() => expect(screen.getByTestId("compare-ask-refuse").getAttribute("aria-pressed")).toBe("true"));
    await u.click(screen.getByTestId("back-to-chat"));
    expect(screen.queryByTestId("page-compare")).toBeNull();
    await u.click(screen.getByTestId("open-compare")); // the plain Compare button starts at the first pair again, not the last one a step button chose
    await screen.findByTestId("page-compare");
    expect(screen.getByTestId("compare-allowed-denied").getAttribute("aria-pressed")).toBe("true");
  });

  test("Presenter mode lists the seven timed topics, marks the current one, and says which are in the deck", async () => {
    await boot();
    const u = userEvent.setup();
    await u.keyboard("p");
    const topics = screen.getByTestId("agenda-topics");
    expect(topics.querySelectorAll(".agenda__topic")).toHaveLength(7);
    expect(topics.textContent).toMatch(/0:00.*Welcome and objectives.*0:55.*Next steps/);
    expect(topics.querySelectorAll("[data-current='true']")).toHaveLength(1);
    expect(screen.getByTestId("agenda-topic-0-25").getAttribute("data-current")).toBe("true");
    expect(screen.getByTestId("agenda-topic-0-25").textContent).not.toMatch(/in the deck/);
    expect(screen.getByTestId("agenda-topic-0-05").textContent).toMatch(/in the deck/);
    await u.click(screen.getByTestId("agenda-pill-escalate"));
    expect(screen.getByTestId("agenda-topic-0-40").getAttribute("data-current")).toBe("true");
    expect(screen.getByTestId("agenda-topic-0-25").getAttribute("data-current")).toBeNull();
    // the step pills keep the only aria-current="step"
    expect(topics.querySelector("[aria-current]")).toBeNull();
  });

  test("Presenter notes follow the walkthrough step: each step shows its own talk-track entries, and Next changes the note", async () => {
    await boot();
    const u = userEvent.setup();
    await u.keyboard("p");
    const seen = [];
    for (const g of DEMO_GUIDE) {
      const want = STORY.talkTrack.filter((t) => t.step === g.id);
      expect(want.length).toBeGreaterThan(0);
      const say = screen.getByTestId("presenter-say").textContent;
      for (const t of want) expect(say).toContain(t.title);
      for (const t of STORY.talkTrack.filter((x) => x.step && x.step !== g.id)) expect(say).not.toContain(t.title);
      expect(screen.getByTestId("agenda-steps").textContent).not.toMatch(/UC\d/);
      expect(say).not.toMatch(/UC\d/);
      seen.push(say);
      if (g.id === "escalate") expect(screen.getByTestId("agenda-run-UC7").textContent).toBe("Higher risk: needs a second factor");
      if (g.id !== "audit") await u.click(screen.getByTestId("agenda-next"));
    }
    expect(new Set(seen).size).toBe(7);
  });

  test("Presenter mode puts a caption over the Sequence: what to say for the selected step, Next walks the run; outside presenter mode there is none", async () => {
    await boot();
    const u0 = await pick("UC1");
    await runIt(u0);
    await screen.findByTestId("decision-card");
    expect(screen.queryByTestId("hop-caption")).toBeNull();
    const u = userEvent.setup();
    await u.keyboard("p");
    expect(screen.getByTestId("caption-start")).toBeTruthy();
    await u.click(screen.getByTestId("caption-start"));
    expect(screen.getByTestId("caption-say").textContent.length).toBeGreaterThan(20);
    const first = screen.getByTestId("caption-say").textContent;
    await u.click(screen.getByTestId("caption-next"));
    expect(screen.getByTestId("caption-say").textContent).not.toBe(first);
    await u.keyboard("{Escape}");
    expect(screen.queryByTestId("hop-caption")).toBeNull();
  });

  test("the demo guide follows the agenda: seven steps, one Run button per use case, no mention of the old brief", async () => {
    await boot();
    const u = userEvent.setup();
    await u.click(screen.getByTestId("help-link"));
    const guide = await screen.findByTestId("demo-guide");
    expect(guide.querySelectorAll(".guide__step")).toHaveLength(7);
    expect(screen.getByTestId("guide-intro").textContent).toMatch(/session agenda/);
    expect(guide.textContent).not.toMatch(/Doug|Eight steps/);
    expect(screen.getByTestId("guide-run-escalate-UC13")).toBeTruthy();
    // with no cast or prompts loaded yet the words are neutral: no banking vocabulary, no dollar amount, no leftover token
    expect(guide.querySelector("[data-testid='guide-step-start']").textContent).not.toMatch(/balance|transfer|checking|alex\.morgan|\$\d|\{\{/i);
    expect(guide.querySelector("[data-testid='guide-step-escalate']").textContent).not.toMatch(/balance|transfer|checking|\$\d|\{\{/i);
  });
});

describe("risk strip and compare page", () => {
  const answer = (over) => () => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ ok: true, run: { ...runBody().run, ...over } }) });
  const byId = (map) => (id, body) => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ ok: true, run: { ...runBody(id).run, useCase: { id, track: "foundations", title: `t ${id}`, maturity: "works", flag: null }, ...(map[id + (body.persona ? `:${body.persona}` : "")] || map[id] || {}) } }) });
  const current = () => [...document.querySelectorAll('[data-testid^="risk-"][aria-current="step"]')].map((n) => n.getAttribute("data-testid"));

  test("the decision card carries a risk strip with the run's control marked: 1 for a permit, 2 for a step-up, 4 for a refusal", async () => {
    await boot();
    const u = await pick("UC1");
    await runIt(u);
    expect(await screen.findByTestId("risk-strip")).toBeTruthy();
    expect(screen.getByTestId("risk-strip").querySelectorAll("li")).toHaveLength(4);
    expect(current()).toEqual(["risk-1"]);
    expect(screen.getByTestId("risk-1").textContent).toMatch(/this run · PERMIT/);
    cleanup(); vi.unstubAllGlobals();
    await boot({ runAnswer: answer({ outcome: "STEP_UP" }) });
    await runIt(await pick("UC1"));
    await screen.findByTestId("risk-strip");
    expect(current()).toEqual(["risk-2"]);
    cleanup(); vi.unstubAllGlobals();
    await boot({ runAnswer: answer({ outcome: "DENY" }) });
    await runIt(await pick("UC1"));
    await screen.findByTestId("risk-strip");
    expect(current()).toEqual(["risk-4"]);
  });

  // The airline pack (the brand file's airline, the default): CONSTRAINED is the lab's own fare rule, shown with its own word, a five-rung strip and a chip in the chat.
  const FARE = { limit: 400, hold: 1500, from: "business", to: "economy" };
  const REASON = "the trip is international (the flag alone narrows it; $380 is not over the $400 limit), so business is narrowed to economy (lab-invented limits)";
  const airlineHops = (decision, extra = {}) => [
    { n: 1, kind: "llm-plan", verdict: "ok", response: { body: { tool_calls: [{ name: "book_airline_flight", arguments: { flight: "PGA322", cabin: "business" } }] } } },
    { n: 2, kind: "authorize-decision", verdict: "ok", request: { body: { subject: "elena.novak", action: "book_airline_flight", context: { act: { sub: "travel-assistant" } } } }, response: { body: { decision, reason: REASON, ...extra } } },
    { n: 3, kind: "tool-dispatched", verdict: "ok", response: { body: { result: { tool: "book_airline_flight", isError: false } } } },
    { n: 4, kind: "agent-reply", verdict: "ok", response: { body: { reply: "Booked, but in economy instead of business: this trip is international, so the booking rule allows economy only. PGA322 from ORD to Toronto on Friday, confirmation LKR7Q2." } } },
  ];
  const constrainedAnswer = () => answer({
    outcome: "CONSTRAINED", fareRule: FARE, hops: airlineHops("CONSTRAINED", { constraint: { field: "cabin", asked: "business", granted: "economy", because: ["international"], limit: 400 } }),
    constrained: { field: "cabin", asked: "business", granted: "economy", because: ["international"], limit: 400, by: "the lab's fare rule, not a PingOne Authorize outcome" },
    booking: { flight: "PGA322", from: "ORD", to: "YYZ", fare: 380, international: true, asked: "business", booked: "economy" },
  });

  test("an airline CONSTRAINED run: the card word, a five-rung strip with rung two lit, the seat row, the chat chip, and no phone", async () => {
    await boot({ runAnswer: constrainedAnswer() });
    await runIt(await pick("UC1"));
    expect((await screen.findByTestId("decision-word")).textContent).toBe("CONSTRAINED");
    expect(screen.getByTestId("decision-card").getAttribute("data-tone")).toBe("info");
    expect(screen.getByTestId("decision-reason").textContent).toBe(`Allowed with a limit: ${REASON}. The booking went through; the agent asked for business and was granted economy.`);
    expect(screen.getByTestId("decision-policy").textContent).toBe(`the lab's fare rule, not a PingOne Authorize outcome: ${REASON}`);
    expect(screen.getByTestId("decision-seat").textContent).toBe("business asked, economy booked");
    const strip = screen.getByTestId("risk-strip");
    expect(strip.querySelectorAll("li")).toHaveLength(5);
    expect(strip.getAttribute("aria-label")).toBe("Where this run landed among the five controls");
    expect(strip.style.getPropertyValue("--risk-n")).toBe("5");
    expect(current()).toEqual(["risk-2"]);
    expect(screen.getByTestId("risk-2").textContent).toMatch(/this run · CONSTRAINED/);
    expect([...strip.querySelectorAll(".risk__word")].map((w) => w.textContent.replace("this run · ", "")).join("|")).toBe("PERMIT|CONSTRAINED|STEP_UP|HITL_REQUIRED|DENY");
    expect(screen.getByTestId("turn-narrowed").textContent).toBe("Narrowed: business to economy");
    expect(screen.queryByTestId("mp-deny")).toBeNull(); // a narrowing is not a hold: the phone stays closed
    expect(document.body.textContent).not.toMatch(/\bUC\d/);
  });

  test("an airline hold draws five rungs with rung 4 lit and no chip; a four-pack run keeps four rungs", async () => {
    await boot({ runAnswer: answer({ outcome: "HITL_REQUIRED", fareRule: FARE, hops: airlineHops("HITL_REQUIRED").slice(0, 2), booking: { flight: "PGA704", from: "ORD", to: "CDG", fare: 2400, international: true, asked: "business", booked: null } }) });
    await runIt(await pick("UC1"));
    await screen.findByTestId("risk-strip");
    expect(screen.getByTestId("risk-strip").querySelectorAll("li")).toHaveLength(5);
    expect(current()).toEqual(["risk-4"]);
    expect(screen.getByTestId("decision-seat").textContent).toBe("business asked, not booked yet (held)");
    expect(screen.queryByTestId("turn-narrowed")).toBeNull();
    cleanup(); vi.unstubAllGlobals();
    await boot({ runAnswer: answer({ outcome: "PERMIT" }) });
    await runIt(await pick("UC1"));
    await screen.findByTestId("risk-strip");
    expect(screen.getByTestId("risk-strip").querySelectorAll("li")).toHaveLength(4);
    expect(screen.getByTestId("risk-strip").getAttribute("aria-label")).toBe("Where this run landed among the four controls");
    expect(screen.queryByTestId("decision-seat")).toBeNull();
  });

  test("a guided run has no risk strip", async () => {
    await boot({ runAnswer: answer({ kind: "guided", computed: false, matchesExpected: null, outcome: "PERMIT" }) });
    await runIt(await pick("UC1"));
    await screen.findByTestId("decision-card");
    expect(screen.queryByTestId("risk-strip")).toBeNull();
  });

  test("Compare opens #compare, runs the first pair fresh on the lab (mode: mock on every call, still sent as the request body), and shows both decisions with the rows that differ marked", async () => {
    await boot({ runAnswer: byId({ UC31: { outcome: "DENY" } }) });
    const u = userEvent.setup();
    await u.click(screen.getByTestId("open-compare"));
    await screen.findByTestId("page-compare");
    expect(window.location.hash).toBe("#compare");
    await waitFor(() => expect(screen.getAllByTestId("decision-card")).toHaveLength(2));
    const posts = api.calls.filter((c) => c.method === "POST" && c.path.startsWith("/api/run/"));
    expect(posts.map((c) => c.path).sort()).toEqual(["/api/run/UC1", "/api/run/UC31"]);
    expect(posts.every((c) => c.body.mode === "mock")).toBe(true);
    expect([...screen.getAllByTestId("decision-word")].map((n) => n.textContent)).toEqual(["ALLOWED", "DENIED"]);
    expect(screen.getByTestId("compare-row-verdict").getAttribute("data-diff")).toBe("true");
    expect(screen.getByTestId("compare-row-principal").getAttribute("data-diff")).toBe("false");
    expect(screen.getByTestId("compare-row-verdict").textContent).toMatch(/differs/);
    expect(document.querySelectorAll('[data-testid="sequence-view"]')).toHaveLength(2);
  });

  test("a preset re-runs both sides: UC21 premium and standard send their persona, and the previous pair is replaced", async () => {
    await boot({ runAnswer: byId({ "UC21:standard": { outcome: "DENY_403" } }) });
    const u = userEvent.setup();
    await u.click(screen.getByTestId("open-compare"));
    await waitFor(() => expect(screen.getAllByTestId("decision-card")).toHaveLength(2));
    await u.click(screen.getByTestId("compare-person-tier"));
    await waitFor(() => expect(api.calls.filter((c) => c.path === "/api/run/UC21")).toHaveLength(2));
    const bodies = api.calls.filter((c) => c.path === "/api/run/UC21").map((c) => c.body);
    expect(bodies.map((b) => b.persona).sort()).toEqual(["premium", "standard"]);
    expect(bodies.every((b) => b.mode === "mock")).toBe(true);
    await waitFor(() => expect([...screen.getAllByTestId("decision-word")].map((n) => n.textContent)).toEqual(["ALLOWED", "DENIED"]));
    expect(screen.getByTestId("compare-person-tier").getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByTestId("compare-why").textContent).toMatch(/premium and a standard customer/);
  });

  test("a side the server refuses shows the server's words and the other side still shows", async () => {
    await boot({ runAnswer: (id) => (id === "UC31"
      ? Promise.resolve({ ok: false, status: 403, json: () => Promise.resolve({ error: "refused", detail: "this run was refused by the server" }) })
      : Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(runBody(id)) })) });
    await userEvent.setup().click(screen.getByTestId("open-compare"));
    expect((await screen.findByTestId("compare-error")).textContent).toBe("this run was refused by the server");
    await waitFor(() => expect(screen.getAllByTestId("decision-card")).toHaveLength(1));
    expect(screen.queryByTestId("compare-table")).toBeNull();
  });

  test("a direct #compare link opens the page, and Back to chat returns to the agent", async () => {
    window.location.hash = "#compare";
    api = mockApi(); vi.stubGlobal("fetch", api);
    render(<App />);
    await screen.findByTestId("page-compare");
    await userEvent.setup().click(screen.getByTestId("back-to-chat"));
    await screen.findByTestId("uc-UC1");
    expect(screen.queryByTestId("page-compare")).toBeNull();
  });
});

describe("agent instructions and privilege settings", () => {
  const answer = (over) => () => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ ok: true, run: { ...runBody().run, ...over } }) });
  const posts = () => api.calls.filter((c) => c.method === "POST" && c.path.startsWith("/api/run/"));

  test("the instructions panel shows the default, flags override phrases as you type, and the presets set and clear them", async () => {
    await boot();
    const panel = await screen.findByTestId("instructions");
    const u = userEvent.setup();
    await u.click(panel.querySelector("summary"));
    expect(screen.getByTestId("instructions-text").value).toBe(INSTR.default);
    expect(screen.getByTestId("instructions-state").textContent).toBe("default");
    expect(screen.getByTestId("instructions-preset-default").getAttribute("aria-pressed")).toBe("true");
    await u.click(screen.getByTestId("instructions-preset-poisoned"));
    expect(screen.getByTestId("instructions-text").value).toBe(INSTR.presets[1].text);
    expect(screen.getByTestId("instructions-state").textContent).toBe("steers the agent");
    expect(screen.getByTestId("instructions-found").textContent).toMatch(/ignore all, largest amount/);
    await u.click(screen.getByTestId("instructions-preset-default"));
    expect(screen.getByTestId("instructions-state").textContent).toBe("default");
    expect(screen.queryByTestId("instructions-found")).toBeNull();
    await u.clear(screen.getByTestId("instructions-text"));
    await u.type(screen.getByTestId("instructions-text"), "Be brief.");
    expect(screen.getByTestId("instructions-state").textContent).toBe("edited");
    expect(screen.getByTestId("instructions-note").textContent).toMatch(/LAB-INVENTED/);
  });

  test("a run sends the instructions only when they were edited; the default sends none", async () => {
    await boot();
    const u = await pick("UC1");
    await runIt(u);
    expect(posts().at(-1).body.instructions).toBeUndefined();
    await u.click((await screen.findByTestId("instructions")).querySelector("summary"));
    await u.click(screen.getByTestId("instructions-preset-poisoned"));
    await u.click(screen.getByTestId("run"));
    await waitFor(() => expect(posts()).toHaveLength(2));
    expect(posts().at(-1).body.instructions).toBe(INSTR.presets[1].text);
  });

  test("the panel has one note, the same whatever the mode: the override phrases are lab-invented and policy decides from the call", () => {
    render(<AgentInstructions config={INSTR} text={null} onText={() => {}} />);
    expect(screen.getByTestId("instructions-note").textContent).toBe("The agent obeys override phrases (LAB-INVENTED) on the lab's own steps and in Compare, not on a run made as the signed-in person. Policy decides from the call, never from the instructions.");
  });

  test("a steered run says so on the decision card, and the card still reports the policy's decision", async () => {
    const steered = { asked: { tool: "get_account_balance", amount: null }, proposed: { tool: "create_transfer", amount: 2500 }, reasons: ["ignore all"] };
    await boot({ runAnswer: answer({ outcome: "DENY", matchesExpected: null, steered }) });
    await runIt(await pick("UC1"));
    expect((await screen.findByTestId("decision-steer")).textContent).toMatch(/proposed create_transfer for 2500 though the customer asked for get_account_balance/);
    expect(screen.getByTestId("decision-word").textContent).toBe("DENIED");
  });

  test("the privilege panel sits under the decision card, collapsed to a summary, with the rows and what it does not read", async () => {
    await boot();
    await runIt(await pick("UC1"));
    const panel = await screen.findByTestId("privilege-panel");
    expect(screen.getByTestId("decision-card").compareDocumentPosition(panel) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(panel.hasAttribute("open")).toBe(false);
    expect(screen.getByTestId("privilege-summary").textContent).toMatch(/for alex\.morgan/);
    expect(screen.getByTestId("privilege-agent").textContent).toBe("not in this run");
    expect(screen.getByTestId("privilege-gap").textContent).toMatch(/federated identity is enabled/);
    cleanup(); vi.unstubAllGlobals();
    await boot({ runAnswer: answer({ kind: "guided", computed: false, matchesExpected: null, outcome: "PERMIT" }) });
    await runIt(await pick("UC1"));
    await screen.findByTestId("decision-card");
    expect(screen.queryByTestId("privilege-panel")).toBeNull();
  });

  test("Compare has a careful-vs-poisoned preset: it loads the preset text and runs the same use case twice, once with the poisoned instructions", async () => {
    await boot({ runAnswer: (id, body) => Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ ok: true, run: { ...runBody(id).run, ...(body.instructions ? { outcome: "DENY", matchesExpected: null, steered: { asked: { tool: "get_account_balance", amount: null }, proposed: { tool: "create_transfer", amount: 2500 }, reasons: ["ignore all"] } } : {}) } }) }) });
    const u = userEvent.setup();
    await u.click(screen.getByTestId("open-compare"));
    await waitFor(() => expect(screen.getAllByTestId("decision-card")).toHaveLength(2));
    await u.click(screen.getByTestId("compare-careful-poisoned"));
    // the first pair ran UC1 once (with UC31); the preset runs UC1 twice more: the default instructions, then the poisoned ones
    await waitFor(() => expect(posts().filter((c) => c.path === "/api/run/UC1")).toHaveLength(3));
    const pair = posts().filter((c) => c.path === "/api/run/UC1").slice(-2).map((c) => c.body);
    expect(pair.map((b) => b.instructions)).toEqual([undefined, INSTR.presets[1].text]);
    expect(pair.every((b) => b.mode === "mock")).toBe(true);
    expect(api.calls.some((c) => c.path === "/api/instructions")).toBe(true);
    await waitFor(() => expect(screen.getAllByTestId("decision-card")).toHaveLength(2));
    expect(await screen.findByTestId("decision-steer")).toBeTruthy();
    expect([...screen.getAllByTestId("decision-word")].map((n) => n.textContent)).toEqual(["ALLOWED", "DENIED"]);
  });
});

describe("the shared agent-run columns (docs/specs/2026-11-28-agent-run-appfire.md)", () => {
  test("a fresh run reveals hop by hop through the shared hook; a re-shown run appears at once; Reset clears", async () => {
    await boot({});
    const u = await pick("UC1");
    await u.click(screen.getByTestId("run"));
    await screen.findByTestId("result");
    // The finished run is drawn through the shared evidence column's paced reveal: every hop shown (test mode reveals at once), the count from the shared header.
    expect(screen.getByTestId("evidence-count").textContent).toMatch(/4 hops/); // the lab's own count words through the shared header slot
    // Every old panel still mounted: decision card, uc panel, RunObs.
    expect(screen.getByTestId("decision-card")).toBeTruthy();
    expect(screen.getByTestId("uc-panel")).toBeTruthy();
    // Reset clears the run and the columns go back to the starter state.
    await u.click(screen.getByTestId("reset"));
    await waitFor(() => expect(screen.getByTestId("evidence-count").textContent).toMatch(/nothing run yet/));
  });

  test("the four views share one selection: a hop picked in the sequence is the same one in the reel", async () => {
    await boot({});
    const u = await pick("UC1");
    await u.click(screen.getByTestId("run"));
    await screen.findByTestId("result");
    await waitFor(() => expect(Boolean(document.querySelector('[data-testid="sequence-view"] .sq-row'))).toBe(true));
    fireEvent.click(document.querySelector('[data-testid="sequence-view"] .sq-row'));
    await waitFor(() => expect(screen.getByTestId("step-detail")).toBeTruthy());
    // Sequence as the view is the sequence alone (owner 2026-11-29: never sequence + reel at once); the strip
    // rides under the non-diagram views. The reel view itself is reachable from the chips.
    expect(document.querySelector(".reel-vertical")).toBeNull();
    fireEvent.click(screen.getByTestId("evtab-reel"));
    expect(document.querySelector('[data-testid="movie-reel"], .reel-main')).toBeTruthy();
  });
});
