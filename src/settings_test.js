import { test } from "node:test";
import assert from "node:assert/strict";
import { singleWidth } from "./geometry.js";
import { DEFAULT_SETTINGS, editShared, load, PER_MACHINE, pick, renameStanding, renameWorkspaceSetting, resolve, SETTINGS_KEY, settingsChanged, SHARED, standingProblems, startWorkspaceOfApp, withWorkspaceSetting, workspaceSections, workspaceSetting, workspaceStartApps } from "./settings.js";

test("nothing stored means the defaults", () => {
  assert.deepEqual(resolve(undefined, undefined), { settings: DEFAULT_SETTINGS, errors: [] });
});

test("by default a lone window is 80% wide from an aspect of 2.1 and 60% from 3.2, as in tide for Linux", () => {
  const width = (w, h) => singleWidth({ x: 0, y: 0, w, h }, DEFAULT_SETTINGS.singleRules);
  assert.equal(width(1920, 1080), 1.0, "16:9");
  assert.equal(width(3440, 1440), 0.8, "21:9");
  assert.equal(width(3300, 1000), 0.6, "an aspect of 3.3");
  assert.equal(width(5120, 1440), 0.6, "32:9");
});

test("stored settings replace the defaults, and this machine's win", () => {
  const clocks = [{ zone: "Asia/Tokyo", label: "TYO" }];
  const { settings, errors } = resolve({ clocks, work: [8, 16] }, { work: [10, 18] });
  assert.deepEqual(errors, []);
  assert.deepEqual(settings.clocks, clocks);
  assert.deepEqual(settings.work, [10, 18], "the per-machine value");
  assert.deepEqual(settings.day, DEFAULT_SETTINGS.day, "what's left out keeps its default");
});

test("a clock keeps its city when it has one, trimmed", () => {
  const { settings } = resolve({ clocks: [{ zone: "Asia/Kolkata", label: " BLR ", city: " Bangalore " }] });
  assert.deepEqual(settings.clocks, [{ zone: "Asia/Kolkata", label: "BLR", city: "Bangalore" }]);
});

test("a bad setting is an error naming it, and it keeps its default", () => {
  const { settings, errors } = resolve({
    clocks: [{ zone: "Asia/Tokyo", label: "TYO" }, { zone: "Mars/Olympus", label: "MRS" }],
    day: [19, 7],
    work: [9, 17],
    colour: "gray",
  });
  assert.deepEqual(errors, [
    "clocks: clock 2: unknown time zone: Mars/Olympus",
    "day: 19–7 isn't a span within 0–24",
    "unknown setting: colour",
  ]);
  assert.deepEqual(settings.clocks, DEFAULT_SETTINGS.clocks);
  assert.deepEqual(settings.day, DEFAULT_SETTINGS.day);
  assert.deepEqual(settings.work, [9, 17], "the good ones still apply");
});

test("each part of a clock and an hour span is checked", () => {
  const errors = (value) => resolve(value).errors;
  assert.deepEqual(errors({ clocks: "SF" }), ["clocks: must be a list"]);
  assert.deepEqual(errors({ clocks: [{ label: "SF" }] }), ["clocks: clock 1 has no zone"]);
  assert.deepEqual(errors({ clocks: [{ zone: "Asia/Tokyo" }] }), ["clocks: clock 1 has no label"]);
  assert.deepEqual(errors({ clocks: [{ zone: "Asia/Tokyo", label: "TOKYO" }] }), [
    `clocks: clock 1's label "TOKYO" is longer than 4 letters`,
  ]);
  assert.deepEqual(errors({ work: [9.5, 17] }), ["work: must be two whole hours, like [9, 17]"]);
  assert.deepEqual(errors({ work: [9, 25] }), ["work: 9–25 isn't a span within 0–24"]);
  assert.deepEqual(errors([]), ["settings must be an object"]);
});

test("load reads sync, then local", async () => {
  const stored = { sync: { [SETTINGS_KEY]: { work: [8, 16] } }, local: {} };
  const area = (name) => ({ get: async (key) => (key in stored[name] ? { [key]: stored[name][key] } : {}) });
  const { settings } = await load({ sync: area("sync"), local: area("local") });
  assert.deepEqual(settings.work, [8, 16]);
});

