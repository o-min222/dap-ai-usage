import { readFileSync } from "node:fs";
import vm from "node:vm";
import assert from "node:assert/strict";

const root = new URL("../", import.meta.url);
const plugin = await import(new URL("dap_ai_usage/plugin.mjs", root));
const pluginSource = readFileSync(new URL("dap_ai_usage/plugin.mjs", root), "utf8");
const html = readFileSync(new URL("palette/index.html", root), "utf8");
for (const requiredFile of ["README.md", "LICENSE", "NOTICE.md", "docs/HOST_INTEGRATION.md", "output/playwright/ai-usage-dashboard.png", "output/playwright/ai-usage-account-menu.png"]) {
  assert.ok(readFileSync(new URL(requiredFile, root)).length > 100, `${requiredFile} must be included in the release`);
}
for (const icon of ["assets/codex.png", "assets/claude.png"]) {
  assert.ok(readFileSync(new URL(icon, root)).length > 1_000, `${icon} must contain a bundled app icon`);
}
const appIcon = readFileSync(new URL("assets/icon.png", root));
const pngSignature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
assert.ok(appIcon.subarray(0, 8).equals(pngSignature), "app icon must be a PNG");
assert.equal(appIcon.readUInt32BE(16), 512, "app icon width must be 512px");
assert.equal(appIcon.readUInt32BE(20), 512, "app icon height must be 512px");
assert.equal(appIcon[25], 6, "app icon must be RGBA");
assert.ok(appIcon.length <= 512 * 1024, "app icon must be at most 512 KiB");
assert.match(html, /\.\.\/assets\/codex\.png/);
assert.match(html, /\.\.\/assets\/claude\.png/);
const scripts = [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/gi)];
assert.ok(scripts.length, "palette must contain a script");
scripts.forEach((match, index) => new vm.Script(match[1], { filename: `palette/index.html#${index + 1}` }));

