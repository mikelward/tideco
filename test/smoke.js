// The smoke test (SPEC.md §17): loads the unpacked extension in Chromium and
// opens its pages, which the node tests can't reach. Tiling, workspaces and
// keys need chromeOS's windows, so FakeChrome covers those instead.

import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

const EXTENSION = fileURLToPath(new URL("..", import.meta.url));

let context;
let worker;
let base;

before(async () => {
  context = await chromium.launchPersistentContext("", {
    headless: false,
    args: ["--headless=new", `--disable-extensions-except=${EXTENSION}`, `--load-extension=${EXTENSION}`],
  });
  // The pages are chromeOS's unless a test says otherwise (SPEC.md §14.6):
  // this Chromium runs on Linux, where the settings show only tide's tab list.
  await context.addInitScript(() => {
    const query = new URLSearchParams(location.search);
    if (location.protocol !== "chrome-extension:" || query.has("real-platform")) return;
    // ?os=linux shows a page as another platform would.
    const info = { os: query.get("os") ?? "cros", arch: "x86-64", nacl_arch: "x86-64" };
    Object.defineProperty(chrome.runtime, "getPlatformInfo", { value: () => Promise.resolve(info), configurable: true });
  });
  // The pages' clock is fixed, so what the bar's clocks show doesn't change
  // with the time of day the test runs. 00:30 in London is the widest they
  // get: two of them are on the day before, and say so.
  await context.clock.setFixedTime(new Date("2026-12-02T00:30:00Z"));
  worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
  // The worker asks the platform at each event, so it tiles from here on;
  // only its startup, which set the toolbar's Linux title, saw Linux.
  await worker.evaluate(() => {
    const info = { os: "cros", arch: "x86-64", nacl_arch: "x86-64" };
    Object.defineProperty(chrome.runtime, "getPlatformInfo", { value: () => Promise.resolve(info), configurable: true });
  });
  base = new URL(".", worker.url()).href.replace(/src\/$/, "");
});

after(async () => {
  await context?.close();
});

// Opens one of the extension's pages, failing on any error it throws.
async function open(path) {
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(base + path);
  return { page, errors };
}

// The settings show one page at a time (§13): this turns to page `id` by
// its sidebar button, as a click would.
async function turnTo(page, id) {
  await page.locator(`#sidebar [data-page="${id}"]`).click();
  await page.waitForSelector(`section.page.current#${id}`);
}

// The sidebar as it reads: each group's heading, then its pages.
const sidebarText = (page) => page.locator("#sidebar > :not([hidden])").evaluateAll((l) => l.map((e) => e.textContent));