test("each app key can be given any website, or none", () => {
  const { settings, errors } = resolve({
    apps: [{ command: "app-meet", name: " Linear ", url: "https://linear.app" }],
  });
  assert.deepEqual(errors, []);
  assert.deepEqual(settings.apps, [{ command: "app-meet", name: "Linear", url: "https://linear.app/" }]);
});

test("a bad app is an error naming it", () => {
  const errors = (apps) => resolve({ apps }).errors;
  assert.deepEqual(errors([{ command: "app-mail", name: "Mail", url: "https://mail.google.com/" }]), [
    "apps: app 1's command must be one of app-chat, app-calendar, app-meet, app-music, app-5, app-6, app-7, app-8",
  ]);
  assert.deepEqual(errors([{ command: "app-meet", name: "Meet", url: "meet" }]), [`apps: app 1's address "meet" isn't a URL`]);
  assert.deepEqual(errors([{ command: "app-meet", name: "Files", url: "file:///home" }]), ["apps: app 1's address must be a website or an extension's page"]);
  assert.deepEqual(errors([{ command: "app-meet", url: "https://meet.google.com/" }]), ["apps: app 1 has no name"]);
  const twice = { command: "app-meet", name: "Meet", url: "https://meet.google.com/" };
  assert.deepEqual(errors([twice, twice]), ["apps: app 2: app-meet has two apps"]);
  assert.deepEqual(
    errors([
      { command: "app-meet", name: "A", url: "https://example.com/a" },
      { command: "app-music", name: "B", url: "https://example.com/b" },
    ]),
    ["apps: app 2: https://example.com is already app 1's site"],
    "tabs match apps by origin, so two can't share one",
  );
  assert.deepEqual(errors([{ command: "app-6", name: "Settings", url: "chrome://os-settings/" }]), ["apps: app 1's address must be a website or an extension's page"]);
  assert.deepEqual(
    errors([
      { command: "app-5", name: "A", url: "chrome-extension://abc/a.html" },
      { command: "app-6", name: "B", url: "chrome-extension://abc/b.html" },
    ]),
    ["apps: app 2: chrome-extension://abc is already app 1's site"],
    "an extension is one site",
  );
});

test("an app key can open an extension's page, Secure Shell by default on app 5", () => {
  const apps = [
    { command: "app-5", name: "Secure Shell", url: "chrome-extension://iodihamcpbpeioajjeobimgagajmlibd/html/nassh.html" },
    { command: "app-6", name: "Other", url: "chrome-extension://otherextension/page.html" },
  ];
  assert.deepEqual(resolve({ apps }).errors, []);
  assert.equal(DEFAULT_SETTINGS.apps.find((a) => a.command === "app-5")?.name, "Secure Shell");
  assert.equal(DEFAULT_SETTINGS.apps.some((a) => ["app-6", "app-7", "app-8"].includes(a.command)), false, "6 to 8 start off");
});

test("layouts are set per Chromebook, and checked", () => {
  const { settings, errors } = resolve(undefined, { singleRules: [{ minAspect: 1.7, width: 0.6 }], ultrawideAspect: 2.3 });
  assert.deepEqual(errors, []);
  assert.deepEqual(settings.singleRules, [{ minAspect: 1.7, width: 0.6 }]);
  assert.equal(settings.ultrawideAspect, 2.3);
  assert.deepEqual(resolve(undefined, { ultrawideAspect: 0.5 }).errors, ["ultrawideAspect: 0.5 isn't an aspect ratio from 1 to 10, like 2.1"]);
  assert.deepEqual(resolve(undefined, { singleRules: [{ minAspect: 2, width: 80 }] }).errors, [
    "singleRules: rule 1: width 80 isn't a fraction from 0.1 to 1, like 0.8",
  ]);
  assert.deepEqual(resolve(undefined, { singleRules: [{ minAspect: NaN, width: 0.8 }] }).errors, [
    "singleRules: rule 1: NaN isn't an aspect ratio from 1 to 10, like 2.1",
  ]);
});

test("pick keeps the shared settings apart from this Chromebook's", () => {
  const all = resolve().settings;
  assert.deepEqual(Object.keys(pick(all, SHARED)), ["clocks", "day", "work", "apps", "dimStrength", "barPosition", "barLayout", "lightBarColor", "darkBarColor", "watched", "defaultMode", "modes", "standing", "homeApps", "workspaceSettings", "floating"]);
  assert.deepEqual(Object.keys(pick(all, PER_MACHINE)), ["singleRules", "ultrawideAspect", "wheelStep", "startup"]);
});