const normalized = plugin.normalizeProvider({
  provider: "codex",
  email: "user@example.com",
  active: true,
  usage: [{ label: "5시간", used: 25, limit: 100, resetAt: "2026-07-18T12:00:00Z" }],
});
assert.equal(normalized.name, "Codex");
assert.equal(normalized.usage[0].usedPercent, 25);
assert.equal(normalized.active, true);
assert.equal(plugin.normalizeProvider({ provider: "claude", status: "expired" }).status, "auth-expired");
assert.equal(plugin.normalizeProvider({ provider: "claude", status: "CONNECTED" }).connected, true);
assert.equal(plugin.normalizeProvider({ activeAccountId: "two", accounts: [{ id: "one", active: true }, { id: "two" }] }).accounts[1].active, true);
assert.equal(plugin.normalizeProvider({ dapActiveAccountId: "account-two", accounts: [{ id: "profile-two", accountId: "account-two" }] }).accounts[0].dapActive, true);
assert.equal(plugin.normalizeProvider({ dapActiveAccountId: "account-two", accounts: [{ id: "profile-two", accountId: "account-two" }] }).accounts[0].active, false);
assert.equal(plugin.normalizeProvider({ accounts: [{ id: "only", serviceActive: true }] }).accounts[0].active, true);
assert.equal(plugin.normalizeProvider({ usage: [{ label: "월간", usedPercent: 2 }, { label: "주간", usedPercent: 3 }, { label: "5시간", usedPercent: 4 }] }).usage.length, 2);
assert.deepEqual(plugin.normalizeProvider({ usage: [{ label: "주간", usedPercent: 3 }, { label: "5시간", usedPercent: 4 }] }).usage.map((item)=>item.kind), ["five-hour", "weekly"]);
assert.deepEqual(plugin.normalizeProvider({ usage: [{ kind: "weekly", label: "Limit B" }, { kind: "five-hour", label: "Limit A" }] }).usage.map((item)=>item.kind), ["five-hour", "weekly"]);
assert.deepEqual(plugin.normalizeProvider({ usage: [
  { label: "rolling limit", kind: "5-hour", usedPercent: 4 },
  { label: "7-day limit", usedPercent: 3 },
] }).usage.map((item)=>item.kind), ["five-hour", "weekly"]);
const usageLineFallback = plugin.normalizeProvider({ provider: "claude", usage: [], usageLines: [
  "Current session: 9 percent used · resets Jul 19, 6:10pm (Etc/GMT-9)",
  "Current week (all models): 22% used · resets Jul 21, 7pm (Etc/GMT-9)",
] });
assert.deepEqual(usageLineFallback.usage.map((item) => item.usedPercent), [9, 22]);
assert.match(usageLineFallback.usage[0].detail, /Jul 19/);
const structuredUsageWins = plugin.normalizeProvider({ usage: [{ kind: "five-hour", label: "5시간", usedPercent: 7 }], usageLines: [
  "Current session: 99% used · resets later",
  "Current week (all models): 33% used · resets later",
] });
assert.deepEqual(structuredUsageWins.usage.map((item) => item.usedPercent), [7, 33]);
const accountUsage = plugin.normalizeProvider({ accounts: [{ id: "work", email: "work@example.com", usage: [{ label: "주간", usedPercent: 61 }] }] });
assert.equal(accountUsage.accounts[0].email, "work@example.com");
assert.equal(accountUsage.accounts[0].usage[0].usedPercent, 61);
const topLevel = plugin.normalizeOverview({
  activeAccount: { providerId: "codex", accountId: "work" },
  providers: [{ provider: "codex", accounts: [
    { id: "personal", active: true },
    { id: "work" },
  ] }],
});
assert.equal(topLevel.providers[0].accounts[0].active, false);
assert.equal(topLevel.providers[0].accounts[1].active, true);
const slotPriority = plugin.normalizeOverview({
  activeAccount: { providerId: "codex", accountId: "work" },
  providers: [{ provider: "codex", usage: [
    { label: "5시간", usedPercent: 42 }, { label: "주간", usedPercent: 68 },
  ], accounts: [
    { id: "personal" },
    { id: "work", usage: [{ label: "주간", usedPercent: 61 }] },
  ] }],
});
assert.deepEqual(slotPriority.providers[0].accounts[1].usage.map((item) => item.usedPercent), [42, 61]);
assert.equal(slotPriority.providers[0].accounts[0].usage.length, 0, "inactive account must not inherit provider usage");
const topLevelWins = plugin.normalizeOverview({
  dapAccount: { providerId: "claude", accountId: "selected" },
  providers: [
    { provider: "codex", accounts: [{ id: "legacy", dapActive: true }] },
    { provider: "claude", accounts: [{ id: "selected" }] },
  ],
});
assert.equal(topLevelWins.providers[0].accounts[0].dapActive, false, "top-level DAP account must clear stale DAP state on other providers");
assert.equal(topLevelWins.providers[1].accounts[0].dapActive, true);
assert.equal(topLevelWins.providers.flatMap((provider) => provider.accounts).filter((item) => item.dapActive).length, 1, "DAP must expose one headless account when dapAccount is authoritative");
assert.equal(topLevelWins.providers[1].accounts[0].active, false, "DAP account must not imply service active");
assert.equal(topLevelWins.warning, null);
const duplicateDapIds = plugin.normalizeOverview({
  dapAccount: { providerId: "codex", accountId: "same" },
  providers: [{ provider: "codex", accounts: [{ id: "same" }, { id: "same" }] }],
});
assert.equal(duplicateDapIds.providers[0].accounts.filter((item) => item.dapActive).length, 1, "authoritative dapAccount must mark exactly one account");
assert.match(plugin.normalizeOverview({
  dapAccount: { providerId: "codex", accountId: "missing" },
  providers: [{ provider: "codex", accounts: [{ id: "other", dapActive: true }] }],
}).warning, /DAP 사용 계정/);
const chipStates = plugin.normalizeOverview({
  activeAccount: { providerId: "codex", accountId: "same" },
  dapAccount: { providerId: "codex", accountId: "same" },
  providers: [{ provider: "codex", accounts: [
    { id: "same", accountType: "business" },
    { id: "personal", isPersonal: true },
  ] }],
});
assert.equal(chipStates.providers[0].accounts[0].active, true);
assert.equal(chipStates.providers[0].accounts[0].dapActive, true);
assert.equal(chipStates.providers[0].accounts[0].accountType, "business");
assert.equal(chipStates.providers[0].accounts[1].accountType, "personal");
assert.equal(plugin.normalizeProvider({ accounts: [{ id: "explicit", accountType: "personal", isBusiness: true }] }).accounts[0].accountType, "personal", "explicit account type must take priority over legacy flags");
assert.equal(plugin.normalizeProvider({ accounts: [{ id: "unknown", email: "user@company.com" }] }).accounts[0].accountType, null, "email domain must not infer account type");
assert.match(plugin.normalizeOverview({
  activeAccount: { providerId: "codex", accountId: "missing" },
  providers: [{ provider: "codex", accounts: [{ id: "other" }] }],
}).warning, /찾지 못했/);
const conflicting = plugin.normalizeOverview({ providers: [
  { provider: "codex", accounts: [{ id: "one", active: true }, { id: "two", active: true }] },
  { provider: "claude", accounts: [{ id: "three", active: true }] },
] });
assert.equal(conflicting.warning, null, "each service may have its own active account");
assert.equal(conflicting.providers[0].accounts.filter((item) => item.active).length, 1, "each service must expose at most one active account");
assert.equal(conflicting.providers[1].accounts.filter((item) => item.active).length, 1, "multiple services may each have an active account");
const traySummary = plugin.buildTraySubmenu(plugin.normalizeOverview({
  dapAccount: { providerId: "claude", accountId: "claude-dap" },
  providers: [
    { provider: "claude", accounts: [
      { id: "claude-dap", dapActive: true, usage: [{ kind: "five-hour", usedPercent: 99 }] },
      { id: "claude-active", active: true, usage: [{ kind: "five-hour", usedPercent: 9 }, { kind: "weekly", usedPercent: 22 }] },
    ] },
    { provider: "codex", activeAccountId: "codex-active", accounts: [
      { id: "codex-active", usage: [{ kind: "five-hour", usedPercent: 25 }, { kind: "weekly", usedPercent: 61 }] },
    ] },
  ],
}));
assert.deepEqual(traySummary.filter((item) => item.actionId).map((item) => item.itemId), [
  "codex-five-hour", "codex-weekly", "claude-five-hour", "claude-weekly", "details",
]);
assert.match(traySummary.find((item) => item.itemId === "codex-five-hour").label, /Codex · 5시간 25%/);
assert.match(traySummary.find((item) => item.itemId === "claude-five-hour").label, /Claude · 5시간 9%/);
assert.ok(!traySummary.find((item) => item.itemId === "claude-five-hour").label.includes("(DAP)"), "service-active account must win over DAP fallback");
const dapFallback = plugin.buildTraySubmenu(plugin.normalizeOverview({ providers: [
  { provider: "claude", dapActiveAccountId: "dap", accounts: [{ id: "dap", usage: [{ kind: "weekly", usedPercent: 33 }] }] },
] }));
assert.match(dapFallback.find((item) => item.itemId === "claude-weekly").label, /Claude \(DAP\) · 주간 33%/);
assert.equal(dapFallback.find((item) => item.itemId === "claude-five-hour").enabled, false);
assert.equal(plugin.buildTraySubmenu({ error: "조회 실패" })[0].enabled, false);
for (const expected of ["＋ 다른 계정 연결", "account-trigger", "account-menu", 'role="menu"', 'role="menuitemradio"', 'role="menuitem"', "data-account-id", 'data-action="add"', "add-account", "open-account-settings", "DAP 계정 설정…", "five-hour", "weekly", 'class="metric"', 'role="group"']) assert.ok(html.includes(expected));
for (const chip of ["chip current", "chip dap", "선택된 계정 상태", "회사 계정", "개인 계정"]) assert.ok(html.includes(chip));
assert.ok(!html.includes("<select"), "native account selects must not be used");
assert.match(html, /\.metric\{[^}]*display:grid[^}]*grid-template-columns:/, "each usage limit must stay on one compact row");
assert.ok(!/\.usage\{[^}]*border(?:-top)?:/.test(html), "usage group must not add a horizontal divider");
assert.ok(!/\.metric\+\.metric\{[^}]*border(?:-top)?:/.test(html), "usage rows must not add horizontal dividers");
assert.ok(!/\.metric\{[^}]*(background|border-radius)/.test(html), "usage rows must not use nested metric boxes");
assert.match(html, /card-head[^`]*account-picker/s, "provider and custom account picker must share the card header");
assert.ok(!html.includes('type:"switch-account"'), "query account select must not mutate the active account");
assert.match(html, /account-menu[^`]*account-add/s, "account add must stay inside the account menu");
assert.ok(html.includes('aria-label="${attr(`${provider.name} 계정, ${selectedName}`)}"'), "account trigger must identify its provider and selected account");
for (const key of ["ArrowDown", "ArrowUp", "Home", "End"]) assert.ok(html.includes(`"${key}"`), `account menu must support ${key}`);
assert.ok(html.includes('tabindex="-1" data-account-id'), "account choices must use roving programmatic focus");
assert.ok(html.includes('if(event.key==="Tab"){closeMenus();return}'), "Tab must close an open account menu");
assert.ok(!html.includes('class="active-account"'), "header must not duplicate active account information");
assert.ok(html.includes("message.requestId!==provider._requestId"), "stale usage responses must not replace current metrics");
assert.ok(html.includes("provider._requestId=++usageRequestSequence"), "request ids must remain monotonic across overview refreshes");
assert.ok(html.includes("pendingAdds.set(provider.id"), "adding an account must remember the previous account ids");
assert.ok(html.includes("provider._selectedId=added.accountId||added.id"), "a newly discovered account must become the viewed account");
assert.ok(pluginSource.includes("requestId: message?.requestId"), "host bridge must echo the usage request id");
for (const forbidden of ["setActiveAccount", "setDapAccount", "setActiveProfile", "switchAccount", "selectAccount"]) {
  assert.ok(!pluginSource.includes(forbidden), `${forbidden} must not be called by this read-only dashboard`);
}