test("the background worker starts", async () => {
  assert.match(worker.url(), /^chrome-extension:\/\/[a-p]{32}\//);
  // It answers once its module has loaded and its listeners are in place.
  assert.equal(await worker.evaluate(() => typeof chrome.commands.onCommand.hasListeners), "function");
  assert.equal(await worker.evaluate(() => chrome.commands.onCommand.hasListeners()), true);
});

// A new install opens the settings on Extras (§13, §14.1), as this
// Chromium's did when the extension loaded.
test("a new install opens the settings on Extras", async () => {
  // Its tab may open blank and then load the page, at any time.
  const page = await new Promise((resolve) => {
    const watch = (p) =>
      p.waitForURL(/options\.html/, { timeout: 0 }).then(
        () => {
          context.off("page", watch);
          resolve(p);
        },
        // A page closed without loading it isn't the one: wait for the rest.
        (e) => console.debug("not the settings:", e.message),
      );
    context.pages().forEach(watch);
    context.on("page", watch);
  });
  await page.waitForSelector("section.page.current#extras");
  assert.equal(await page.locator('#sidebar [aria-current="page"]').innerText(), "Extras");
  await page.close();
});

// The extension shows itself as tide (SPEC.md, top), rendered text included,
// with tide's logo as each tab's icon.
test("every page says tide, not tideco, under tide's logo", async () => {
  for (const [path, ready] of [["src/options.html", "#sidebar button"], ["src/launcher.html?mode=dashboard", "#logo"], ["src/overview.html", ".group"], ["src/mouse.html", "body"]]) {
    const { page, errors } = await open(path);
    await page.waitForSelector(ready);
    assert.match(await page.title(), /^tide\b/, path);
    assert.doesNotMatch(await page.locator("body").innerText(), /tideco/i, path);
    const width = await page.evaluate(() => new Promise((resolve) => {
      const img = new Image();
      img.onload = () => resolve(img.naturalWidth);
      img.onerror = () => resolve(0);
      img.src = document.querySelector('link[rel="icon"]')?.href ?? "";
    }));
    assert.equal(width, 32, `${path}'s tab icon doesn't load`);
    assert.deepEqual(errors, [], path);
    await page.close();
  }
});

// The real platform here is the machine's own, Linux in CI but macOS or
// Windows on a developer's machine, and never chromeOS. Off chromeOS the
// settings hide what only tiling uses and the dashboard lists no
// workspaces; only Linux offers tide's tab list.
const HOST_OS = { linux: "Linux", darwin: "macOS", win32: "Windows" }[process.platform];
const ON_LINUX = process.platform === "linux";

// Linux's own page, wherever the test runs.
test("on Linux, the settings offer tide's tab list", async () => {
  const { page, errors } = await open("src/options.html?os=linux");
  await page.waitForSelector('#sidebar [data-page="linux"]');
  await turnTo(page, "linux");
  assert.equal(await page.locator("h2:visible").innerText(), "Tabs in tide's switcher");
  assert.match(await page.locator("#untiled").innerText(), /only on chromeOS, so on Linux/);
  await page.waitForFunction(() => document.getElementById("bridge-state").innerText === "Off");
  assert.equal(await page.locator("#bridge-toggle").innerText(), "Allow");
  assert.equal(await page.locator("#setup").isVisible(), false);
  assert.deepEqual(errors, []);
  await page.close();
});

// The search field (SPEC.md §13), as tide for Linux's and macOS's: focused
// on open, it keeps the pages a query finds under their headings, never
// one the platform hides; the first kept shows if the one showing isn't;
// Up and Down move among those kept; Esc clears, then closes.
test("the settings search keeps the pages it finds", async () => {
  const { page, errors } = await open("src/options.html?os=linux");
  await page.waitForSelector('#sidebar [data-page="linux"]');
  const all = await sidebarText(page);
  const heading = () => page.locator("h2:visible").innerText();
  assert.equal(await page.evaluate(() => document.activeElement.id), "search", "the keyboard starts in the field");
  const search = page.locator("#search");
  assert.equal(await search.getAttribute("placeholder"), "Search settings");
  assert.equal(await heading(), "Keyboard");
  await page.keyboard.type("time zone");
  assert.deepEqual(await sidebarText(page), ["General", "Clocks"]);
  assert.equal(await heading(), "Clocks", "the first kept shows");
  assert.equal(await page.locator("#no-match").isVisible(), false);
  // Up and Down in the field move among the pages kept.
  await search.fill("keys");
  assert.deepEqual(await sidebarText(page), ["Hardware", "Keyboard", "Windows", "Apps"]);
  assert.equal(await heading(), "Keyboard");
  await search.press("ArrowDown");
  assert.equal(await heading(), "Apps");
  await search.press("ArrowDown");
  assert.equal(await heading(), "Apps", "stopping at the end");
  assert.equal(await page.evaluate(() => document.activeElement.id), "search");
  // Appearance is chromeOS's, so off it nothing is found; Apps stays.
  await search.fill("inactive windows");
  assert.deepEqual(await sidebarText(page), []);
  assert.equal(await page.locator("#no-match").innerText(), "No settings match");
  assert.equal(await heading(), "Apps");
  // Esc clears, listing every page and keeping the one showing.
  await search.press("Escape");
  assert.equal(await search.inputValue(), "");
  assert.deepEqual(await sidebarText(page), all);
  assert.equal(await page.locator("#no-match").isVisible(), false);
  assert.equal(await heading(), "Apps");
  // With nothing typed, Esc closes the settings, as tide's do.
  // The press can't hear back from a page that closed under it.
  const closed = page.waitForEvent("close");
  await search.press("Escape").catch((e) => assert.match(e.message, /closed/));
  await closed;
  assert.deepEqual(errors, []);
});

test("off chromeOS, the settings and dashboard keep only what places no window", async () => {
  const { page, errors } = await open("src/options.html?real-platform");
  await page.waitForSelector("#untiled:not([hidden])");
  await page.waitForSelector("#sidebar button");
  assert.deepEqual(await sidebarText(page), ["Hardware", "Keyboard", "Windows", "Apps", "General", "Bar", "Clocks", "Extras", ...(ON_LINUX ? ["Tabs in tide's switcher"] : []), "Import and export"]);
  // The first page shows.
  assert.equal(await page.locator("h2:visible").innerText(), "Keyboard");
  assert.match(await page.locator("#untiled").innerText(), new RegExp(`only on chromeOS, so on ${HOST_OS}`));
  if (ON_LINUX) {
    await turnTo(page, "linux");
    await page.waitForFunction(() => document.getElementById("bridge-state").innerText === "Off");
    assert.equal(await page.locator("#bridge-toggle").innerText(), "Allow");
  }
  await turnTo(page, "extras");
  await page.waitForSelector("#permissions li");
  assert.equal(await page.locator("#permissions li").count(), 1, "tab search alone");
  await turnTo(page, "keys-section");
  await page.waitForSelector("#keys tbody tr");
  const keys = await page.locator("#keys tbody td:first-child").allInnerTexts();
  assert.ok(!keys.some((k) => /to workspace|stack|layout|monocle/i.test(k)), keys.join(", "));
  assert.doesNotMatch(await page.locator("body").innerText(), /tideco/i);
  // The worker started here, so the toolbar says the tiling keys don't work.
  const title = new RegExp(`work only on chromeOS, not ${HOST_OS}`);
  await page.waitForFunction(async (source) => new RegExp(source).test(await chrome.action.getTitle({})), title.source);
  assert.deepEqual(errors, []);
  await page.close();

  const dash = await open("src/launcher.html?mode=dashboard&real-platform");
  await dash.page.waitForFunction(() => /only on chromeOS/.test(document.getElementById("title").innerText));
  assert.equal(await dash.page.locator("#workspaces button").count(), 0);
  assert.deepEqual(await dash.page.locator(".scopes button:visible").allInnerTexts(), ["Launch", "Tabs", "Actions"], "no Workspaces scope");
  // Actions keeps to what works here: no dim.
  await dash.page.locator('[data-scope="actions"]').click();
  assert.deepEqual((await dash.page.locator("#results .title").allInnerTexts()).slice(0, 2), ["Keep awake", "Report a bug"]);
  await dash.page.locator('[data-scope="launch"]').click();
  await dash.page.locator("#query").fill("work");
  assert.doesNotMatch(await dash.page.locator("#results").innerText(), /Go to workspace/);
  assert.deepEqual(dash.errors, []);
  await dash.page.close();
});

test("the options page renders every page and saves changes", async () => {
  const { page, errors } = await open("src/options.html");
  await page.waitForSelector("#sidebar button");
  // As tide for Linux's sidebar, with Chrome's own pages (§13).
  assert.deepEqual(await sidebarText(page), [
    "Hardware", "Mouse", "Keyboard",
    "Windows", "Layouts", "Workspaces", "Floating", "Apps",
    "General", "Appearance", "Bar", "Notifications", "Clocks", "Start at login", "Extras", "Setup checklist", "Import and export",
  ]);
  // One page shows at a time, the first to start with, under its title.
  assert.deepEqual(await page.locator("h2:visible").allInnerTexts(), ["Mouse"]);
  assert.equal(await page.locator('#sidebar [aria-current="page"]').innerText(), "Mouse");
  // Each page scrolls on its own, the sidebar staying put.
  assert.equal(await page.evaluate(() => document.scrollingElement.scrollHeight <= innerHeight), true, "the window scrolls");
  // Up and Down in the sidebar move a page, over the headings.
  await page.locator('#sidebar [data-page="keys-section"]').click();
  await page.keyboard.press("ArrowDown");
  assert.deepEqual(await page.locator("h2:visible").allInnerTexts(), ["Layouts"]);
  assert.equal(await page.evaluate(() => document.activeElement.dataset.page), "layouts");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowUp");
  assert.deepEqual(await page.locator("h2:visible").allInnerTexts(), ["Mouse"], "stopping at the top");
  assert.ok((await page.locator("#clocks tbody tr").count()) > 0, "no clocks");
  assert.ok((await page.locator("#keys tbody tr").count()) > 0, "no keys");
  assert.ok((await page.locator("#modes tbody tr").count()) > 0, "no layouts");
  // Nothing is allowed yet, so every extra offers to be.
  await turnTo(page, "extras");
  await page.waitForSelector("#permissions li");
  assert.deepEqual(await page.locator("#permissions li button").allInnerTexts(), ["Allow", "Allow", "Allow"]);
  await turnTo(page, "unread");
  assert.equal(await page.locator("#watched li").count(), 3, "Gmail, Chat and Calendar to start with");
  assert.match(await page.locator("#watched").innerText(), /not allowed yet/);
  await turnTo(page, "dim");
  await page.locator("#dim-strength").fill("20");
  await page.locator("#dim-strength").dispatchEvent("change");
  await page.waitForFunction(async () => (await chrome.storage.sync.get("settings")).settings?.dimStrength === 0.2);

  await turnTo(page, "mouse");
  await page.locator("#wheel-step").fill("200");
  await page.locator("#wheel-step").dispatchEvent("change");
  await page.waitForFunction(async () => (await chrome.storage.local.get("settings")).settings?.wheelStep === 200);

  await turnTo(page, "setup-section");
  await page.locator("#setup input[type=checkbox]").first().check();
  await page.waitForFunction(async () => ((await chrome.storage.local.get("setup")).setup ?? []).length === 1);

  // Start from changes only the keys suggested, and stays on this Chromebook.
  await turnTo(page, "keys-section");
  await page.locator("#keys-preset").selectOption("dwm");
  await page.waitForFunction(async () => (await chrome.storage.local.get("keysPreset")).keysPreset === "dwm");
  const keyFor = (title) => page.locator("#keys tbody tr", { has: page.locator(`td:first-child:text-is("${title}")`) }).locator("td:nth-child(2)");
  await page.waitForFunction(() => /Search\+P/.test(document.getElementById("keys").innerText));
  assert.equal(await keyFor("Toggle monocle").innerText(), "Search+M");
  assert.match(await keyFor("Swap the window with the master").innerText(), /^Search\+Shift\+M Chrome can't bind dwm's Search\+Enter$/);
  await page.locator("#keys-preset").selectOption("tide");
  await page.waitForFunction(async () => (await chrome.storage.local.get("keysPreset")).keysPreset === undefined);

  assert.deepEqual(errors, []);
  assert.equal(await page.locator("#errors").isHidden(), true, await page.locator("#errors").innerText());
});

// The standing workspaces and legacy homeApps show in the home workspace's
// Start here boxes (§13), so a save from another field keeps what's stored.
test("a save from the form keeps the standing workspaces and home's apps", async () => {
  await worker.evaluate(() => chrome.storage.sync.set({ settings: { standing: ["mail", "code"], homeApps: ["app-meet"] } }));
  const { page, errors } = await open("src/options.html#workspaces");
  await page.waitForSelector('#workspace-settings fieldset[data-name="mail"] .start-apps input');
  await page.waitForFunction(() => /"app-meet"/.test(document.getElementById("json")?.value ?? ""));
  assert.deepEqual(await page.locator("#standing tbody .standing-name").allInnerTexts(), ["mail", "code"]);
  assert.deepEqual(await page.locator('#workspace-settings fieldset[data-name="mail"] .start-apps input:checked').evaluateAll((l) => l.map((i) => i.dataset.command)), ["app-meet"]);
  await turnTo(page, "dim");
  await page.locator("#dim-strength").fill("30");
  await page.locator("#dim-strength").dispatchEvent("change");
  await page.waitForFunction(async () => (await chrome.storage.sync.get("settings")).settings?.dimStrength === 0.3);
  const { settings } = await worker.evaluate(() => chrome.storage.sync.get("settings"));
  assert.deepEqual([settings.standing, settings.homeApps], [["mail", "code"], ["app-meet"]]);
  assert.deepEqual(errors, []);
  await worker.evaluate(() => chrome.storage.sync.remove("settings"));
  await page.close();
});

// The Workspaces section (§13): the standing list, home first, and a box
// for each app under each workspace's Start here, called by its app's name.
test("the standing workspaces and start apps are edited, saved and kept", async () => {
  const { page, errors } = await open("src/options.html#workspaces");
  await page.waitForSelector('#workspace-settings fieldset[data-name="in"] .start-apps input');
  const names = () => page.locator("#standing tbody .standing-name").allInnerTexts();
  const homeMark = () => page.locator("#standing tbody tr").evaluateAll((l) => l.map((tr) => tr.cells[1].textContent));
  const stored = async () => (await worker.evaluate(() => chrome.storage.sync.get("settings"))).settings;
  assert.deepEqual(await names(), ["in", "re", "oc", "me"]);
  assert.deepEqual(await homeMark(), ["home", "", "", ""]);
  assert.deepEqual(await page.locator('#workspace-settings fieldset[data-name="in"] .start-apps label').allInnerTexts(), ["Google Chat", "Google Calendar", "Google Meet", "YouTube Music", "Secure Shell", "App 6, off", "App 7, off", "App 8, off"]);
  // Added at the end, with Enter.
  await page.locator("#standing-name").fill(" docs ");
  await page.locator("#standing-name").press("Enter");
  await page.waitForFunction(async () => (await chrome.storage.sync.get("settings")).settings?.standing?.length === 5);
  assert.equal(await page.locator("#standing-name").inputValue(), "");
  // Moved first, it's home.
  const row = (i) => page.locator("#standing tbody tr").nth(i);
  await row(1).getByRole("button", { name: "Move up" }).click();
  await page.waitForFunction(async () => (await chrome.storage.sync.get("settings")).settings?.standing?.[0] === "re");
  assert.deepEqual(await homeMark(), ["home", "", "", "", ""]);
  // Renamed via its edit pencil, and taken out.
  await row(2).getByRole("button", { name: "Rename oc" }).click();
  await row(2).locator("input").fill("code");
  await row(2).locator("input").press("Enter");
  await page.waitForFunction(async () => (await chrome.storage.sync.get("settings")).settings?.standing?.includes("code"));
  await row(3).getByRole("button", { name: "Remove" }).click();
  await page.waitForFunction(async () => (await chrome.storage.sync.get("settings")).settings?.standing?.length === 4);
  assert.deepEqual((await stored()).standing, ["re", "in", "code", "docs"]);
  // Start here on home (re): Meet in, Chat out; Chat on code.
  await page.getByLabel("Start Google Meet on re").check();
  await page.getByLabel("Start Google Chat on re").uncheck();
  await page.waitForFunction(async () => JSON.stringify((await chrome.storage.sync.get("settings")).settings?.workspaceSettings?.re?.startApps) === JSON.stringify(["app-calendar", "app-music", "app-meet"]));
  await page.getByLabel("Start Google Chat on code").check();
  await page.waitForFunction(async () => JSON.stringify((await chrome.storage.sync.get("settings")).settings?.workspaceSettings?.code?.startApps) === JSON.stringify(["app-chat"]));
  // A box follows its app's name as it's saved.
  await turnTo(page, "apps-section");
  const meetName = page.locator('#apps tr[data-command="app-meet"] input.name');
  await meetName.fill("Gmail");
  await meetName.dispatchEvent("change");
  await page.waitForFunction(() => [...document.querySelectorAll('#workspace-settings fieldset[data-name="re"] .start-apps label')].some((l) => l.textContent === "Gmail"));
  await turnTo(page, "workspaces");
  assert.equal(await page.getByLabel("Start Gmail on re", { exact: true }).isChecked(), true);

  // Kept across a reload.
  await page.reload();
  await page.waitForSelector('#workspace-settings fieldset[data-name="re"] .start-apps input');
  assert.deepEqual(await names(), ["re", "in", "code", "docs"]);
  assert.deepEqual(await homeMark(), ["home", "", "", ""]);
  assert.deepEqual(await page.locator('#workspace-settings fieldset[data-name="re"] .start-apps input:checked').evaluateAll((l) => l.map((i) => i.dataset.command)), ["app-calendar", "app-meet", "app-music"]);
  assert.deepEqual(await page.locator('#workspace-settings fieldset[data-name="code"] .start-apps input:checked').evaluateAll((l) => l.map((i) => i.dataset.command)), ["app-chat"]);
  assert.deepEqual(errors, []);
  assert.equal(await page.locator("#errors").isHidden(), true, await page.locator("#errors").innerText());
  await worker.evaluate(() => chrome.storage.sync.remove("settings"));
  await page.close();
});

// A name twice, ignoring case, a bad name, or no standing workspace at all
// is refused, naming the setting, and what's stored stays.
test("a standing workspace listed twice is refused, saying why, and isn't saved", async () => {
  const { page, errors } = await open("src/options.html#workspaces");
  await page.waitForSelector("#workspace-settings fieldset");
  const names = () => page.locator("#standing tbody .standing-name").allInnerTexts();
  const stored = async () => (await worker.evaluate(() => chrome.storage.sync.get("settings"))).settings?.standing;
  // Added: refused, and not left in the list.
  await page.locator("#standing-name").fill("RE");
  await page.locator("#standing-name").press("Enter");
  await page.waitForSelector("#errors:not([hidden])");
  assert.equal(await page.locator("#errors").innerText(), 'standing: workspace 5, "RE", is listed already');
  assert.deepEqual(await names(), ["in", "re", "oc", "me"]);
  assert.equal(await page.locator("#standing-name").inputValue(), "RE", "kept to fix");
  // Renamed via its pencil: marked as you type, refused on Enter, Esc cancels.
  const row3 = page.locator("#standing tbody tr").nth(3);
  await row3.getByRole("button", { name: "Rename me" }).click();
  const field = row3.locator("input");
  await field.fill("In");
  assert.equal(await field.getAttribute("aria-invalid"), "true");
  assert.equal(await field.getAttribute("title"), 'workspace 4, "In", is listed already');
  await field.press("Enter");
  await page.waitForFunction(() => /workspace 4, "In", is listed already/.test(document.getElementById("errors").innerText));
  await field.fill('say "hi"');
  await field.press("Enter");
  await page.waitForFunction(() => /can't have quotes/.test(document.getElementById("errors").innerText));
  assert.equal(await stored(), undefined, "nothing saved");
  await field.press("Escape");
  await page.waitForFunction(() => document.getElementById("errors").hidden);
  assert.deepEqual(await names(), ["in", "re", "oc", "me"]);
  // Taking out the last one is refused and put back.
  for (let left = 4; left > 1; left--) {
    await page.locator("#standing tbody tr").first().getByRole("button", { name: "Remove" }).click();
    await page.waitForFunction(async (n) => (await chrome.storage.sync.get("settings")).settings?.standing?.length === n, left - 1);
  }
  await page.locator("#standing tbody tr").first().getByRole("button", { name: "Remove" }).click();
  await page.waitForFunction(() => /standing: must name at least one workspace/.test(document.getElementById("errors").innerText));
  assert.deepEqual(await names(), ["me"]);
  assert.deepEqual(await stored(), ["me"]);
  assert.deepEqual(errors, []);
  await worker.evaluate(() => chrome.storage.sync.remove("settings"));
  await page.close();
});

// Each standing workspace's settings (§6.1, §13): none asks while they're
// unset, and a box changed saves only that workspace's.
test("each standing workspace's asking, start apps and pinned apps are edited, saved and kept", async () => {
  const { page, errors } = await open("src/options.html#workspaces");
  await page.waitForSelector("#workspace-settings fieldset");
  const stored = async () => (await worker.evaluate(() => chrome.storage.sync.get("settings"))).settings?.workspaceSettings;
  assert.deepEqual(await page.locator("#workspace-settings legend").allInnerTexts(), ["in", "re", "oc", "me"]);
  const asks = () => page.locator("#workspace-settings input.ask").evaluateAll((l) => l.map((i) => i.checked));
  assert.deepEqual(await asks(), [false, false, false, false], "none asks by default");
  await page.getByLabel("New windows on re ask for a workspace").check();
  await page.waitForFunction(async () => (await chrome.storage.sync.get("settings")).settings?.workspaceSettings?.re?.askForName === true);
  assert.deepEqual(await stored(), { re: { askForName: true } }, "home doesn't start asking");
  // Claiming YouTube Music on re automatically unchecks it on home's inherited homeApps.
  await page.getByLabel("Start YouTube Music on re").check();
  await page.waitForFunction(async () => JSON.stringify((await chrome.storage.sync.get("settings")).settings?.workspaceSettings?.re?.startApps) === JSON.stringify(["app-music"]));
  assert.equal(await page.getByLabel("Start YouTube Music on in").isChecked(), false);
  await page.getByLabel("Pin Google Chat on in").check();
  await page.getByLabel("Pin Google Calendar on in").check();
  await page.waitForFunction(async () => (await chrome.storage.sync.get("settings")).settings?.workspaceSettings?.in?.pinnedApps?.length === 2);
  await page.getByLabel("New windows on in ask for a workspace").check();
  await page.waitForFunction(async () => (await chrome.storage.sync.get("settings")).settings?.workspaceSettings?.in?.askForName === true);
  await page.getByLabel("New windows on re ask for a workspace").uncheck();
  await page.waitForFunction(async () => (await chrome.storage.sync.get("settings")).settings?.workspaceSettings?.re?.askForName === false);
  assert.deepEqual(await stored(), { in: { pinnedApps: ["app-chat", "app-calendar"], askForName: true }, re: { askForName: false, startApps: ["app-music"] } });
  // Renaming a standing workspace carries its workspaceSettings over to the new name.
  await page.locator("#standing tbody tr").nth(0).getByRole("button", { name: "Rename in" }).click();
  await page.locator("#standing tbody tr").nth(0).locator("input").fill("home");
  await page.locator("#standing tbody tr").nth(0).locator("input").press("Enter");
  await page.waitForSelector('#workspace-settings fieldset[data-name="home"]');
  assert.deepEqual(await stored(), { home: { pinnedApps: ["app-chat", "app-calendar"], askForName: true }, re: { askForName: false, startApps: ["app-music"] } });
  // A standing workspace added gets its own boxes.
  await page.locator("#standing-name").fill("docs");
  await page.locator("#standing-name").press("Enter");
  await page.waitForSelector('#workspace-settings fieldset[data-name="docs"]');

  await page.reload();
  await page.waitForSelector("#workspace-settings fieldset");
  assert.deepEqual(await asks(), [true, false, false, false, false]);
  assert.deepEqual(await page.locator('#workspace-settings fieldset[data-name="home"] .pinned input:checked').evaluateAll((l) => l.map((i) => i.dataset.command)), ["app-chat", "app-calendar"]);
  assert.deepEqual(await page.locator('#workspace-settings fieldset[data-name="re"] .start-apps input:checked').evaluateAll((l) => l.map((i) => i.dataset.command)), ["app-music"]);
  // Rename home back to in so the live Chromium window returns to in for later tests.
  await page.locator("#standing tbody tr").nth(0).getByRole("button", { name: "Rename home" }).click();
  await page.locator("#standing tbody tr").nth(0).locator("input").fill("in");
  await page.locator("#standing tbody tr").nth(0).locator("input").press("Enter");
  await page.waitForSelector('#workspace-settings fieldset[data-name="in"]');
  assert.deepEqual(errors, []);
  assert.equal(await page.locator("#errors").isHidden(), true, await page.locator("#errors").innerText());
  await worker.evaluate(() => chrome.storage.sync.remove("settings"));
  await page.close();
});

test("Rename workspace in the launcher renames the current workspace inline and refuses collisions", async () => {
  await worker.evaluate(() => chrome.storage.sync.remove("settings"));
  const { page, errors } = await open("src/launcher.html?mode=dashboard&scope=workspaces");
  await page.evaluate(() => (window.close = () => {}));
  await page.waitForSelector("#workspaces button");
  // Switch to an ad-hoc workspace first so we test live rename without altering defaults.
  await page.locator("#query").fill("scratch");
  await page.locator("#query").press("Enter");
  await page.waitForFunction(() => document.querySelector("#workspaces button.current")?.textContent === "scratch");

  // Run Rename workspace from Launch search.
  await page.locator('.scopes button[data-scope="launch"]').click();
  await page.locator("#query").fill("rename workspace");
  await page.waitForFunction(() => document.querySelector("#results li .title")?.textContent === "Rename workspace");
  await page.locator("#query").press("Enter");
  assert.equal(await page.locator("#query").inputValue(), "scratch");
  assert.equal(await page.locator("#keys").innerText(), "Enter to rename · Esc to cancel");

  // Colliding name is refused.
  await page.locator("#query").fill("RE");
  await page.waitForFunction(() => document.querySelector('#results li[aria-disabled="true"] .kind')?.textContent === "re already exists");

  // Valid new name renames the workspace and updates the bar.
  await page.locator("#query").fill("notes");
  await page.locator("#query").press("Enter");
  await page.waitForFunction(() => document.querySelector("#workspaces button.current")?.textContent === "notes");
  assert.deepEqual(errors, []);
  // Switch back to home so later tests start clean.
  await page.locator("#workspaces button", { hasText: /^in$/ }).click();
  await page.waitForFunction(() => document.querySelector("#workspaces button.current")?.textContent === "in");
  await page.close();
});

test("Start at login keeps this Chromebook's websites, in order", async () => {
  const { page, errors } = await open("src/options.html#startup-section");
  await page.waitForSelector("#startup-form");
  const add = async (site) => {
    await page.locator("#startup-site").fill(site);
    await page.locator("#startup-form button").click();
  };
  const stored = () => worker.evaluate(async () => (await chrome.storage.local.get("settings")).settings?.startup);
  await add("https://mail.google.com");
  await add("https://chat.google.com/");
  await page.waitForFunction(() => document.querySelectorAll("#startup li").length === 2);
  assert.deepEqual(await stored(), ["https://mail.google.com/", "https://chat.google.com/"]);
  await page.locator('[aria-label="Move https://chat.google.com/ up"]').click();
  await page.waitForFunction(async () => (await chrome.storage.local.get("settings")).settings?.startup?.[0] === "https://chat.google.com/");
  // One listed already is refused, and the list stays as it was.
  await add("https://mail.google.com/");
  await page.waitForSelector("#errors:not([hidden])");
  assert.match(await page.locator("#errors").innerText(), /listed already/);
  assert.equal(await page.locator("#startup li").count(), 2);
  // A removal refused because another of this Chromebook's fields is bad
  // is put back, so fixing that field later doesn't save it unseen.
  await turnTo(page, "mouse");
  await page.locator("#wheel-step").fill("5000");
  await turnTo(page, "startup-section");
  await page.locator('[aria-label="Don\'t open https://mail.google.com/ at login"]').click();
  await page.waitForFunction(() => /wheelStep/.test(document.getElementById("errors").innerText));
  assert.equal(await page.locator("#startup li").count(), 2, "the list shows what's saved");
  await turnTo(page, "mouse");
  await page.locator("#wheel-step").fill("");
  await page.locator("#wheel-step").dispatchEvent("change");
  await page.waitForFunction(() => document.getElementById("errors").hidden);
  await turnTo(page, "startup-section");
  assert.deepEqual(await stored(), ["https://chat.google.com/", "https://mail.google.com/"]);
  await page.locator('[aria-label="Don\'t open https://mail.google.com/ at login"]').click();
  await page.waitForFunction(async () => (await chrome.storage.local.get("settings")).settings?.startup?.length === 1);
  assert.deepEqual(errors, []);
  await worker.evaluate(() => chrome.storage.local.remove("settings"));
});

test("the settings open pages in their own window", async () => {
  const page = await context.newPage();
  await page.addInitScript(() => {
    window.opened = [];
    chrome.tabs.create = async (props) => window.opened.push(props);
  });
  await page.goto(base + "src/options.html#setup-section");
  await page.waitForSelector("#setup li button");
  await page.locator("#setup li button").first().click();
  await turnTo(page, "keys-section");
  await page.locator("#open-shortcuts").click();
  await page.waitForFunction(() => window.opened.length === 2);
  const here = await page.evaluate(async () => (await chrome.windows.getCurrent()).id);
  for (const o of await page.evaluate(() => window.opened)) assert.equal(o.windowId, here, o.url);
});

test("turning off Gmail, Chat and Calendar takes them out of the list", async () => {
  // As with all sites allowed for dimming, which keeps their access: Chrome
  // grants only from a real click, so the page's view of it is faked.
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.addInitScript(() => {
    chrome.permissions.contains = async () => true;
    chrome.permissions.remove = async () => true;
  });
  await page.goto(base + "src/options.html#extras");
  await page.waitForFunction(() => document.querySelectorAll("#permissions li button")[1]?.textContent === "Turn off");
  await page.locator("#permissions li button").nth(1).click();
  await page.waitForFunction(async () => (await chrome.storage.sync.get("settings")).settings?.watched?.length === 0);
  await page.waitForFunction(() => document.querySelectorAll("#permissions li button")[1]?.textContent === "Allow");
  assert.deepEqual(errors, []);
  await worker.evaluate(() => chrome.storage.sync.remove("settings"));
});

for (const mode of ["home", "dashboard"]) {
  test(`the ${mode} page renders the bar, clocks and launcher`, async () => {
    const { page, errors } = await open(`src/launcher.html?mode=${mode}`);
    await page.waitForSelector("#clocks li");
    assert.ok(await page.locator("#query").isVisible(), "no launcher");
    if (mode === "dashboard") await page.locator("#clocks").click();
    await page.waitForSelector(".calendar .days");
    const month = await page.locator(".calendar .month strong").innerText();
    await page.locator('[aria-label="Next month"]').click();
    assert.notEqual(await page.locator(".calendar .month strong").innerText(), month, "the calendar didn't step");
    assert.deepEqual(errors, []);
  });
}

// With the setting, the bar sits along the bottom (§8.1): the options
// Bar page's Position row moves it at once on an open home page, with the launcher
// above it, the clocks' panel above that, and the best result next to the
// field, so Up goes on to the next.
test("the Bar setting puts the bar along the bottom, live, with the launcher above it", async () => {
  const { page, errors } = await open("src/launcher.html?mode=home");
  const settings = await open("src/options.html");
  try {
    await page.waitForSelector("#clocks li");
    await page.waitForSelector("#results li");
    const box = (selector) => page.locator(selector).first().evaluate((e) => e.getBoundingClientRect().toJSON());
    assert.equal((await box(".bar")).top, 0, "the bar starts on top");

    await settings.page.waitForSelector("#sidebar button");
    await turnTo(settings.page, "bar");
    assert.equal(await settings.page.locator("#bar-position").inputValue(), "top");
    assert.deepEqual(await settings.page.locator("#bar-position option").allInnerTexts(), ["Top", "Bottom"]);
    await settings.page.locator("#bar-position").selectOption("bottom");
    await settings.page.waitForFunction(async () => (await chrome.storage.sync.get("settings")).settings?.barPosition === "bottom");

    await page.waitForFunction(() => document.body.classList.contains("bar-bottom"));
    const height = await page.evaluate(() => innerHeight);
    const bar = await box(".bar");
    assert.equal(bar.bottom, height, "the bar isn't along the bottom");
    const launcher = await box(".launcher");
    assert.ok(launcher.bottom <= bar.top, `the launcher (${launcher.bottom}) isn't above the bar (${bar.top})`);
    const detail = await box("#clock-detail");
    assert.ok(detail.bottom <= launcher.top, `the clocks' panel (${detail.bottom}) isn't above the launcher (${launcher.top})`);
    const query = await box("#query");
    const results = await box("#results");
    assert.ok(results.bottom <= query.top, "the results aren't above the field");
    const best = await box("#results li:nth-child(1)");
    const next = await box("#results li:nth-child(2)");
    assert.ok(next.bottom <= best.top, "the best result isn't next to the field");
    assert.ok((await box(".scopes")).top >= query.bottom, "the scopes aren't under the field");
    assert.ok((await box(".hint")).bottom <= (await box("main")).top, "the footer isn't on top");
    await page.locator("#query").focus();
    await page.keyboard.press("ArrowUp");
    assert.equal(await page.locator('#results li[aria-selected="true"]').evaluate((li) => [...li.parentNode.children].indexOf(li)), 1);

    // A page opened later draws it there too.
    const again = await open("src/launcher.html?mode=dashboard");
    await again.page.waitForSelector("#clocks li");
    assert.equal(await again.page.evaluate(() => document.body.classList.contains("bar-bottom")), true);
    assert.deepEqual(again.errors, []);
    await again.page.close();

    await settings.page.locator("#bar-position").selectOption("top");
    await page.waitForFunction(() => !document.body.classList.contains("bar-bottom"));
    assert.equal((await box(".bar")).top, 0, "the bar isn't back on top");
    assert.deepEqual(errors, []);
    assert.deepEqual(settings.errors, []);
  } finally {
    await worker.evaluate(() => chrome.storage.sync.remove("settings"));
    await page.close();
    await settings.page.close();
  }
});

// The Bar page's Layout (§8.1): moving the workspaces into the center puts
// them on the bar's true middle at once, and turning the name off hides it.
test("the Bar page's Layout centers the workspaces and hides the name, live", async () => {
  const { page, errors } = await open("src/launcher.html?mode=home");
  const settings = await open("src/options.html");
  try {
    await page.waitForSelector("#clocks li");
    await page.waitForSelector("#workspaces button");
    await settings.page.waitForSelector("#sidebar button");
    await turnTo(settings.page, "bar");
    const rows = settings.page.locator("#bar-layout tbody tr");
    assert.deepEqual(await rows.locator("td:first-child").allInnerTexts(), ["Logo", "Workspaces", "Workspace name", "Keep awake", "Clocks"]);
    await settings.page.getByRole("button", { name: "Move Workspaces down" }).click();
    // Two shown center items (workspaces and title): workspaces stays right-
    // aligned from the bar's middle regardless of how long (or empty) the title is.
    await page.waitForFunction(() => document.getElementById("bar").classList.contains("center-split"));
    const workspacesRight = () =>
      page.evaluate(() => {
        const nav = document.getElementById("workspaces").getBoundingClientRect();
        const bar = document.getElementById("bar").getBoundingClientRect();
        return { right: nav.right, mid: bar.left + bar.width / 2 };
      });
    const withShortTitle = await workspacesRight();
    assert.ok(Math.abs(withShortTitle.mid - 4 - withShortTitle.right) <= 1, `workspaces (${withShortTitle.right}) should end 4px before bar middle (${withShortTitle.mid})`);
    await page.evaluate(() => {
      document.getElementById("title").textContent = "a much longer workspace title that would otherwise shift the center";
    });
    const withLongTitle = await workspacesRight();
    assert.ok(Math.abs(withLongTitle.right - withShortTitle.right) <= 0.5, `workspaces shifted with long title: ${withShortTitle.right} -> ${withLongTitle.right}`);
    await page.evaluate(() => {
      document.getElementById("title").textContent = "";
    });
    const withEmptyTitle = await workspacesRight();
    assert.ok(Math.abs(withEmptyTitle.right - withShortTitle.right) <= 0.5, `workspaces shifted with empty title: ${withShortTitle.right} -> ${withEmptyTitle.right}`);
    // Even split on a narrow viewport: workspaces still clears keep awake.
    await page.setViewportSize({ width: 560, height: 700 });
    const [splitWsRight, splitCupLeft] = await page.evaluate(() => [
      document.getElementById("workspaces").getBoundingClientRect().right,
      document.getElementById("keep-awake").getBoundingClientRect().left,
    ]);
    assert.ok(splitWsRight <= splitCupLeft, `split workspaces (to ${splitWsRight}) run into keep awake (from ${splitCupLeft})`);
    // Four centered items ([workspaces, title] in left half, [keep-awake, clocks]
    // in right half): workspaces keeps its minimum width and clears the logo even
    // on a narrow viewport with a long title.
    await worker.evaluate(async () => {
      const { settings: cur } = await chrome.storage.sync.get("settings");
      await chrome.storage.sync.set({
        settings: {
          ...cur,
          barLayout: [
            { id: "logo", zone: "left", shown: true },
            { id: "workspaces", zone: "center", shown: true },
            { id: "title", zone: "center", shown: true },
            { id: "icons", zone: "center", shown: true },
            { id: "clocks", zone: "center", shown: true },
          ],
        },
      });
    });
    await page.waitForFunction(() => document.getElementById("clocks").closest("[data-zone]")?.dataset.zone === "center");
    await page.evaluate(() => {
      document.getElementById("title").textContent = "a very long workspace title sharing the left half with workspaces";
    });
    const [logoRight, fourWsLeft] = await page.evaluate(() => [
      document.getElementById("logo").getBoundingClientRect().right,
      document.getElementById("workspaces").getBoundingClientRect().left,
    ]);
    assert.ok(logoRight <= fourWsLeft, `workspaces (from ${fourWsLeft}) ran into logo (to ${logoRight}) in 4-item split`);
    // Restore the 2-item layout before continuing the interactive clicks below.
    await worker.evaluate(async () => {
      const { settings: cur } = await chrome.storage.sync.get("settings");
      await chrome.storage.sync.set({
        settings: {
          ...cur,
          barLayout: [
            { id: "logo", zone: "left", shown: true },
            { id: "workspaces", zone: "center", shown: true },
            { id: "title", zone: "center", shown: true },
            { id: "icons", zone: "right", shown: true },
            { id: "clocks", zone: "right", shown: true },
          ],
        },
      });
    });
    await page.waitForFunction(() => document.getElementById("clocks").closest("[data-zone]")?.dataset.zone === "right");
    await page.setViewportSize({ width: 1280, height: 720 });

    await settings.page.getByRole("checkbox", { name: "Show Workspace name" }).uncheck();
    await settings.page.waitForFunction(async () => (await chrome.storage.sync.get("settings")).settings?.barLayout?.some((e) => e.id === "title" && !e.shown));
    assert.deepEqual(await rows.locator("td:nth-child(2)").allInnerTexts(), ["Left", "Center", "Center", "Right", "Right"]);

    await page.waitForFunction(() => document.getElementById("title").hidden);
    assert.equal(await page.evaluate(() => document.getElementById("bar").classList.contains("center-split")), false);
    const middle = await page.evaluate(() => {
      const nav = document.getElementById("workspaces").getBoundingClientRect();
      const bar = document.getElementById("bar").getBoundingClientRect();
      return [nav.left + nav.width / 2, bar.left + bar.width / 2];
    });
    assert.ok(Math.abs(middle[0] - middle[1]) <= 1, `the workspaces (${middle[0]}) aren't on the bar's middle (${middle[1]})`);
    // Too narrow for the clocks in their half: the workspaces move over
    // rather than run under them. 600px fits the widest clocks.
    await page.setViewportSize({ width: 600, height: 700 });
    const [wsRight, cupLeft] = await page.evaluate(() => [
      document.getElementById("workspaces").getBoundingClientRect().right,
      document.getElementById("keep-awake").getBoundingClientRect().left,
    ]);
    assert.ok(wsRight <= cupLeft, `the workspaces (to ${wsRight}) run into keep awake (from ${cupLeft})`);
    // The clocks are an item of their own: up past keep awake, and up again
    // into the center, while keep awake stays right.
    await settings.page.getByRole("button", { name: "Move Clocks up" }).click();
    await settings.page.getByRole("button", { name: "Move Clocks up" }).click();
    await page.waitForFunction(() => document.getElementById("clocks").closest("[data-zone]")?.dataset.zone === "center");
    assert.equal(await page.evaluate(() => document.getElementById("keep-awake").closest("[data-zone]").dataset.zone), "right");
    assert.deepEqual(errors, []);
    assert.deepEqual(settings.errors, []);
  } finally {
    await worker.evaluate(() => chrome.storage.sync.remove("settings"));
    await page.close();
    await settings.page.close();
  }
});

// The Bar page's colors (§8.1): a dark background colors the bar in dark
// mode at once, one the text can't be read on is refused, and Default
// takes it out.
test("the Bar page's Dark background colors the bar, live, and refuses one too light", async () => {
  const { page, errors } = await open("src/launcher.html?mode=home");
  const settings = await open("src/options.html");
  try {
    await page.emulateMedia({ colorScheme: "dark" });
    await page.waitForSelector("#clocks li");
    await settings.page.waitForSelector("#sidebar button");
    await turnTo(settings.page, "bar");
    const bar = () => page.evaluate(() => getComputedStyle(document.getElementById("bar")).backgroundColor);
    const before = await bar();
    await settings.page.locator("#bar-dark").fill("#13303a");
    await settings.page.waitForFunction(async () => (await chrome.storage.sync.get("settings")).settings?.darkBarColor === "#13303a");
    await page.waitForFunction(() => getComputedStyle(document.getElementById("bar")).backgroundColor === "rgb(19, 48, 58)");

    await settings.page.locator("#bar-dark").fill("#ffffff");
    await settings.page.waitForFunction(() => document.body.textContent.includes("darkBarColor: is too light"));
    assert.equal(await settings.page.locator("#bar-dark").inputValue(), "#13303a", "the swatch goes back");

    await settings.page.locator("#bar-dark-default").click();
    await page.waitForFunction((was) => getComputedStyle(document.getElementById("bar")).backgroundColor === was, before);
    assert.deepEqual(errors, []);
  } finally {
    await worker.evaluate(() => chrome.storage.sync.remove("settings"));
    await page.close();
    await settings.page.close();
  }
});

// The overview (§6.5) groups the windows by workspace, the one showing
// first; typing filters, and Esc closes it. Without all-sites access it
// says why there are no pictures.
test("the overview shows the workspace you're on, filters as you type, and closes on Esc", async () => {
  const { page, errors } = await open("src/overview.html");
  await page.waitForSelector(".group.current .header");
  await page.evaluate(() => {
    window.closes = 0;
    window.close = () => window.closes++;
  });
  const { state } = await worker.evaluate(() => chrome.storage.local.get("state"));
  assert.equal(await page.locator(".group.current .header").innerText(), state.current);
  assert.match(await page.locator("#notes").innerText(), /No pictures: they need the dim's access/);
  await page.keyboard.type("zzqqxx");
  await page.waitForSelector("text=No windows match");
  assert.equal(await page.locator("#filter").innerText(), "zzqqxx");
  for (let i = 0; i < 6; i++) await page.keyboard.press("Backspace");
  await page.waitForSelector(".group.current .header");
  await page.keyboard.press("Escape");
  assert.equal(await page.evaluate(() => window.closes), 1);
  assert.deepEqual(errors, []);
  await page.close();
});

// A window's picture is kept small (§6.5): shrinking runs where the worker
// would run it, with no DOM, only OffscreenCanvas.
test("a picture is shrunk to a card's width", async () => {
  const { page, errors } = await open("src/overview.html");
  await page.waitForSelector(".group.current .header");
  const size = await page.evaluate(async () => {
    const { shrink, PICTURE_WIDTH } = await import("./pictures.js");
    const canvas = document.createElement("canvas");
    canvas.width = 1920;
    canvas.height = 1080;
    canvas.getContext("2d").fillRect(0, 0, 960, 540);
    const small = await shrink(canvas.toDataURL("image/jpeg"));
    const img = new Image();
    img.src = small;
    await img.decode();
    return { width: img.naturalWidth, height: img.naturalHeight, max: PICTURE_WIDTH, jpeg: small.startsWith("data:image/jpeg;base64,") };
  });
  assert.deepEqual(size, { width: size.max, height: 270, max: 480, jpeg: true });
  assert.deepEqual(errors, []);
  await page.close();
});

// The bar names the workspaces in bar order, the standing ones before
// they're made, and a click shows one by name (§6.1).
test("the bar lists the workspaces by name, and a click shows one", async () => {
  const { page, errors } = await open("src/launcher.html?mode=home");
  await page.waitForSelector("#workspaces button");
  assert.deepEqual(await page.locator("#workspaces button").allInnerTexts(), ["in", "re", "oc", "me"]);
  await page.locator("#workspaces button", { hasText: "oc" }).click();
  // This tab is no display's home page, so the stored view says where it went.
  await page.waitForFunction(async () => {
    const { view } = await chrome.storage.local.get("view");
    return Object.values(view?.displays ?? {}).some((d) => d.workspace === "oc");
  });
  assert.deepEqual(errors, []);
  await page.close();
});

test("an urgent workspace keeps its chip fill and shows an inline amber dot", async () => {
  const { page, errors } = await open("src/launcher.html?mode=dashboard");
  await page.waitForSelector("#workspaces button");
  const { view: saved } = await worker.evaluate(() => chrome.storage.local.get("view"));
  // The worker writes its own view after any step, which would put back the
  // one the test writes: it keeps its view to itself until the test ends.
  await worker.evaluate(() => {
    const area = chrome.storage.local;
    const set = area.set.bind(area);
    globalThis.smokeSet = set;
    area.set = (items, ...rest) => {
      const { view, ...others } = items;
      return Object.keys(others).length || view === undefined ? set(others, ...rest) : Promise.resolve();
    };
  });
  try {
    await worker.evaluate((v) => globalThis.smokeSet({ view: v }), {
      ...saved,
      focusedDisplay: "0",
      bar: ["in", "re", "oc", "me", "work"],
      counts: { in: 1, re: 1, oc: 0, me: 1, work: 1 },
      urgent: ["oc", "me", "work"],
      displays: { 0: { workspace: "work", mode: "tall" } },
    });
    await page.waitForSelector("#workspaces button.urgent .urgent-dot");
    const info = await page.evaluate(() => {
      const chip = (name) => [...document.querySelectorAll("#workspaces button")].find((b) => b.textContent === name);
      const read = (name) => {
        const b = chip(name);
        const s = getComputedStyle(b);
        const br = b.getBoundingClientRect();
        const dot = b.querySelector(".urgent-dot");
        const ds = dot ? getComputedStyle(dot) : null;
        const dr = dot ? dot.getBoundingClientRect() : null;
        const range = document.createRange();
        range.selectNodeContents(b.firstChild);
        const tr = range.getBoundingClientRect();
        return {
          bg: s.backgroundColor,
          color: s.color,
          fits: tr.left >= br.left && tr.right <= br.right && (!dr || (tr.right < dr.left && dr.right <= br.right)),
          dot: ds ? { w: ds.width, h: ds.height, bg: ds.backgroundColor } : null,
        };
      };
      const probe = document.createElement("span");
      probe.style.background = "var(--urgent)";
      probe.style.color = "var(--accent)";
      document.body.append(probe);
      const ps = getComputedStyle(probe);
      const colors = { urgent: ps.backgroundColor, accent: ps.color };
      probe.remove();
      return { in: read("in"), oc: read("oc"), me: read("me"), work: read("work"), colors };
    });
    assert.equal(info.me.bg, info.in.bg, "occupied urgent chip keeps occupied fill");
    assert.equal(info.oc.bg, info.in.bg, "empty urgent chip lifts to occupied fill");
    assert.equal(info.work.bg, info.colors.accent, "current urgent chip keeps accent fill");
    for (const name of ["oc", "me", "work"]) {
      assert.deepEqual(info[name].dot, { w: "6px", h: "6px", bg: info.colors.urgent }, `${name} shows 6px amber dot`);
      assert.equal(info[name].fits, true, `${name} fits its full name and dot inside the chip`);
    }
    assert.equal(info.in.dot, null, "non-urgent chip has no dot");
    assert.deepEqual(errors, []);
  } finally {
    await worker.evaluate((v) => {
      chrome.storage.local.set = globalThis.smokeSet;
      delete globalThis.smokeSet;
      return chrome.storage.local.set({ view: v });
    }, saved);
    await page.close();
  }
});

// Every point of the bar's logo, chips and clocks, top to bottom, reaches
// one of them: none lands on the bar between or around them.
test("a click anywhere on the bar's logo, chips or clocks reaches one", async () => {
  const { page, errors } = await open("src/launcher.html?mode=dashboard");
  await page.waitForSelector("#clocks li");
  await page.waitForSelector("#workspaces button");
  const dead = await page.evaluate(() => {
    const chips = document.querySelectorAll("#workspaces button");
    const clocks = document.getElementById("clocks");
    const bar = document.querySelector(".bar").getBoundingClientRect();
    const spans = [
      [bar.left, chips[chips.length - 1].getBoundingClientRect().right, (e) => e.closest("#logo, #workspaces button")],
      [clocks.getBoundingClientRect().left, bar.right, (e) => e.closest("#clocks")],
    ];
    const out = [];
    for (const [from, to, owner] of spans) {
      for (let x = Math.ceil(from); x < to; x++) {
        for (const y of [bar.top, (bar.top + bar.bottom) / 2, bar.bottom - 1]) {
          const e = document.elementFromPoint(x, y);
          if (!e || !owner(e)) out.push(`${x},${y}`);
        }
      }
    }
    // The scope chips meet, too.
    const [launch, tabs] = document.querySelectorAll(".scopes button");
    const y = (launch.getBoundingClientRect().top + launch.getBoundingClientRect().bottom) / 2;
    for (let x = Math.ceil(launch.getBoundingClientRect().left); x < tabs.getBoundingClientRect().right; x++) {
      if (!document.elementFromPoint(x, y)?.closest(".scopes button")) out.push(`scopes ${x},${y}`);
    }
    return out;
  });
  assert.deepEqual(dead.slice(0, 10), [], `${dead.length} dead points`);
  // Under the pointer, even at the bar's corner outside the logo itself,
  // the logo shows hovered, lit only over its own cell, and still takes
  // the click there.
  await page.mouse.move(0, 0);
  const first = await page.evaluate(() => {
    const logo = document.getElementById("logo");
    const shown = getComputedStyle(logo, "::after");
    return {
      background: shown.backgroundColor,
      top: shown.top,
      left: shown.left,
      corner: document.elementFromPoint(0, 0)?.closest("#logo") === logo,
    };
  });
  assert.notEqual(first.background, "rgba(0, 0, 0, 0)", "no hover shown");
  assert.deepEqual([first.top, first.left], ["-5px", "-4px"], "its own cell, not out to the bar's edge");
  assert.ok(first.corner, "hovering rounds the shape but loses no clicks");
  // Above the clocks' line of text, in their target.
  const row = await page.locator("#clocks").boundingBox();
  await page.mouse.move(row.x + row.width / 2, 1);
  const clocks = await page.evaluate(() => getComputedStyle(document.getElementById("clocks"), "::after").backgroundColor);
  assert.notEqual(clocks, "rgba(0, 0, 0, 0)", "the clocks row shows as one");
  const [right, first0] = await page.evaluate(() => [
    getComputedStyle(document.getElementById("clocks"), "::after").right,
    getComputedStyle(document.querySelector("#workspaces button"), "::after").left,
  ]);
  assert.equal(right, "-4px", "the clocks light up to their own cell, not the bar's edge");
  assert.equal(first0, "-3px", "the first chip after the logo lights only its cell");
  assert.deepEqual(errors, []);
});

// Search+W's name prompt (§6.1): the dashboard on its Workspaces scope,
// where Enter on a new name makes it and shows it.
test("the Workspaces scope lists the workspaces, and Enter on a new name shows it", async () => {
  const { page, errors } = await open("src/launcher.html?mode=dashboard&scope=workspaces");
  await page.evaluate(() => (window.close = () => {}));
  await page.waitForSelector("#workspaces button");
  assert.equal(await page.locator('.scopes [aria-selected="true"]').innerText(), "Workspaces");
  await page.waitForFunction(() => document.querySelectorAll("#results li").length >= 4);
  assert.deepEqual((await page.locator("#results .title").allInnerTexts()).slice(0, 4), ["in", "re", "oc", "me"]);
  assert.match(await page.locator("#results li").first().locator(".kind").innerText(), /^home · /);
  assert.equal(await page.locator("#query").getAttribute("placeholder"), "Go to the workspace named");
  await page.locator("#query").fill("notes");
  assert.deepEqual(await page.locator('#results li[aria-selected="true"] .title').allInnerTexts(), ["notes"]);
  assert.equal(await page.locator('#results li[aria-selected="true"] .kind').innerText(), "new workspace");
  await page.locator("#query").press("Enter");
  await page.waitForFunction(() => [...document.querySelectorAll("#workspaces button")].some((b) => b.textContent === "notes"));
  // Tab steps on to Attention, then Actions, every action and command, then
  // round to Launch.
  await page.locator("#query").fill("");
  await page.locator("#query").press("Tab");
  assert.equal(await page.locator('.scopes [aria-selected="true"]').innerText(), "Attention");
  await page.locator("#query").press("Tab");
  assert.equal(await page.locator('.scopes [aria-selected="true"]').innerText(), "Actions");
  const acts = await page.locator("#results .title").allInnerTexts();
  assert.deepEqual(acts.slice(0, 5), ["Keep awake", "Rename workspace", "Dim inactive windows", "Report a bug", "Reload tide"]);
  assert.ok(acts.length > 20, `every command too, not the best eight: ${acts.length}`);
  await page.locator("#query").press("Tab");
  assert.equal(await page.locator('.scopes [aria-selected="true"]').innerText(), "Launch");
  // Back home, so the next tests see the standing workspaces alone.
  await page.locator("#workspaces button", { hasText: /^in$/ }).click();
  await page.waitForFunction(() => ![...document.querySelectorAll("#workspaces button")].some((b) => b.textContent === "notes"));
  assert.deepEqual(errors, []);
  await page.close();
});

// Search+A's list (§10.3): the dashboard on its Attention scope, empty
// until a window wants attention, then listing it; Enter goes there and
// clears its mark.
test("the Attention scope says when nothing wants attention, and lists a marked window", async () => {
  const { page, errors } = await open("src/launcher.html?mode=dashboard&scope=attention");
  await page.evaluate(() => (window.close = () => {}));
  await page.waitForSelector("#workspaces button");
  assert.equal(await page.locator('.scopes [aria-selected="true"]').innerText(), "Attention");
  assert.deepEqual(await page.locator(".scopes button:visible").allInnerTexts(), ["Launch", "Tabs", "Workspaces", "Attention", "Actions"]);
  assert.equal(await page.locator("#query").getAttribute("placeholder"), "Go to a window that wants attention");
  await page.waitForSelector("#results li.empty");
  assert.deepEqual(await page.locator("#results li").allInnerTexts(), ["No window wants attention"]);
  assert.equal(await page.locator("#keys").innerText(), "Enter to go there · ↑ ↓ to choose · Tab to switch to Actions · Esc to clear or close");
  // A mark on this page's own window, as a rising unread count makes.
  const id = await page.evaluate(async () => {
    const { id } = await chrome.windows.getCurrent();
    const { state } = await chrome.storage.local.get("state");
    await chrome.storage.local.set({ state: { ...state, marks: [id] } });
    return id;
  });
  await page.waitForSelector("#results li[role=option]");
  assert.match(await page.locator("#results li .kind").innerText(), /^window on /);
  await page.locator("#query").press("Enter");
  await page.waitForFunction(async (w) => !(await chrome.storage.local.get("state")).state.marks.includes(w), id);
  assert.deepEqual(errors, []);
  await page.close();
});

// Another host's copy of the page, such as tide for macOS's, may give no
// marks: it has no Attention chip, and Search+A's address opens on Launch.
test("without marks to list, there's no Attention scope", async () => {
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.addInitScript(() => {
    const get = chrome.storage.local.get.bind(chrome.storage.local);
    chrome.storage.local.get = async (keys) => {
      const got = await get(keys);
      if (got.state) delete got.state.marks;
      return got;
    };
  });
  await page.goto(base + "src/launcher.html?mode=dashboard&scope=attention");
  await page.waitForSelector("#workspaces button");
  await page.waitForFunction(() => document.querySelector('.scopes [aria-selected="true"]')?.textContent === "Launch");
  assert.deepEqual(await page.locator(".scopes button:visible").allInnerTexts(), ["Launch", "Tabs", "Workspaces", "Actions"]);
  assert.deepEqual(errors, []);
  await page.close();
});

// Search+Shift+W's prompt keeps to Workspaces, and offers home.
test("the move prompt keeps to Workspaces and offers home", async () => {
  const { page, errors } = await open("src/launcher.html?mode=dashboard&scope=workspaces&move=1");
  await page.waitForSelector("#workspaces button");
  assert.deepEqual(await page.locator(".scopes button:visible").allInnerTexts(), ["Workspaces"]);
  assert.equal(await page.locator("#query").getAttribute("placeholder"), "Move this window to the workspace named");
  await page.waitForFunction(() => document.querySelectorAll("#results li").length >= 4);
  assert.deepEqual((await page.locator("#results .title").allInnerTexts()).slice(0, 4), ["in", "re", "oc", "me"]);
  await page.locator("#query").fill("IN");
  assert.deepEqual(await page.locator("#results li .title").first().innerText(), "in");
  assert.equal(await page.locator("#results li").first().getAttribute("aria-disabled"), null);
  await page.locator("#query").press("Tab");
  assert.equal(await page.locator('.scopes [aria-selected="true"]').innerText(), "Workspaces");
  assert.equal(await page.locator("#keys").innerText(), "Enter to move the window there · ↑ ↓ to choose · Esc to clear or close");
  assert.deepEqual(errors, []);
  await page.close();
});

// A new window's prompt (§6.1) starts with its short name, selected, and
// offers home.
test("a new window's prompt starts with its name selected, and Esc leaves at once", async () => {
  const { page, errors } = await open("src/launcher.html?mode=dashboard&scope=workspaces&move=1&name=Caf%C3%A9%26co");
  await page.evaluate(() => {
    window.shut = false;
    window.close = () => (window.shut = true);
  });
  await page.waitForSelector("#workspaces button");
  assert.equal(await page.locator("#query").inputValue(), "Café&co");
  assert.deepEqual(await page.locator("#query").evaluate((q) => [q.selectionStart, q.selectionEnd]), [0, 7], "selected");
  assert.deepEqual(await page.locator('#results li[aria-selected="true"] .title').allInnerTexts(), ["Café&co"]);
  assert.equal(await page.locator('#results li[aria-selected="true"] .kind').innerText(), "new workspace");
  // Untouched, it filters nothing: every workspace follows it.
  await page.waitForFunction(() => document.querySelectorAll("#results li").length >= 5);
  assert.deepEqual((await page.locator("#results .title").allInnerTexts()).slice(0, 5), ["Café&co", "in", "re", "oc", "me"]);
  // Typing replaces it; with it gone, home is listed.
  await page.locator("#query").press("Backspace");
  await page.waitForFunction(() => document.querySelectorAll("#results li").length >= 4);
  assert.deepEqual((await page.locator("#results .title").allInnerTexts()).slice(0, 4), ["in", "re", "oc", "me"]);
  await page.locator("#query").pressSequentially("ab");
  await page.locator("#query").press("Escape");
  assert.equal(await page.locator("#query").inputValue(), "", "Esc clears what you typed first");
  assert.equal(await page.evaluate(() => window.shut), false);
  // The name it started with isn't typing: Esc leaves at once.
  await page.locator("#query").fill("Café&co");
  await page.locator("#query").press("Escape");
  assert.equal(await page.evaluate(() => window.shut), true);
  assert.deepEqual(errors, []);
  await page.close();
});

test("the bar's cup turns keep awake on and off, and says which", async () => {
  const { page, errors } = await open("src/launcher.html?mode=dashboard");
  const cup = page.locator("#keep-awake");
  await page.waitForSelector("#clocks li");
  assert.equal(await cup.getAttribute("aria-pressed"), "false");
  assert.equal(await cup.getAttribute("title"), "Not keeping awake");
  await cup.click();
  await page.waitForFunction(() => document.getElementById("keep-awake").getAttribute("aria-pressed") === "true");
  assert.equal(await cup.getAttribute("title"), "Keeping awake");
  assert.equal(await worker.evaluate(async () => (await chrome.storage.session.get("keepAwake")).keepAwake), true);
  // Its target meets the clocks', so the gap between them is no dead click.
  const gap = await page.evaluate(() => {
    const c = document.getElementById("keep-awake").getBoundingClientRect();
    const k = document.getElementById("clocks").getBoundingClientRect();
    const out = [];
    for (let x = Math.ceil(c.right); x < k.left; x++) {
      const e = document.elementFromPoint(x, (c.top + c.bottom) / 2);
      if (!e?.closest("#keep-awake, #clocks")) out.push(x);
    }
    return out;
  });
  assert.deepEqual(gap, [], "dead points between the cup and the clocks");
  await cup.click();
  await page.waitForFunction(() => document.getElementById("keep-awake").getAttribute("aria-pressed") === "false");
  assert.deepEqual(errors, []);
});

test("the logo closes the dashboard, and takes home's launcher back to Launch", async () => {
  const { page, errors } = await open("src/launcher.html?mode=dashboard");
  await page.waitForSelector("#clocks li");
  await page.evaluate(() => {
    window.closes = 0;
    window.close = () => window.closes++;
  });
  await page.locator("#logo").click();
  assert.equal(await page.evaluate(() => window.closes), 1);
  const home = await open("src/launcher.html?mode=home");
  await home.page.waitForSelector("#clocks li");
  await home.page.locator('.scopes [data-scope="tabs"]').click();
  await home.page.locator("#query").fill("x");
  await home.page.locator("#logo").click();
  assert.equal(await home.page.locator('.scopes [aria-selected="true"]').innerText(), "Launch");
  assert.equal(await home.page.locator("#query").inputValue(), "");
  assert.ok(await home.page.evaluate(() => document.activeElement?.id === "query"), "ready to type");
  assert.deepEqual([...errors, ...home.errors], []);
});

test("the footer names only the keys that work in each scope", async () => {
  const { page, errors } = await open("src/launcher.html?mode=dashboard");
  await page.waitForSelector("#results li");
  assert.equal(await page.locator("#keys").innerText(), "Enter to run · ↑ ↓ to choose · Tab to switch to Tabs · Esc to clear or close");
  await page.locator('.scopes [data-scope="tabs"]').click();
  assert.equal(await page.locator("#keys").innerText(), "Enter to allow tab search · Tab to switch to Workspaces · Esc to clear or close");
  assert.deepEqual(errors, []);
});

test("without tab access, the dashboard opens on Launch and offers tab search", async () => {
  const { page, errors } = await open("src/launcher.html?mode=dashboard");
  await page.waitForSelector("#results li");
  assert.equal(await page.locator('.scopes [aria-selected="true"]').innerText(), "Launch");
  await page.locator('.scopes [data-scope="tabs"]').click();
  assert.deepEqual(await page.locator("#results .title").allInnerTexts(), ["Allow tab search"]);
  assert.deepEqual(errors, []);
});

test("the dashboard offers the extras still off until you dismiss it", async () => {
  const { page, errors } = await open("src/launcher.html?mode=dashboard");
  await page.waitForSelector("#extras li");
  assert.deepEqual(await page.locator("#extras li strong").allInnerTexts(), [
    "Find any tab in a keystroke",
    "Show unread counts for Gmail, Chat and Calendar",
    "Dim inactive windows",
  ]);
  await page.locator("#dismiss-extras").click();
  assert.equal(await page.locator("#extras").isHidden(), true);
  const again = await open("src/launcher.html?mode=dashboard");
  await again.page.waitForSelector("#clocks li");
  assert.equal(await again.page.locator("#extras").isHidden(), true, "dismissed stays dismissed");
  const home = await open("src/launcher.html?mode=home");
  await home.page.waitForSelector("#clocks li");
  assert.equal(await home.page.locator("#extras").isHidden(), true, "only on the dashboard");
  assert.deepEqual([...errors, ...again.errors, ...home.errors], []);
  await worker.evaluate(() => chrome.storage.local.remove("extrasDismissed"));
});

test("the dashboard's footer lines up, and its Settings button opens the settings", async () => {
  const page = await context.newPage();
  await page.addInitScript(() => {
    window.optionsOpened = 0;
    chrome.runtime.openOptionsPage = async () => window.optionsOpened++;
  });
  await page.goto(base + "src/launcher.html?mode=dashboard");
  await page.waitForSelector("#clocks li");
  const middle = (sel) => page.locator(sel).evaluate((e) => { const r = e.getBoundingClientRect(); return r.top + r.height / 2; });
  const text = await middle("#keys");
  for (const sel of ["#open-settings"]) assert.ok(Math.abs((await middle(sel)) - text) < 1, `${sel} isn't level with the hint`);
  await page.locator("#open-settings").click();
  await page.waitForFunction(() => window.optionsOpened === 1);
});

test("the dashboard stays open while Chrome asks for an extra's access", async () => {
  const { page, errors } = await open("src/launcher.html?mode=dashboard");
  await page.waitForSelector("#clocks li");
  // Hold the prompt open, and record closes rather than closing.
  await page.evaluate(() => {
    window.answer = null;
    chrome.permissions.request = () => new Promise((resolve) => (window.answer = resolve));
    window.closes = 0;
    window.close = () => window.closes++;
  });
  await page.locator('[aria-label="Allow: Dim inactive windows"]').click();
  await page.waitForFunction(() => window.answer !== null);
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  assert.equal(await page.evaluate(() => window.closes), 0, "closed under the prompt");
  await page.evaluate(() => window.answer(false));
  await page.waitForFunction(() => document.activeElement?.id === "query");
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  assert.equal(await page.evaluate(() => window.closes), 1, "didn't close once answered");
  assert.deepEqual(errors, []);
});

test("clocks on another day line up with the rest", async () => {
  // A day apart in all, so whatever the time, one is on another day.
  const clocks = [
    { zone: "Pacific/Kiritimati", label: "KIR", city: "Kiritimati" },
    { zone: "Pacific/Pago_Pago", label: "PPG", city: "Pago Pago" },
    { zone: "Europe/London", label: "LON", city: "London" },
    { zone: "Asia/Tokyo", label: "TYO", city: "Tokyo" },
  ];
  await worker.evaluate((clocks) => chrome.storage.sync.set({ settings: { clocks } }), clocks);
  try {
    const { page, errors } = await open("src/launcher.html?mode=dashboard");
    await page.waitForSelector("#clocks sup");
    const bottoms = await page.locator("#clocks .label").evaluateAll((labels) => labels.map((l) => l.getBoundingClientRect().bottom));
    assert.ok(bottoms.length >= clocks.length, `${bottoms.length} clocks`);
    assert.ok(Math.max(...bottoms) - Math.min(...bottoms) < 1, `labels at ${bottoms}`);
    assert.deepEqual(errors, []);
  } finally {
    await worker.evaluate(() => chrome.storage.sync.remove("settings"));
  }
});

test("the mouse page fills the mouse's ID into the crosh lines", async () => {
  await worker.evaluate(() => chrome.storage.local.set({ settings: { wheelStep: 200 }, mouseId: 7 }));
  try {
    const { page, errors } = await open("src/mouse.html");
    await page.waitForFunction(() => document.getElementById("line-1").textContent.includes("200"));
    assert.equal(await page.locator("#mouse-id").inputValue(), "7", "the last ID isn't offered");
    assert.equal(await page.locator("#line-1").innerText(), 'gesture_prop set 7 "Mouse Scroll Accel Curve" array:double:200,0,0,0,0');
    await page.locator("#mouse-id").fill("12");
    await page.locator("#mouse-id").dispatchEvent("change");
    assert.match(await page.locator("#line-0").innerText(), /^gesture_prop set 12 "Mouse High Resolution Scrolling"/);
    await page.waitForFunction(async () => (await chrome.storage.local.get("mouseId")).mouseId === 12);
    // A step changed on the options page reaches the open page.
    await worker.evaluate(() => chrome.storage.local.set({ settings: { wheelStep: 300 } }));
    await page.waitForFunction(() => document.getElementById("line-1").textContent.includes("array:double:300,"));
    assert.deepEqual(errors, []);
    assert.equal(await page.locator("#errors").isHidden(), true, await page.locator("#errors").innerText());
  } finally {
    await worker.evaluate(() => chrome.storage.local.remove(["settings", "mouseId"]));
  }
});

// Tide Settings (§9.4): Launch lists it with the apps, and finds each of
// its sections by a query; Enter opens the settings at that section.
test("Launch finds a settings section and opens the settings there", async () => {
  const { page, errors } = await open("src/launcher.html?mode=home");
  await page.waitForFunction(() => [...document.querySelectorAll("#results .title")].some((t) => t.textContent === "Tide Settings"));
  assert.ok(!(await page.locator("#results .title").allInnerTexts()).includes("Mouse"), "no section until you type");
  await page.locator("#query").fill("wheel");
  assert.deepEqual(await page.locator('#results li[aria-selected="true"] .title').allInnerTexts(), ["Mouse"]);
  // Chrome brings an open settings tab forward rather than opening another.
  for (const p of context.pages()) if (p.url().includes("options.html")) await p.close();
  const opened = context.waitForEvent("page", (p) => p.url().includes("options.html"));
  await page.locator("#query").press("Enter");
  const options = await opened;
  await options.waitForLoadState();
  await options.waitForSelector("section.page.current#mouse");
  assert.equal(await options.evaluate(async () => (await chrome.storage.session.get("settingsSection")).settingsSection), undefined, "asked once");
  await options.close();
  assert.deepEqual(errors, []);
  await page.close();
});

// A right-click on the bar (§8.1) opens the settings at that item's
// section, in place of Chrome's menu; keep awake asks for the top, so an
// open tab that's scrolled goes back up; the logo and the bar off its
// items open Bar, as tide's do.
test("a right-click on a bar item opens the settings at its section, and off them at Bar", async () => {
  const { page, errors } = await open("src/launcher.html?mode=home");
  await page.waitForSelector("#clocks li");
  await page.evaluate(() => document.addEventListener("contextmenu", (e) => (window.prevented = e.defaultPrevented)));
  for (const p of context.pages()) if (p.url().includes("options.html")) await p.close();
  const opened = context.waitForEvent("page", (p) => p.url().includes("options.html"));
  await page.locator("#clocks").click({ button: "right" });
  assert.equal(await page.evaluate(() => window.prevented), true, "Chrome's menu shows");
  const options = await opened;
  await options.waitForLoadState();
  const showing = (id) => options.waitForSelector(`section.page.current#${id}`);
  await showing("clocks-section");
  // A page the search left out comes back, with every other.
  await options.locator("#search").fill("clocks");
  await page.locator("#workspaces").click({ button: "right" });
  await showing("workspaces");
  assert.equal(await options.locator("#search").inputValue(), "");
  assert.equal(await options.locator('#sidebar [data-page="import-section"]').isVisible(), true);
  // Keep awake asks for the first page, clearing a search that left it out.
  await options.locator("#search").fill("clocks");
  await page.locator("#keep-awake").click({ button: "right" });
  await showing("mouse");
  assert.equal(await options.locator("#search").inputValue(), "");
  assert.equal(await options.locator('#sidebar [data-page="mouse"]').isVisible(), true);
  await page.locator("#logo").click({ button: "right" });
  await showing("bar");
  await page.locator("#clocks").click({ button: "right" });
  await showing("clocks-section");
  // The bar between the title and keep awake is no item's.
  const [x, y] = await page.evaluate(() => {
    const title = document.getElementById("title").getBoundingClientRect();
    const cup = document.getElementById("keep-awake").getBoundingClientRect();
    const bar = document.getElementById("bar").getBoundingClientRect();
    return [(title.right + cup.left) / 2, (bar.top + bar.bottom) / 2];
  });
  // The bar itself, or one of its zones, which has no id of its own.
  assert.equal(await page.evaluate(([x, y]) => document.elementFromPoint(x, y).closest("[id]").id, [x, y]), "bar");
  await page.mouse.click(x, y, { button: "right" });
  await showing("bar");
  assert.equal(await page.evaluate(() => window.prevented), true, "Chrome's menu shows on the bar");
  await options.close();
  assert.deepEqual(errors, []);
  await page.close();
});

// The Floating page (§5.4, §13): sites added, moved and taken out, each
// saved as its origin; one listed already is refused, saying why.
test("the Floating page keeps the sites whose app windows float", async () => {
  const { page, errors } = await open("src/options.html#floating");
  await page.waitForSelector("section.page.current#floating");
  const stored = async () => (await worker.evaluate(() => chrome.storage.sync.get("settings"))).settings?.floating;
  const add = async (site) => {
    await page.locator("#float-site").fill(site);
    await page.locator("#float-site").press("Enter");
  };
  assert.equal(await page.locator("#floating-none").isVisible(), true, "nothing floating by hand");
  await add("meet.google.com");
  await page.waitForFunction(async () => (await chrome.storage.sync.get("settings")).settings?.floating?.length === 1);
  assert.equal(await page.locator("#float-site").inputValue(), "");
  await add("https://chat.google.com/room/1");
  await page.waitForFunction(async () => (await chrome.storage.sync.get("settings")).settings?.floating?.length === 2);
  assert.deepEqual(await page.locator("#float-rules tbody td:first-child").allInnerTexts(), ["meet.google.com", "chat.google.com"]);
  await add("https://meet.google.com/abc");
  await page.waitForSelector("#errors:not([hidden])");
  assert.equal(await page.locator("#errors").innerText(), "floating: meet.google.com is listed already");
  assert.equal(await page.locator("#float-site").inputValue(), "https://meet.google.com/abc", "kept to fix");
  await page.getByRole("button", { name: "Move chat.google.com up" }).click();
  await page.waitForFunction(async () => (await chrome.storage.sync.get("settings")).settings?.floating?.[0]?.site === "https://chat.google.com");
  await page.getByRole("button", { name: "Stop floating meet.google.com" }).click();
  await page.waitForFunction(async () => (await chrome.storage.sync.get("settings")).settings?.floating?.length === 1);
  assert.deepEqual(await stored(), [{ site: "https://chat.google.com" }]);
  assert.match(await page.locator("#json").inputValue(), /"floating": \[\s*\{\s*"site": "https:\/\/chat\.google\.com"/);
  assert.deepEqual(errors, []);
  await worker.evaluate(() => chrome.storage.sync.remove("settings"));
  await page.close();
});

// The question after floating an app window by hand (§5.4): Always float
// adds the site's rule; Edit rule… opens the Floating page filled in.
test("the float question adds the site's rule, or opens the Floating page with it", async () => {
  const ask = (site) => open(`src/floatask.html?site=${encodeURIComponent(site)}`);
  const first = await ask("https://meet.google.com");
  assert.equal(await first.page.locator("#question").innerText(), "Always float meet.google.com?");
  assert.equal(await first.page.locator("#detail").innerText(), "New meet.google.com app windows will open floating.");
  const closed = first.page.waitForEvent("close");
  await first.page.getByRole("button", { name: "Always float" }).click();
  await closed;
  assert.deepEqual((await worker.evaluate(() => chrome.storage.sync.get("settings"))).settings, { floating: [{ site: "https://meet.google.com" }] });
  assert.deepEqual(first.errors, []);

  for (const p of context.pages()) if (p.url().includes("options.html")) await p.close();
  const second = await ask("https://chat.google.com");
  const opened = context.waitForEvent("page", (p) => p.url().includes("options.html"));
  await second.page.getByRole("button", { name: "Edit rule…" }).click();
  const options = await opened;
  await options.waitForLoadState();
  await options.waitForSelector("section.page.current#floating");
  await options.waitForFunction(() => document.getElementById("float-site").value === "chat.google.com");
  await options.locator("#float-site").press("Enter");
  await options.waitForFunction(async () => (await chrome.storage.sync.get("settings")).settings?.floating?.length === 2);
  assert.deepEqual(second.errors, []);
  await options.close();

  const third = await ask("https://music.youtube.com");
  const gone = third.page.waitForEvent("close");
  // Not now closes the window at once, which can be before Playwright's
  // click returns; the click then fails with the page closed, which is what
  // it was for. Any other failure, or one with the page still open, stands.
  await third.page.getByRole("button", { name: "Not now" }).click().catch((e) => {
    if (!third.page.isClosed()) throw e;
    console.debug("smoke: Not now closed the window before the click returned:", e.message);
  });
  await gone;
  assert.equal((await worker.evaluate(() => chrome.storage.sync.get("settings"))).settings.floating.length, 2, "Not now adds nothing");
  await worker.evaluate(() => chrome.storage.sync.remove("settings"));
});

// Report a bug (SPEC.md §14.7): the launcher's action asks the worker,
// which keeps the report and opens its page; the page shows it, copies it
// and opens the issue page. The page's chrome.tabs.create is wrapped to
// note the issue page's address rather than load GitHub.
test("Report a bug shows the report, copies it, and opens the issue page", async () => {
  await context.addInitScript(() => {
    if (location.protocol !== "chrome-extension:" || !location.pathname.endsWith("/report.html")) return;
    const create = chrome.tabs.create.bind(chrome.tabs);
    chrome.tabs.create = (props) => {
      if (!props.url?.startsWith("https://github.com/")) return create(props);
      globalThis.issueOpened = props.url;
      return Promise.resolve({ id: -1, ...props });
    };
  });
  const { page: from, errors: fromErrors } = await open("src/launcher.html?mode=home");
  const opened = context.waitForEvent("page", (p) => p.url().endsWith("src/report.html"));
  assert.equal(await from.evaluate(() => chrome.runtime.sendMessage({ command: "report-bug" })), true);
  const page = await opened;
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.waitForFunction(() => /^tide for Chrome bug report/.test(document.getElementById("text").value));
  const text = await page.locator("#text").inputValue();
  assert.match(text, /Tiling: on/);
  assert.match(text, /Workspace and focus changes, last 30 seconds/);
  // A page that opened without focus can't copy until you click.
  await page.waitForFunction(() => document.getElementById("status").textContent !== "");
  if (!/on your clipboard/.test(await page.locator("#status").textContent())) await page.locator("#copy").click();
  await page.waitForFunction(() => /on your clipboard/.test(document.getElementById("status").textContent));
  const url = new URL(await page.evaluate(() => globalThis.issueOpened));
  assert.equal(url.origin + url.pathname, "https://github.com/mikelward/tideco/issues/new");
  assert.match(url.searchParams.get("title"), /^Bug in tide for Chrome /);
  assert.match(url.searchParams.get("body"), /paste it below/);
  assert.deepEqual(errors, []);
  assert.deepEqual(fromErrors, []);
  await page.close();
  await from.close();
});