test("a settings change applies at once, but tide's own state writes don't count", () => {
  assert.equal(settingsChanged({ settings: { newValue: { ultrawideAspect: 3 } } }), true);
  assert.equal(settingsChanged({ state: { newValue: {} }, view: { newValue: {} } }), false);
});

test("the dim's strength is shared, and checked", () => {
  assert.equal(resolve({ dimStrength: 0.2 }).settings.dimStrength, 0.2);
  assert.deepEqual(resolve({ dimStrength: 0.9 }).errors, ["dimStrength: 0.9 isn't a strength from 0.02 to 0.5 (2% to 50%), like 0.12"]);
  assert.ok(SHARED.includes("dimStrength"));
});

test("the bar's layout is today's unless barLayout says otherwise, shared and checked", () => {
  assert.deepEqual(resolve().settings.barLayout.map((e) => `${e.id}:${e.zone}`), ["logo:left", "workspaces:left", "title:center", "icons:right", "clocks:right"]);
  const mine = [{ id: "workspaces", zone: "center", shown: true }, { id: "title", zone: "center", shown: false }];
  assert.deepEqual(resolve({ barLayout: mine }).settings.barLayout, mine);
  const bad = resolve({ barLayout: "center" });
  assert.match(bad.errors[0], /^barLayout: must be a list like/);
  assert.equal(bad.settings.barLayout.length, 5, "the default kept");
  assert.ok(SHARED.includes("barLayout"));
});

test("the bar's colors are the page's own unless set, shared and checked", () => {
  assert.equal(resolve().settings.lightBarColor, null);
  assert.equal(resolve().settings.darkBarColor, null);
  assert.equal(resolve({ darkBarColor: "#13303A" }).settings.darkBarColor, "#13303a");
  const bad = resolve({ darkBarColor: "#ffffff" });
  assert.match(bad.errors[0], /^darkBarColor: is too light/);
  assert.equal(bad.settings.darkBarColor, null);
  assert.ok(SHARED.includes("lightBarColor") && SHARED.includes("darkBarColor"));
});

test("the bar is at the top unless barPosition puts it at the bottom, shared and checked", () => {
  assert.equal(resolve().settings.barPosition, "top");
  assert.equal(resolve({ barPosition: "bottom" }).settings.barPosition, "bottom");
  assert.equal(resolve({ barPosition: "bottom" }, { barPosition: "top" }).settings.barPosition, "top", "this Chromebook's wins");
  const bad = resolve({ barPosition: "left" });
  assert.deepEqual(bad.errors, ['barPosition: must be one of "top", "bottom"']);
  assert.equal(bad.settings.barPosition, "top");
  assert.ok(SHARED.includes("barPosition"));
});

test("watched sites are shared https origins", () => {
  const { settings, errors } = resolve({ watched: ["https://app.slack.com/client", "https://app.slack.com"] });
  assert.deepEqual(errors, []);
  assert.deepEqual(settings.watched, ["https://app.slack.com"], "each site once, as its origin");
  assert.deepEqual(resolve({ watched: ["http://example.com"] }).errors, [`watched: site 1, "http://example.com", must be https`]);
  assert.deepEqual(resolve({ watched: ["slack"] }).errors, [`watched: site 1, "slack", isn't a URL`]);
});