const registrations = {};
let messageHandler;
const posted = [];
let overviewCalls = 0;
let addArg = null;
let usageArgs = null;
let settingsOpened = false;
const trayUpdates = [];
let clearedTimer = false;
const originalSetInterval = globalThis.setInterval;
const originalClearInterval = globalThis.clearInterval;
globalThis.setInterval = (_callback, delay) => ({ delay, unref() {} });
globalThis.clearInterval = (timer) => { clearedTimer = timer?.delay === 5 * 60 * 1000; };
const fakePalette = {
  onMessage(handler) { messageHandler = handler; return () => {}; },
  postMessage(message) { posted.push(message); },
  show() {}, close() {}, isDestroyed() { return false; },
};
const dispose = plugin.activate({
  actions: { registerAction(item) { registrations[item.id] = item.callback; } },
  trayMenu: { addItem(item) { registrations.tray = item; return { update(patch) { trayUpdates.push(patch); } }; } },
  radialMenu: { addItem(item) { registrations.radial = item; } },
  host: {
    windows: { openPalette() { return fakePalette; } },
    aiAccounts: {
      getUsageOverview() {
        overviewCalls += 1;
        return { providers: [{ provider: "claude", activeAccountId: "current", accounts: [
          { id: "current", usage: [{ kind: "five-hour", usedPercent: 7 }, { kind: "weekly", usedPercent: 12 }] },
        ] }] };
      },
      addAccount(providerId) { addArg = providerId; return true; },
      getAccountUsage(providerId, accountId) { usageArgs = [providerId, accountId]; return { usage: [{ label: "주간", usedPercent: 12 }] }; },
    },
    settings: { openAccounts() { settingsOpened = true; } },
  },
});
assert.ok(registrations["open-ai-usage"]);
assert.equal(registrations.tray.actionId, "open-ai-usage");
assert.equal(registrations.tray.showInContextMenu, true);
assert.match(registrations.tray.submenu[0].label, /불러오는 중/);
assert.equal(registrations.radial.actionId, "open-ai-usage");
assert.equal(registrations.radial.icon, "assets/icon.png");
await new Promise((resolve) => setTimeout(resolve, 0));
assert.ok(trayUpdates.some((patch) => patch.submenu.some((item) => item.itemId === "claude-five-hour" && item.actionId === "open-ai-usage")));
registrations["open-ai-usage"]();
await messageHandler({ type: "ready" });
await new Promise((resolve) => setTimeout(resolve, 0));
assert.ok(posted.some((message) => message.type === "overview"));
const capabilityOverview = posted.findLast((message) => message.type === "overview");
assert.equal(capabilityOverview.providers[0].canAdd, true);
assert.equal(capabilityOverview.providers[0].canQueryUsage, true);
assert.equal(capabilityOverview.providers[0].canOpenSettings, true);
messageHandler({ type: "query-account-usage", requestId: 17, providerId: "claude", accountId: "work" });
await new Promise((resolve) => setTimeout(resolve, 0));
assert.deepEqual(usageArgs, ["claude", "work"]);
assert.ok(posted.some((message) => message.type === "account-usage" && message.requestId === 17), "usage response must echo its request id");
messageHandler({ type: "add-account", providerId: "claude" });
await new Promise((resolve) => setTimeout(resolve, 0));
assert.equal(addArg, "claude");
assert.ok(overviewCalls >= 2, "account add must refresh the overview");
messageHandler({ type: "open-account-settings" });
await new Promise((resolve) => setTimeout(resolve, 0));
assert.equal(settingsOpened, true);
dispose();
assert.equal(clearedTimer, true, "deactivate must clear the five-minute tray refresh timer");
globalThis.setInterval = originalSetInterval;
globalThis.clearInterval = originalClearInterval;

// A deactivated session may still have an in-flight CLI overview. Resolving it after immediate
// reactivation must never overwrite the new registration's fresher submenu.
let resolveOldOverview;
const oldOverview = new Promise((resolve) => { resolveOldOverview = resolve; });
const oldUpdates = [];
const oldDispose = plugin.activate({
  actions: { registerAction() {} },
  trayMenu: { addItem() { return { update(patch) { oldUpdates.push(patch); } }; } },
  radialMenu: { addItem() {} },
  host: { aiAccounts: { getOverview() { return oldOverview; } } },
});
oldDispose();

const newUpdates = [];
const newDispose = plugin.activate({
  actions: { registerAction() {} },
  trayMenu: { addItem() { return { update(patch) { newUpdates.push(patch); } }; } },
  radialMenu: { addItem() {} },
  host: { aiAccounts: { getOverview() { return { providers: [{ provider: "codex", activeAccountId: "new", accounts: [
    { id: "new", usage: [{ kind: "five-hour", usedPercent: 20 }] },
  ] }] }; } } },
});
await new Promise((resolve) => setTimeout(resolve, 0));
assert.ok(newUpdates.some((patch) => patch.submenu.some((item) => /5시간 20%/.test(item.label || ""))), "new activation must publish 20% usage");
resolveOldOverview({ providers: [{ provider: "codex", activeAccountId: "old", accounts: [
  { id: "old", usage: [{ kind: "five-hour", usedPercent: 90 }] },
] }] });
await new Promise((resolve) => setTimeout(resolve, 0));
assert.ok(!newUpdates.some((patch) => patch.submenu.some((item) => /5시간 90%/.test(item.label || ""))), "old activation must not overwrite the new tray registration");
assert.equal(oldUpdates.length, 0, "deactivated registration must not receive the late result either");
newDispose();