test("defaultMode and modes merge key by key, and a bad one names itself", () => {
  const { settings, errors } = resolve({ defaultMode: { ultrawide: "twocol" }, modes: { tile: { mfact: 0.6 } } }, { modes: { tile: { nmaster: 0 } } });
  assert.deepEqual(errors, []);
  assert.deepEqual(settings.defaultMode, { normal: "tile", ultrawide: "twocol" });
  assert.deepEqual(settings.modes.tile, { mfact: 0.6, nmaster: 0 });
  assert.deepEqual(settings.modes.twocol, { mfact: 0.72, nmaster: 2 });
  assert.deepEqual(resolve({ defaultMode: { normal: "spiral" } }).errors, ["defaultMode: normal must be tile, threecol, twocol, monocle, not spiral"]);
  assert.deepEqual(resolve({ defaultMode: { wide: "tile" } }).errors, ["defaultMode: wide isn't one of normal, ultrawide"]);
  assert.deepEqual(resolve({ modes: { threecol: { nmaster: 0 } } }).errors, ["modes: threecol.nmaster 0 isn't a whole number from 1 to 100"]);
  assert.deepEqual(resolve({ modes: { tile: { mfact: 55 } } }).errors, ["modes: tile.mfact 55 isn't a fraction from 0.1 to 0.9, like 0.55"]);
  assert.deepEqual(resolve({ modes: { monocle: {} } }).errors, ["modes: monocle isn't one of tile, threecol, twocol"]);
  // A bad mode leaves the others as they were, not half-applied.
  const half = resolve({ modes: { tile: { mfact: 0.6 }, twocol: { nmaster: 0 } } });
  assert.deepEqual(half.settings.modes, DEFAULT_SETTINGS.modes);
});