// DAP 1.3.5 and older return no mutable tray handle. Activation must keep the legacy direct-click
// contribution usable even though min_app_version normally prevents this install combination.
let legacyTray;
const legacyDispose = plugin.activate({
  actions: { registerAction() {} },
  trayMenu: { addItem(item) { legacyTray = item; } },
  radialMenu: { addItem() {} },
  host: { aiAccounts: { getOverview() { return { providers: [] }; } } },
});
assert.equal(legacyTray.actionId, "open-ai-usage");
legacyDispose();

function toolHost(aiAccounts) {
  const registered = [];
  const ctx = {
    actions: { registerAction() {} },
    trayMenu: { addItem() { return { update() {} }; } },
    radialMenu: { addItem() {} },
    tools: {
      register(tool) {
        registered.push(tool);
        return { dispose() { tool.disposed = true; } };
      },
    },
    host: { aiAccounts },
  };
  return { ctx, registered };
}

const limitOverview = {
  updatedAt: "2026-07-18T00:00:00Z",
  providers: [
    { provider: "gemini", accounts: [{ id: "gem", subscription: "Ultra", usage: [{ kind: "five-hour", usedPercent: 1 }] }] },
    { provider: "codex", subscription: "Ignored", usage: [
      { kind: "five-hour", usedPercent: 99, resetAt: "2026-07-18T01:00:00Z" },
      { kind: "weekly", usedPercent: 99, resetAt: "2026-07-20T01:00:00Z" },
    ], accounts: [
      // DAP's host names an account "<provider>:<email>" (ai-accounts.ts), so the id carries the email.
      { id: "codex:secret-user@example.com", email: "secret-user@example.com", accessToken: "sk-live-secret-token-abcdefghij", subscription: "Plus", active: true, usage: [
        { kind: "five-hour", usedPercent: 25, resetAt: "2026-07-18T12:00:00Z" },
        { label: "주간", usedPercent: 61, resetAt: "2026-07-21T10:00:00Z", detail: "usage line must stay out of the tool" },
      ], usageLines: ["Current session: 25 percent used · resets later"] },
      { id: "codex-old", subscription: "Pro", status: "expired", usage: [{ kind: "five-hour", usedPercent: 80 }] },
      { id: "codex-extra", subscription: "Business", usage: [{ kind: "weekly", usedPercent: 10, resetAt: "2026-07-22T10:00:00Z" }] },
    ] },
    { provider: "claude", accounts: [
      { id: "claude-main", plan: "Pro", active: true, usage: [
        { kind: "five-hour", usedPercent: 9 },
        { kind: "weekly", usedPercent: 22, resetAt: "2026-07-21T10:00:00Z" },
      ] },
    ] },
  ],
};
const limitsHost = toolHost({ getOverview: () => limitOverview });
const limitsDispose = plugin.activate(limitsHost.ctx);
assert.equal(limitsHost.registered.length, 1, "declared usage_limits id must register");
assert.equal(limitsHost.registered[0].id, "usage_limits");
assert.equal(limitsHost.registered[0].readOnly, true);
assert.deepEqual(limitsHost.registered[0].input, {});
assert.match(limitsHost.registered[0].description, /CLI 기본 로그인만/, "the tool says it sees each CLI's default login only");
const limits = await limitsHost.registered[0].run({});
assert.deepEqual(limits, {
  updatedAt: "2026-07-18T00:00:00.000Z",
  accounts: [
    { provider: "codex", plan: "Plus", active: true, dapActive: false, fiveHour: { usedPercent: 25, resetAt: "2026-07-18T12:00:00.000Z" }, weekly: { usedPercent: 61, resetAt: "2026-07-21T10:00:00.000Z" } },
    { provider: "codex", plan: "Business", active: false, dapActive: false, fiveHour: null, weekly: { usedPercent: 10, resetAt: "2026-07-22T10:00:00.000Z" } },
    { provider: "claude", plan: "Pro", active: true, dapActive: false, fiveHour: { usedPercent: 9, resetAt: null }, weekly: { usedPercent: 22, resetAt: "2026-07-21T10:00:00.000Z" } },
  ],
});
const limitsJson = JSON.stringify(limits);
assert.ok(!limitsJson.includes("sk-live"), "tool output must not include tokens");
assert.ok(!limitsJson.includes("secret-user@example.com"), "tool output must not include account email");
assert.ok(!limitsJson.includes("usage line must stay out"), "tool output must not include usage detail or raw lines");
assert.ok(!limitsJson.includes("gemini") && !limitsJson.includes("Ultra"), "tool output is Codex and Claude only");
limitsDispose();
assert.equal(limitsHost.registered[0].disposed, true, "deactivate must dispose the tool registration");

const emptyHost = toolHost({ getOverview: () => ({ providers: [] }) });
const emptyDispose = plugin.activate(emptyHost.ctx);
const emptyLimits = await emptyHost.registered[0].run({});
assert.deepEqual(emptyLimits.accounts, []);
assert.equal(typeof emptyLimits.updatedAt, "string");
assert.equal(emptyLimits.stale, undefined);
emptyDispose();

// A live read that misses the budget answers the last overview the tray read, marked stale, within 5 seconds.
let cachedCalls = 0;
const cachedHost = toolHost({ getOverview: () => (++cachedCalls === 1 ? limitOverview : new Promise(() => {})) });
const cachedDispose = plugin.activate(cachedHost.ctx);
await new Promise((resolve) => setTimeout(resolve, 0));
const cachedStarted = Date.now();
const cachedLimits = await cachedHost.registered[0].run({});
assert.ok(Date.now() - cachedStarted < 5000, "a cached answer still comes within 5 seconds");
assert.deepEqual(cachedLimits, { ...limits, stale: true });
cachedDispose();

// So does a live read that fails; a new activation does not see the last one's overview.
let failingCalls = 0;
const failingHost = toolHost({ getOverview: () => { if (++failingCalls === 1) return limitOverview; throw new Error("rate limited"); } });
const failingDispose = plugin.activate(failingHost.ctx);
await new Promise((resolve) => setTimeout(resolve, 0));
assert.deepEqual(await failingHost.registered[0].run({}), { ...limits, stale: true });
failingDispose();