test("the wheel step is off by default, and a step from 1 to 1000", () => {
  assert.equal(DEFAULT_SETTINGS.wheelStep, null);
  assert.equal(resolve(undefined, { wheelStep: 200 }).settings.wheelStep, 200);
  assert.equal(resolve(undefined, { wheelStep: 200 }).errors.length, 0);
  assert.equal(resolve(undefined, { wheelStep: null }).settings.wheelStep, null);
  for (const bad of [0, 1001, "200", NaN]) {
    const { settings, errors } = resolve(undefined, { wheelStep: bad });
    assert.equal(settings.wheelStep, null, String(bad));
    assert.match(errors[0], /^wheelStep: .* isn't a step from 1 to 1000/);
  }
});

test("Start at login is this Chromebook's list of web addresses", () => {
  assert.ok(PER_MACHINE.includes("startup"));
  assert.ok(!SHARED.includes("startup"));
  assert.deepEqual(DEFAULT_SETTINGS.startup, []);
  const { settings, errors } = resolve(undefined, { startup: [" https://mail.google.com ", "http://intranet.example/"] });
  assert.deepEqual(errors, []);
  assert.deepEqual(settings.startup, ["https://mail.google.com/", "http://intranet.example/"]);
});

test("Start at login refuses what isn't a web address, and repeats", () => {
  const bad = (startup) => resolve(undefined, { startup }).errors;
  assert.deepEqual(bad("https://mail.google.com/"), ["startup: must be a list"]);
  assert.deepEqual(bad(["gmail"]), ['startup: address 1, "gmail", isn\'t a URL']);
  assert.deepEqual(bad(["chrome://settings"]), ['startup: address 1, "chrome://settings", must be a website']);
  assert.deepEqual(bad(["https://mail.google.com", "https://mail.google.com/"]), ["startup: address 2, https://mail.google.com/, is listed already"]);
});

test("the standing workspaces are shared, in, re, oc and me by default, home first", () => {
  assert.ok(SHARED.includes("standing"));
  assert.deepEqual(DEFAULT_SETTINGS.standing, ["in", "re", "oc", "me"]);
  const { settings, errors } = resolve({ standing: [" mail ", "Code"] });
  assert.deepEqual(errors, []);
  assert.deepEqual(settings.standing, ["mail", "Code"], "trimmed, keeping their case");
});

test("the standing list refuses none, a name twice ignoring case, and a bad name", () => {
  const bad = (standing) => resolve({ standing }).errors;
  assert.deepEqual(bad("in"), ["standing: must be a list"]);
  assert.deepEqual(bad([]), ["standing: must name at least one workspace, the first being home"]);
  assert.deepEqual(bad(["in", "re", "RE"]), ['standing: workspace 3, "RE", is listed already']);
  assert.deepEqual(bad(["in", 'say "hi"']), [
    `standing: workspace 2, "say \\"hi\\"": a workspace's name can't have quotes, backslashes, @ or control characters`,
  ]);
  assert.deepEqual(bad(["in", " "]), ['standing: workspace 2, " ": a workspace needs a name']);
  assert.deepEqual(bad(["x".repeat(33)]), [`standing: workspace 1, "${"x".repeat(33)}": a workspace's name is at most 32 characters`]);
  assert.deepEqual(resolve({ standing: [] }).settings.standing, DEFAULT_SETTINGS.standing, "it keeps its default");
});

// The options page marks each field as you type, before anything is saved.
test("each standing name's problem is its own, a repeat marking the later one", () => {
  assert.deepEqual(standingProblems(["in", "re"]), ["", ""]);
  assert.deepEqual(standingProblems(["in", "Re", " re ", ""]), ["", "", 'workspace 3, "re", is listed already', 'workspace 4, "": a workspace needs a name']);
  assert.deepEqual(standingProblems(["a'b", "ok"]), [`workspace 1, "a'b": a workspace's name can't have quotes, backslashes, @ or control characters`, ""]);
  assert.deepEqual(standingProblems([]), [], "an empty list is the setting's to refuse");
});

test("home's apps are shared, the app keys' Chat, Calendar and YouTube Music by default", () => {
  assert.ok(SHARED.includes("homeApps"));
  assert.deepEqual(DEFAULT_SETTINGS.homeApps, ["app-chat", "app-calendar", "app-music"]);
  const { settings, errors } = resolve({ homeApps: ["app-meet"] });
  assert.deepEqual(errors, []);
  assert.deepEqual(settings.homeApps, ["app-meet"]);
  assert.deepEqual(resolve({ homeApps: [] }).settings.homeApps, [], "home can hold none");
});

test("home's apps refuse a name that's no app key, and one listed twice", () => {
  const bad = (homeApps) => resolve({ homeApps }).errors;
  assert.deepEqual(bad("app-chat"), ["homeApps: must be a list"]);
  assert.deepEqual(bad(["app-chat", "gmail"]), ['homeApps: app 2, "gmail", isn\'t one of app-chat, app-calendar, app-meet, app-music, app-5, app-6, app-7, app-8']);
  assert.deepEqual(bad(["app-chat", "app-chat"]), ["homeApps: app 2, app-chat, is listed already"]);
  assert.deepEqual(resolve({ homeApps: ["gmail"] }).settings.homeApps, DEFAULT_SETTINGS.homeApps, "it keeps its default");
});

test("unset, the workspace settings have no workspace ask for names, pin nothing, and fall back home to homeApps", () => {
  assert.ok(SHARED.includes("workspaceSettings"));
  const { settings } = resolve();
  assert.equal(settings.workspaceSettings, null);
  assert.deepEqual(workspaceSetting(settings, "in"), { askForName: false, startApps: DEFAULT_SETTINGS.homeApps, pinnedApps: [] }, "home inherits homeApps");
  assert.deepEqual(workspaceSetting(settings, "re"), { askForName: false, startApps: [], pinnedApps: [] });
  assert.deepEqual(workspaceSetting(resolve({ standing: ["mail", "in"] }).settings, "mail"), { askForName: false, startApps: DEFAULT_SETTINGS.homeApps, pinnedApps: [] }, "whatever home is named");
  assert.deepEqual(workspaceSetting(resolve({ workspaceSettings: { in: { askForName: true } } }).settings, "IN"), { askForName: true, startApps: DEFAULT_SETTINGS.homeApps, pinnedApps: [] }, "home asks once it's turned on, ignoring case");
});

test("set, each workspace's settings are its own, a missing one or field off, and startApps routes apps to any workspace", () => {
  const { settings, errors } = resolve({ workspaceSettings: { " In ": { askForName: true, pinnedApps: ["app-calendar", "app-chat"] }, re: { startApps: ["app-music"], pinnedApps: [] }, mu: { startApps: ["app-meet"] } } });
  assert.deepEqual(errors, []);
  assert.deepEqual(settings.workspaceSettings, { In: { askForName: true, pinnedApps: ["app-calendar", "app-chat"] }, re: { startApps: ["app-music"], pinnedApps: [] }, mu: { startApps: ["app-meet"] } }, "names trimmed");
  assert.deepEqual(workspaceSetting(settings, "in"), { askForName: true, startApps: ["app-chat", "app-calendar"], pinnedApps: ["app-calendar", "app-chat"] }, "claimed app-music is excluded from home's inherited homeApps");
  assert.deepEqual(workspaceSetting(settings, "re"), { askForName: false, startApps: ["app-music"], pinnedApps: [] });
  assert.deepEqual(workspaceSetting(settings, "oc"), { askForName: false, startApps: [], pinnedApps: [] });
  assert.deepEqual(workspaceStartApps(settings), [
    { workspace: "in", apps: ["app-chat", "app-calendar"] },
    { workspace: "re", apps: ["app-music"] },
    { workspace: "mu", apps: ["app-meet"] },
  ]);
  assert.equal(startWorkspaceOfApp(settings, "app-chat"), "in");
  assert.equal(startWorkspaceOfApp(settings, "app-music"), "re");
  assert.equal(startWorkspaceOfApp(settings, "app-meet"), "mu");
  assert.equal(startWorkspaceOfApp(settings, "app-5"), null);
  assert.deepEqual(workspaceSections(settings), ["in", "re", "oc", "me", "mu"]);
  assert.deepEqual(workspaceSetting(resolve({ workspaceSettings: { in: { startApps: [] } } }).settings, "in").startApps, [], "explicit empty startApps overrides homeApps");
  assert.deepEqual(workspaceSetting(resolve({ workspaceSettings: {} }).settings, "in"), { askForName: false, startApps: DEFAULT_SETTINGS.homeApps, pinnedApps: [] }, "an empty object keeps home's inherited homeApps");
  assert.deepEqual(resolve({ workspaceSettings: null }).errors, [], "null is unset");
});

test("the workspace settings refuse a bad name, a name twice, a bad field, and cross-workspace duplicate startApps", () => {
  const bad = (workspaceSettings) => resolve({ workspaceSettings }).errors;
  assert.deepEqual(bad([]), ["workspaceSettings: must be an object, keyed by workspace name, or null"]);
  assert.deepEqual(bad({ in: true }), ['workspaceSettings: "in" must be an object']);
  assert.deepEqual(bad({ in: {}, IN: {} }), ['workspaceSettings: "IN" is listed already']);
  assert.deepEqual(bad({ "a@b": {} }), ['workspaceSettings: "a@b": a workspace\'s name can\'t have quotes, backslashes, @ or control characters']);
  assert.deepEqual(bad({ in: { ask: true } }), ['workspaceSettings: "in": ask isn\'t one of askForName, startApps, pinnedApps']);
  assert.deepEqual(bad({ in: { askForName: "yes" } }), ['workspaceSettings: "in".askForName must be true or false']);
  assert.deepEqual(bad({ in: { startApps: ["gmail"] } }), ['workspaceSettings: "in".startApps: app 1, "gmail", isn\'t one of app-chat, app-calendar, app-meet, app-music, app-5, app-6, app-7, app-8']);
  assert.deepEqual(bad({ in: { startApps: ["app-music"] }, mu: { startApps: ["app-music"] } }), ['workspaceSettings: "mu".startApps: app-music is already on "in"']);
  assert.deepEqual(bad({ in: { pinnedApps: ["gmail"] } }), ['workspaceSettings: "in".pinnedApps: app 1, "gmail", isn\'t one of app-chat, app-calendar, app-meet, app-music, app-5, app-6, app-7, app-8']);
  assert.equal(resolve({ workspaceSettings: [] }).settings.workspaceSettings, null, "it keeps its default");
});

test("changing one workspace's setting leaves the rest as they were", () => {
  const unset = resolve().settings;
  assert.deepEqual(withWorkspaceSetting(unset, "re", "askForName", true), { re: { askForName: true } }, "home doesn't start asking");
  const set = resolve({ workspaceSettings: { In: { askForName: true } } }).settings;
  assert.deepEqual(withWorkspaceSetting(set, "in", "pinnedApps", ["app-chat"]), { In: { askForName: true, pinnedApps: ["app-chat"] } }, "under the name it's listed by");
});

test("a clock can be out of the bar, and bar must be true or false", () => {
  const { settings } = resolve({ clocks: [{ zone: "Asia/Tokyo", label: "TYO", bar: false }, { zone: "UTC", label: "UTC", bar: true }] });
  assert.deepEqual(settings.clocks, [{ zone: "Asia/Tokyo", label: "TYO", bar: false }, { zone: "UTC", label: "UTC" }]);
  assert.deepEqual(resolve({ clocks: [{ zone: "UTC", label: "UTC", bar: "no" }] }).errors, ["clocks: clock 1's bar must be true or false"]);
});

test("the float rules are shared, and a bad one fails at load naming the setting", () => {
  assert.equal(SHARED.includes("floating"), true);
  assert.deepEqual(resolve().settings.floating, []);
  assert.deepEqual(resolve({ floating: [{ site: "meet.google.com" }] }).settings.floating, [{ site: "https://meet.google.com" }]);
  const { settings, errors } = resolve({ floating: [{ site: "https://meet.google.com" }, { site: "ftp://x" }] });
  assert.deepEqual(errors, ['floating: rule 2: "ftp://x" isn\'t a website']);
  assert.deepEqual(settings.floating, [], "it keeps its default");
});

// storage.sync alone, as editShared uses it.
function syncStore(stored) {
  const box = { stored };
  return {
    box,
    sync: {
      get: async (key) => (box.stored === undefined ? {} : { [key]: structuredClone(box.stored) }),
      set: async (items) => {
        box.stored = structuredClone(items[SETTINGS_KEY]);
      },
    },
  };
}

test("one shared setting is changed as stored, keeping the rest as they are", async () => {
  const storage = syncStore({ clocks: "a hand edit gone wrong", floating: [{ site: "https://chat.google.com" }] });
  await editShared(storage, "floating", (rules) => ({ value: [...rules, { site: "https://meet.google.com" }] }));
  assert.deepEqual(storage.box.stored, { clocks: "a hand edit gone wrong", floating: [{ site: "https://chat.google.com" }, { site: "https://meet.google.com" }] });
  const empty = syncStore(undefined);
  await editShared(empty, "floating", () => ({ value: [{ site: "https://meet.google.com" }] }));
  assert.deepEqual(empty.box.stored, { floating: [{ site: "https://meet.google.com" }] });
});

test("a shared setting that doesn't load, or wouldn't, isn't overwritten", async () => {
  const storage = syncStore({ floating: "junk" });
  await assert.rejects(editShared(storage, "floating", () => ({ value: [] })), /^Error: floating: must be a list/);
  assert.deepEqual(storage.box.stored, { floating: "junk" });
  const good = syncStore({});
  await assert.rejects(editShared(good, "floating", () => ({ error: "nope" })), /floating: nope/);
  await assert.rejects(editShared(good, "floating", () => ({ value: [{ site: "ftp://x" }] })), /floating: rule 1/);
  assert.deepEqual(good.box.stored, {});
  await assert.rejects(editShared(syncStore([]), "floating", () => ({ value: [] })), /settings must be an object/);
});

test("resolve treats inherited Object.prototype keys as unknown settings", () => {
  const { errors } = resolve({ toString: 1, constructor: 2 });
  assert.deepEqual(errors, ["unknown setting: toString", "unknown setting: constructor"]);
});

test("renameWorkspaceSetting moves an entry ignoring case and leaves null or missing entries alone", () => {
  assert.equal(renameWorkspaceSetting(null, "re", "code"), null);
  const map = { re: { askForName: true, pinnedApps: ["app-chat"] }, oc: { askForName: false } };
  assert.equal(renameWorkspaceSetting(map, "me", "notes"), map);
  assert.equal(renameWorkspaceSetting(map, "re", "re"), map);
  assert.deepEqual(renameWorkspaceSetting(map, "RE", "code"), {
    code: { askForName: true, pinnedApps: ["app-chat"] },
    oc: { askForName: false },
  });
  assert.deepEqual(renameWorkspaceSetting(map, "re", "Re"), {
    Re: { askForName: true, pinnedApps: ["app-chat"] },
    oc: { askForName: false },
  });
});

test("renameStanding updates standing and workspaceSettings in storage.sync without disturbing other keys", async () => {
  const storage = syncStore({
    dimStrength: 0.2,
    standing: ["in", "re", "oc", "me"],
    workspaceSettings: { re: { askForName: true } },
  });
  assert.equal(await renameStanding(storage, "re", "code"), true);
  assert.deepEqual(storage.box.stored, {
    dimStrength: 0.2,
    standing: ["in", "code", "oc", "me"],
    workspaceSettings: { code: { askForName: true } },
  });
  assert.equal(await renameStanding(storage, "adhoc", "notes"), false);
  await assert.rejects(renameStanding(storage, "code", "OC"), /standing: /);
  const broken = syncStore({ standing: "junk" });
  await assert.rejects(renameStanding(broken, "in", "home"), /standing: must be a list/);
});