// A switched-off activation's read that lands after a new activation began does not replace the new one's last overview.
let releaseLateOld;
let lateOldCalls = 0;
const lateOldHost = toolHost({ getOverview: () => (++lateOldCalls === 1 ? new Promise((resolve) => { releaseLateOld = resolve; }) : new Promise(() => {})) });
const lateOldDispose = plugin.activate(lateOldHost.ctx);
await new Promise((resolve) => setTimeout(resolve, 0));
lateOldDispose();
let lateNewCalls = 0;
const lateNewHost = toolHost({ getOverview: () => (++lateNewCalls === 1 ? limitOverview : new Promise(() => {})) });
const lateNewDispose = plugin.activate(lateNewHost.ctx);
await new Promise((resolve) => setTimeout(resolve, 0));
releaseLateOld({ ...limitOverview, updatedAt: "2026-07-17T00:00:00Z" });
await new Promise((resolve) => setTimeout(resolve, 0));
assert.deepEqual(await lateNewHost.registered[0].run({}), { ...limits, stale: true }, "the new activation answers its own last overview");
lateNewDispose();

// An error the host throws goes to the model as the error field, so an address in it is hidden.
const addressHost = toolHost({ getOverview: () => { throw new Error("login failed for fake.kim@example.test"); } });
const addressDispose = plugin.activate(addressHost.ctx);
const addressLimits = await addressHost.registered[0].run({});
assert.deepEqual(addressLimits.accounts, []);
assert.ok(!JSON.stringify(addressLimits).includes("@example.test") && !JSON.stringify(addressLimits).includes("fake.kim"), "an error must not carry an email address");
assert.match(addressLimits.error, /login failed for/);
addressDispose();

// An address that straddles the 200-character cut is hidden whole, not cut to a bare name first.
const edgeHost = toolHost({ getOverview: () => { throw new Error(`${"a".repeat(190)} fake.kim@example.test tail`); } });
const edgeDispose = plugin.activate(edgeHost.ctx);
const edgeLimits = await edgeHost.registered[0].run({});
assert.ok(!JSON.stringify(edgeLimits).includes("fake.kim"), "an address at the cut must not leave its name");
edgeDispose();

// A long error with no spaces is hidden in time: the plugin runs inside DAP's Main process.
const longHost = toolHost({ getOverview: () => { throw new Error("a".repeat(100_000)); } });
const longDispose = plugin.activate(longHost.ctx);
const longStarted = performance.now();
const longLimits = await longHost.registered[0].run({});
const longElapsed = performance.now() - longStarted;
assert.ok(longElapsed < 200, `a 100,000-character error must be handled fast, took ${Math.round(longElapsed)}ms`);
assert.ok(longLimits.error.length <= 200);
longDispose();

const errorStarted = Date.now();
const errorHost = toolHost({ getOverview: () => { throw new Error("rate limited sk-live-secret-token-abcdefghij"); } });
const errorDispose = plugin.activate(errorHost.ctx);
const errorLimits = await errorHost.registered[0].run({});
assert.deepEqual(errorLimits.accounts, []);
assert.match(errorLimits.error, /사용량을 불러오지 못했습니다/);
assert.ok(!JSON.stringify(errorLimits).includes("sk-live"), "tool errors must not echo tokens");
assert.ok(Date.now() - errorStarted < 5000, "tool errors must return within 5 seconds");
errorDispose();

const hangStarted = Date.now();
const hangHost = toolHost({ getOverview: () => new Promise(() => {}) });
const hangDispose = plugin.activate(hangHost.ctx);
const hangLimits = await hangHost.registered[0].run({});
const hangElapsed = Date.now() - hangStarted;
assert.deepEqual(hangLimits.accounts, []);
assert.match(hangLimits.error, /5초/);
assert.ok(hangElapsed < 5000, `hung usage query must return within 5 seconds, took ${hangElapsed}ms`);
hangDispose();

const manifest = readFileSync(new URL("plugin.yaml", root), "utf8");
for (const expected of ["id: io.github.o-min222.ai_usage", "version: 0.1.9", 'min_app_version: "1.8.0"', "manifest_version: 2", "entry: dap_ai_usage.plugin:activate", "- window.palette", "- ai.accounts", "tools:", "- usage_limits"]) assert.ok(manifest.includes(expected), expected);
console.log("ok manifest, plugin module, palette script, normalization, activation bridge");
