---
last_modified: 2026-11-18
---

# tide for Chrome: design spec (milestone 1)

tide for Chrome is tiling on chromeOS, as close to [tide for Linux](https://github.com/mikelward/tide)
and the KDE setup in `mikelward/scripts` (`setup-kde`) as a Chromebook allows
without turning off verified boot. It is a **Manifest V3 extension** that tiles
Chrome and installed web app windows, owns its own workspaces, and dims the
windows you're not in. A **setup checklist** sets the native chromeOS shortcuts and
settings to the tide for Linux key map where the OS can do the job better than an
extension can.

It's called **tide**, under tide's wave logo: its name in
`chrome://extensions`, the shortcuts page and the toolbar tooltip, its
pages' titles and text, its code, and its icon (tide's two waves in white on
the accent blue, `#3584e4`). tideco is the name of the repository. Storage
keys, command IDs and the extension's ID never named it, so settings and key
bindings carry over. Where a page means the desktop, it says "tide for
Linux".

It **tiles only on chromeOS** (§14.6). Loaded in Chrome or Brave anywhere
else, it lays out and moves no window, since that desktop has its own
window manager. Its dashboard, launcher, app keys and keep awake still
work there. On Linux it is also how tide for Linux's switcher lists the browser's
tabs (tide for Linux §8.3).

This document is milestone 1: what chromeOS allows, the decisions that
follow, and what "done" means for each later milestone. Claims about chromeOS
and Chromium were checked on 2026-10-23 against Chromium `main` at
`a3f88457` (`chrome/VERSION` major 158) and chrometile at `af8e367`, except
where a claim says *(unverified)* or *(secondary)*: those came from release
notes or news reports, and are what M2 checks on a real device first.

Contents:
[Goals](#1-goals) ·
[What chromeOS allows](#2-what-chromeos-allows) ·
[Decisions](#3-decisions) ·
[Feature map](#4-feature-map) ·
[Windows](#5-windows-and-layouts) ·
[Workspaces](#6-workspaces) ·
[Keys](#7-keys) ·
[Status and clocks](#8-status-bar-and-clocks) ·
[Launching](#9-launcher-and-app-keys) ·
[Focus](#10-focus-cue-focus-and-attention) ·
[The rest of the desktop](#11-the-rest-of-the-desktop) ·
[Linux apps](#12-linux-apps-crostini) ·
[Settings](#13-settings) ·
[The extension](#14-the-extension) ·
[Repos](#15-where-things-live) ·
[Milestones](#16-milestones) ·
[Testing](#17-testing) ·
[Open questions](#18-open-questions) ·
[Patches](#19-upstream-patches-and-workarounds) ·
[Googlebook OS](#20-googlebook-os-tidal) ·
[The rest of the setup](#appendix-a-the-rest-of-the-setup)

---

## 1. Goals

**Must have**, each taken from tide for Linux's §1 or `setup-kde`:

- dwm/Krohnkite tiling, never BSP: **tile** (master + stack), **three
  columns**, **two columns + stack**, **monocle**. Layout per workspace, on each display.
- A lone window centered at **80%** width from an aspect of 2.1, **60%** from
  3.2, and **100%** on 16:9 or 16:10, as tide for Linux's (tide for Linux §6.1).
- Named **workspaces**, as tide for Linux's (tide for Linux §6.5): a home workspace and the
  standing ones always listed, others named as you make them; going to
  one or moving a window there by name, `Search+1…9` for the Nth in
  order, stepping on `Search+Page Up/Down` (§6.1, §7.2).
- The tide for Linux **key map**, with Search as Super, for every action chromeOS lets
  tide for Chrome or the OS bind.
- **Inactive windows dimmed** as the focus cue.
- **App keys**: `Search+G` browser, `Search+T` terminal, `Search+C` Chat,
  `Search+Shift+C` Calendar, `Search+M` Meet, `Search+Y` YouTube Music, and the rest of tide for Linux's letters.
- **Clocks** for SF, NYC and LON beside local time.
- Dialogs and popups **float**; nothing steals focus.

**Non-goals**

- Replacing the chromeOS shell, shelf, lock screen or login. The OS owns them,
  and no third-party API reaches them (§2).
- Tiling Android or Linux windows from the extension. chromeOS doesn't expose
  them (§2.1). Linux apps get their own path (§12).
- Developer mode, custom firmware or a Chromium OS build. Those are the
  [off-ramp](#36-the-off-ramp-run-tide-for-linux), not tide for Chrome.

**Principles**, carried over from tide for Linux:

1. **One owner per job.** Where chromeOS already does a job (lock, launcher,
   notifications, screenshots, theme), tide for Chrome configures it and stays out.
   tide for Chrome owns only what the OS lacks: tiling, workspaces, dimming inactive windows and clocks.
2. **Every requirement names its mechanism** (§4), and each is checked on a
   device before it's relied on.
3. **State survives the service worker.** MV3 kills an idle worker, so
   nothing tide for Chrome knows lives only in memory (§14.2).

## 2. What chromeOS allows

### 2.1 Extensions see Chrome windows, nothing else

- `chrome.windows` lists **Browser-backed windows only**: tabbed windows,
  popups, devtools and **installed web apps**, which report `type: "app"`
  (`chrome/browser/extensions/browser_extension_window_controller.cc`,
  `api/tabs/windows_util.cc`).
- **Android, Linux, Borealis and system windows are never listed.** When one
  of them has focus, `windows.onFocusChanged` reports `WINDOW_ID_NONE`.
- `windows.update` sets `left`, `top`, `width`, `height`, `focused`, `state`
  and `drawAttention`. Bounds can't be combined with minimized, maximized or
  fullscreen. Google's own
  [virtualdesktops-extension](https://github.com/google/virtualdesktops-extension)
  warns that the bounds you get aren't exactly the ones you asked for.
- Picture-in-picture windows report `type: "normal"` (a TODO in the source,
  crbug 438514981), so tide for Chrome has to recognize them another way (§5.4).
  Document picture-in-picture and always-on-top popups are `TYPE_FLOATING`:
  `normal` with `alwaysOnTop: true`, and `windows.update` refuses to
  minimize, maximize or full-screen them (`windows_api.cc`). Video
  picture-in-picture isn't a browser window at all, so tide for Chrome never sees it.
- `chrome.system.display.getInfo` gives each display's `bounds` and
  `workArea`, which excludes the shelf. Changing the display layout is
  Kiosk-only (`extensions/common/api/system_display.webidl`).
- Lacros ended in 2024 *(secondary:
  [9to5Google](https://9to5google.com/2024/07/12/chromeos-lacros-ending/))*,
  so the one Ash-integrated Chrome is the only browser to target.

### 2.2 Keys work only while a Chrome window has focus

- An extension may ship **at most 4** commands with suggested keys
  (`kMaxCommandsWithKeybindingPerExtension = 4`,
  `extensions/common/api/commands/commands_handler.cc`). It may declare
  any number more, which **you bind by hand** at
  `chrome://extensions/shortcuts`. No API sets them.
- **Global commands don't exist on chromeOS.**
  `GetGlobalAcceleratorListener()` returns `nullptr` there, with the comment
  "Global extension commands are not supported on ChromeOS"
  (`chrome/browser/extensions/extension_commands_global_registry.cc`).
- So every tide for Chrome key fires only while a Chrome or web app window is focused.
  It never fires over an Android app, a Linux app, the launcher or an empty
  desk. tide for Chrome designs around that (§6.2). Chromium's tip of tree has a new
  chromeOS global-accelerator listener
  (`ui/base/accelerators/global_accelerator_listener/global_accelerator_listener_chromeos.cc`);
  if it ships for extensions, `"global": true` commands could reach past
  these *(unverified: no flag or milestone found)*.
- **In app windows the page sees keys first.** Installed web apps, site
  shortcuts and chromeOS's system apps (`TYPE_APP`, `TYPE_APP_POPUP`) hand
  every key to the page before Chrome's accelerators
  (`BrowserView::PreHandleKeyboardEvent`, `browser_view.cc`), so a page that
  consumes `Search+…`, like a terminal, keeps tide for Chrome's keys from firing.
  Browser windows and plain popups run extension commands first.
- OS shortcuts win over extension ones. Search is a valid modifier for
  extension commands on chromeOS only.
- **Only some keys can be bound**: A–Z, 0–9, Comma, Period, the arrows,
  Insert, Delete, Home, End, Page Up, Page Down, Space, Tab and the media
  keys (`ui/base/accelerators/command.cc`, `ParseImpl`). Return, Backspace,
  `\`, `/`, `=`, `-` and `` ` `` are rejected, so those seven tide for Linux keys need new
  combos (§7.1). The shortcuts page enforces the same set
  *(unverified)*.
- An IME extension (`chrome.input.ime`) is not a way round this. It sees
  keys only while it is the active input method **and** a text field has
  focus (`ui/base/ime/ash/input_method_ash.cc`).

### 2.3 The powerful APIs are allowlisted

| API | Would give | Status |
|---|---|---|
| `wmDesksPrivate` | list, switch and move windows between desks | allowlisted to 6 IDs |
| `automation` | the whole desktop's window tree | allowlisted to 4 IDs, "first-party … very trusted" |
| `accessibilityPrivate` | global key interception | allowlisted to 2 IDs |
| `autotestPrivate` | everything | allowlisted to 3 IDs |
| `wallpaper` | set the wallpaper | component only on `main` |
| `enterprise.*` | device info | policy-installed only; nothing for windows |

Paths: `chrome/common/extensions/api/_permission_features.json`,
`extensions/common/api/_manifest_features.json`,
`chromeos/ash/experiences/extensions/common/api/_permission_features.json`.
The allowlists are hashed IDs, so developer mode doesn't open them either.

**Isolated Web Apps** get Window Management, borderless display and Controlled
Frame, but only for **their own** windows; nothing in the web platform moves
another app's window. A consumer can install an unlisted IWA only behind
`kIsolatedWebAppDevMode`, which is off by default
(`chrome/common/chrome_features.cc`).

### 2.4 What chromeOS does natively

From `ash/public/cpp/accelerators.h` and
`ash/webui/shortcut_customization_ui/backend/accelerator_layout_table.cc`.
"Search" is the launcher key.

| Action | Default |
|---|---|
| Launcher | tap Search |
| Lock | Search+L |
| Snap left / right, cycling the ratio | Alt+[ / Alt+] |
| Maximize / minimize | Alt+= / Alt+- |
| Float | Search+Alt+F |
| Window layout menu (partial split, ⅓ ⅔) | Search+Z |
| Snap Group toggle | Search+Shift+G |
| Move window to the other display | Search+Alt+M |
| Desk left / right | Search+[ / Search+] |
| Move window to the desk left / right | Search+Shift+[ / ] |
| Desk 1–8 | Search+Shift+1…8, in the "improved desks shortcuts" set only |
| Cycle windows | Alt+Tab |
| Launch shelf item 1–8 | Alt+1…8 *(unverified on current builds)* |

- **The Shortcuts app** (chromeOS 123, *secondary*) adds up to 5 combos to an
  **existing** action. It can't create actions. 88 actions are editable and
  101 locked. Maximize, minimize, fullscreen, float, snap, the layout menu,
  move to display and the desk-left/right actions are editable; desk-by-number
  and Alt+Tab are not.
- **Desks**: 8 by default, 16 behind device feature management
  (`kDesksUpperLimit`). There is **no "move window to desk N"** shortcut; a
  TODO in the source says so.
- **Unlaunched tiling**: `kTilingWindowResize` resizes a window toward an edge
  in ½ → ⅓ → ¼ steps on Search+Ctrl+, . ; /, and `kWindowSplitting` splits by
  dragging one window onto another. Both are off by default; whether
  `chrome://flags` lists them is *(unverified)*.

### 2.5 chrometile shows the ceiling

[chrometile](https://github.com/brockgr/chrometile) (MV3, v0.13, last commit
2026-10-13) is the best existing extension, and it hits every limit above:

- **Layouts**: Tall, Wide, Columns and Ultrawide (a centered main column).
  Split in 5% steps, a main-window count and a margin, all per display.
- **Permissions**: `storage`, `system.display`, `tabs` (for a URL deny list).
- **Keys**: 20 commands, only 2 with suggested keys, none global.
- **No workspaces, no dimming, no clocks.**
- **Code issues, found by reading it**:
  - Window order and the float list live only in memory, so they're lost when
    the service worker sleeps.
  - Listeners are registered after two promises. An event that wakes the
    worker can be missed, so the first key after idle may do nothing
    *(inferred, not tested)*.
  - `moveToDisplay` calls `unshift` on the wrong `this`.
  - Every window on every desk tiles into one grid, since it can't see desks.

The other attempts are older and dead:
[Quilt](https://github.com/MrViolets/Quilt) (MV3, 2023),
[chromewm](https://github.com/JayGoldberg/chromewm) (MV2, 2018, with
workspaces), croutonwm and chrome-o-tile. MV2 no longer runs on chromeOS 133
and later.

## 3. Decisions

### 3.1 A new extension, with chrometile until it's ready

chrometile proves the mechanism, but it isn't a base to build on:

- **Most of tide for Chrome is what chrometile lacks**: workspaces, saved state,
  dimming inactive windows, clocks, attention and app keys. The workspace state machine (§6.1)
  is a different core from chrometile's one window list per display.
  chrometile is about 600 lines, 496 of them in `src/background.js`, so a
  fork would keep the idea and little of the code.
- **Its foundations would be rewritten anyway**: state only in memory, late
  listener registration, and no notion of desks (§2.5).
- **tide for Chrome's logic must be testable on its own** (§17) and portable to tidal
  (§20.4). chrometile mixes layout logic with `chrome.*` calls.
- **The license doesn't decide it.** chrometile is Apache-2.0, like tide for Chrome,
  so borrowing a piece only needs credit, which tide for Chrome's README gives.

**Meanwhile, use chrometile.** It works today and is maintained: its last
commit is 2026-10-13, and it merges outside contributions. It gives the
Chromebook basic tiling until tide for Chrome reaches M3, when tide for Chrome replaces it. They
can't run together, since both would move the same windows.

**Send chrometile two fixes**, each a small PR. They help its users now and
cost tide for Chrome little:

1. **`moveToDisplay`** (`src/background.js` 411–425) calls
   `this.window_ids.unshift` from a plain function, where `this` is the
   global object, not a display. `window_ids` lives on each display's
   object, so the call throws inside the `windows.update` callback. The
   window moves, but it isn't put first in the destination's list, the
   retile never runs, and the promise never settles. The fix is
   `allDisplays[index].window_ids.unshift(...)`, then the retile.
2. **Late listener registration.** Its listeners are added inside
   `isChromebook().then(getSettings().then(...))`. MV3 delivers the event
   that wakes a sleeping worker only to listeners registered synchronously
   at the top level, so the first key or window event after idle can be
   lost *(inferred from the code, not tested)*. The fix registers every
   listener at the top level, and has each one wait for the settings
   before acting.

Both are from reading chrometile at `af8e367`. Each PR should reproduce the
problem first: a unit test for `moveToDisplay`, and for the listeners,
letting the worker go idle and then pressing a key.

Contributing the rest of tide for Chrome to chrometile instead would change its whole
design, likely more than its maintainer wants. Asking costs nothing, but
tide for Chrome doesn't wait on the answer.

### 3.2 tide for Chrome owns the workspaces; native desks stay at one

Extensions can't see desks (§2.3), so a tiler running across desks tiles the
windows of every desk together. That's chrometile's bug. tide for Chrome therefore keeps
its own named workspaces and **switches by minimizing** the windows of the
workspace you leave and restoring those of the one you enter (§6). This is
how chromewm did it.

- **For**: the layout, order, master count and focus are exact per
  workspace, persist across restarts, and every tide for Linux workspace key works.
- **Against**: the switch shows the minimize animation. Android and Linux
  windows can't be minimized by tide for Chrome, so they stay visible on every workspace.
  Overview (and Alt+Tab, *unverified*) list minimized windows from other
  workspaces too.
- **The alternative**, native desks, has real animations and keys that work
  over every app. But tide for Chrome would lose track of which window is where after
  any native desk switch, and there's no key to send a window to desk N.
  It's [open question 1](#18-open-questions).

### 3.3 Search is Super

The tide for Linux key map moves to Search, the key in Super's place on a Chromebook
and the one tide for Linux taps for the launcher. Where the OS takes a Search combo,
the native action is usually the same one tide for Linux binds (Search+L locks,
tapping Search opens the launcher). The rest of the conflicts are in §7.2.
**Alt+Shift** is the fallback modifier for anything Search can't carry,
which is chrometile's choice too.

### 3.4 Native features, configured from a setup checklist

The lock, launcher, notifications, screenshots, screen-share picker, dark
mode, keyboard layout and idle policy are chromeOS's, and no extension can
replace them. tide for Chrome's options page has a **setup checklist**: the Settings
and Shortcuts-app changes that suit anyone using tide for Chrome, each one with the
page to open and how to check it's done. Personal ones (a keyboard layout,
Caps Lock, the shelf's apps, a mouse) stay out of it; they're recorded in
§9.3, §11 and §19.2. chromeOS settings can't be
scripted, so the list is the mechanism, and tide for Chrome checks what it can
(command bindings, through `chrome.commands.getAll`).

### 3.5 Web apps are installed PWAs, one per site

tide for Linux runs Gmail, Calendar, Chat, Meet and YouTube Music as Chrome `--app=URL`
windows. chromeOS has no command line, so they become **installed web
apps**. Those are listed (`type: "app"`), tileable, and launchable from a
key. Each is one site per window, which tide for Linux's attention rules
already assume (§10.3).

### 3.6 The off-ramp: run tide for Linux

Everything tide for Chrome can't reach (Android and Linux windows, global keys, the
bar) needs the OS replaced. On a Chromebook that means
third-party UEFI firmware (MrChromebox) and a normal distro running tide for Linux,
giving up verified boot, chromeOS updates and Google's security guarantees,
with some risk of bricking *(unverified for any specific model)*.
[crouton](https://github.com/dnschneid/crouton) is end of life (2024-12-31)
and broken from chromeOS 111. tide for Chrome doesn't pursue either, but the spec
records the line so nobody rediscovers it.

## 4. Feature map

Status: **yes** = tide for Chrome or chromeOS meets the tide for Linux or KDE behavior;
**partial** = close, with the gap named; **no** = not reachable without the
off-ramp.

| tide for Linux / KDE | On chromeOS | Status |
|---|---|---|
| Tile, three-column, two columns + stack, monocle (tide for Linux §6.1) | tide for Chrome layouts over Chrome and web app windows (§5) | **partial**: not Android or Linux windows |
| Lone window 80% from an aspect of 2.1, 60% from 3.2, 100% otherwise (tide for Linux §6.1) | tide for Chrome, from each display's `workArea` aspect (§5.2) | **yes** |
| Layout per workspace, on each monitor | tide for Chrome state per workspace and display (§6.1) | **yes** |
| Named workspaces, home first; go and move by name; the Nth on Search+1…9 / Shift (tide for Linux §6.5, §6.6) | tide for Chrome workspaces by minimize (§3.2), named as tide for Linux's (§6.1) | **partial**: keys need a Chrome window focused; Android/Linux windows on every workspace; the name prompt is the dashboard's, not a window over the app |
| One workspace spanning every monitor, each with its own part (tide for Linux §6.5) | tide for Chrome: the workspace showing shows on every display, each window in its display's part (§6.1) | **partial**, same caveats |
| Dim inactive, 0.12 (tide for Linux §6.2; KDE 0.15) | an overlay injected into the page of each unfocused window (§10.1) | **partial**: page only, not tab strip or title bar; not over `chrome://` pages |
| No borders, no gaps | chromeOS draws its own frames; tide for Chrome margin 0 | **partial** |
| Maximize, fullscreen, restore (tide for Linux §6.3) | native Alt+= and the fullscreen key (§7.1) | **partial**: not tide for Linux's keys, and no restore; Search+Up and Down are Page Up and Down below the Shortcuts app (§7.2) |
| Dialogs float, centered on parent (tide for Linux §6.4) | popups and dialogs untiled by type and rule (§5.4) | **yes** for Chrome; the OS places native dialogs |
| Focus follows mouse (KDE `FocusFollowsMouse`) | chromeOS's `chrome://flags/#focus-follows-cursor`, from the setup checklist (§10.2) | **partial**: a flag, off by default, which Chrome can drop |
| Nothing steals focus (tide for Linux §14) | chromeOS activation rules; tide for Chrome never focuses unasked | **partial**: the OS decides for apps |
| Super+A for the windows wanting attention (tide for Linux §14.4) | tide for Chrome's marks from title-count watchers, on Search+A (§10.3) | **partial**: chosen sites only |
| Full-width bar, workspaces, urgency (tide for Linux §7) | no top bar on busy workspaces; shelf + toolbar badge + full-screen dashboard and home page with tide for Linux's bar (§6.2, §8) | **partial** |
| Tray, network, volume, Bluetooth, battery | chromeOS status area on the shelf | **yes**, native |
| SF, NYC and LON clocks beside local (tide for Linux §7.3) | dashboard and home page: zones, strips, DST, scrubbing (§8.2) | **partial**: one key away, not always on screen |
| Launcher on a Super tap (tide for Linux §8) | chromeOS launcher on a Search tap | **yes**, native, without quick actions |
| App keys (KDE `setup-kde`, tide for Linux `hyprland.lua`) | tide for Chrome commands that open or focus web apps and profiles (§9) | **partial**: from a Chrome window only; Linux apps by shelf slot |
| Two and three Chrome profiles (`browser2`, `browser3`) | a second chromeOS account, or a Chrome profile if the build has them (§9.2) | **partial** |
| Notifications, history, DND (tide for Linux §9) | chromeOS notification center and Do Not Disturb | **yes**, native, without auto-DND while sharing *(unverified)* |
| Idle timeline: dim 2:30, lock 5:00, off 5:30, suspend 30:00 (tide for Linux §10) | chromeOS power settings; keep-awake toggle by `chrome.power` | **partial**: OS timings, not tide for Linux's |
| Lock = login, short hostname | chromeOS lock screen | **partial**: no hostname |
| Screenshots of window, screen, region (tide for Linux §13) | chromeOS screen capture | **yes**, native, saved to Downloads and copied |
| Meet sharing of a window or screen (tide for Linux §12) | Chrome's picker on chromeOS | **partial**: no 16:9 slice of an ultrawide |
| Automatic light and dark (tide for Linux §15) | chromeOS Auto dark mode, sunset to sunrise *(unverified)* | **partial**: sun schedule, not 07:00–19:00 |
| US Dvorak (KDE `kxkbrc`) | chromeOS US Dvorak input | **yes** |
| Mouse: fastest speed, adaptive accel, left-handed, wheel 3× (conf `hyprland.lua`) | Settings › Mouse, per device, five steps each (§19.2) | **partial**: coarse steps; finer only through `gesture_prop` |
| Caps Lock as Compose | Caps Lock remaps to Search, Ctrl, Alt, Esc and others; no Compose | **no** |
| kitty, Ubuntu Mono, shell config | Crostini with `conf` and `setup` inside (§12) | **yes** inside Linux; its windows untiled |

## 5. Windows and layouts

### 5.1 Which windows tile

A window tiles when **all** of these hold:

- `type` is `normal` or `app`, or it's an app popup tide for Chrome opened itself
  (§9.1), tracked by window ID;
- `state` is `normal`;
- it isn't on tide for Chrome's float list;
- it doesn't match a float rule (§5.4).

Maximized, fullscreen and minimized windows are left alone and don't count
toward the lone-window rule, as in tide for Linux.

### 5.2 Layouts

The four tide for Linux layouts, with tide for Linux's numbers:

- **Tile** `[]=`: master on the left at `mfact` 0.55, the stack on the right.
  Default where the work area's aspect is under 2.1.
- **Three-column** `|M|`: the master centered at 50%, stacks either side;
  two windows split 50/50. Default at 2.1 and over.
- **Two columns + stack** `||=`: two masters, the stack on the right.
- **Monocle** `[M]`: every window fills the work area. Only the focused one
  is in front, so the others sit behind it rather than being minimized.

The rest is tide for Linux's §6.1:

- `mfact` moves ±0.025 per key, from 0.1 to 0.9.
- The layout, `mfact` and master count are per part (§6.1), and the
  latter two per layout.
- New windows join the end of the stack. tide for Linux's `newWindow`
  setting, which can put them at the top, after the focused window or in
  as the master, isn't here yet (TODO.md).
- A lone window is centered, 80% wide from an aspect of 2.1, 60% from
  3.2, and 100% otherwise. The rules are a setting for each Chromebook,
  since they follow its displays (`singleRules`, §13).
  Dragging a lone window's edge sets its width for that part (§5.3).

Geometry is a pure function from (work area, layout, settings, window
count) to rectangles, kept free of `chrome.*` so it tests in Node (§17).
tide for Linux's Lua layout is the reference; the two share test fixtures (§15).

### 5.3 Applying it

- tide for Chrome retiles on `onCreated`, `onRemoved`, `onFocusChanged`,
  `onBoundsChanged`, `system.display.onDisplayChanged` and every layout key.
  Each event's sync and retile wait in a queue and run one at a time, in
  order (`Tide.run`), so the several events of one window opening each
  start from the last one's result. There's no debounce.
- **Planned for M2:** after `windows.update`, read the bounds back and store
  the difference per window type, the frame's offset, for the next layout
  to subtract, so tiles meet without gaps or overlaps. Today tiles use the
  bounds as given (TODO.md).
- **A drag is a request.** When `onBoundsChanged` reports a move tide for Chrome didn't
  make, the window takes the tile nearest its center (swapping with that
  tile's window). If the center is on another display, the window first
  moves to that display's part of its workspace (§6.1). A resize of a tiled window sets `mfact`. That's
  Krohnkite's behavior. A lone window's resize sets its width, as tide for macOS's does.
  - **Built:** the resize. tide for Chrome keeps where it put each tiled window.
    When a tiled window's width has changed on the same display and work
    area, dragging an interior vertical edge resizes the tiles beside it:
    - In `tile` and `threecol` with one stack window, the edge sets the
      part's `mfact`, between 10% and 90%, as the keys keep it and tide
      for Linux does.
    - In `twocol` (with two or more columns, including between masters)
      and `threecol` (with stacks on either side), each interior vertical
      boundary moves independently — resizing only the two adjacent
      columns and storing per-column weights (each column kept at least
      `10%` for two columns or `5% / (k - 1)` for `k` columns, capped at
      half the pair) while keeping `mfact` updated to the masters' total
      share (clamped to 10%–90%). Screen edges do not resize. Keyboard
      `mfact` / `nmaster` adjustments and settings reloads clear the
      custom column weights back to equal `twocol` masters and symmetric
      `threecol` stacks.
    - A lone window stays centered, so the edge that moved sets its width:
      twice that edge's distance from the work area's center, between 10%
    and 100%. The right edge wins if both moved. The width is kept on the
    workspace's part, as `mfact` is, in place of the single-window rule.
    It holds whenever that part is down to one tiled window; a second
    tiles as normal. chromeOS reports a resize only once you let go, so
    the window re-centers then, not as you drag.
  - A screen edge, monocle, and tile with no master have no share to
    move, so that resize is put back.
  - A width changed with the work area (the shelf hiding, say), a
    floating window, or a window back from maximized isn't read as a
    drag.
  - The move-to-swap above isn't built: a window dragged within its
    display goes back to its tile.
  - A window dragged to native snap or float is left floating until it's
    tiled again with `Search+Shift+F`, and keeps its workspace's share.
    Chrome reports native float as `normal`, so tide for Chrome reads it
    from the bounds: both side edges moved and the size changed, which no
    edge or corner drag does, or the window is back where tide for Chrome
    last moved it from, which is chromeOS holding it there. Putting it
    back would only fight chromeOS, which floats it again at once.
- Margin is 0, as in tide for Linux. A setting for chrometile's 2 px is
  planned (TODO.md).

### 5.4 What floats

- `popup` windows: OAuth sign-ins, Chrome's "Save as" sheets, extension
  popups, and tide for Chrome's home page (§6.2). tide for Chrome's own app popups (§9.1) are
  the one exception.
- `devtools`.
- **Always-on-top windows**: Document picture-in-picture and always-on-top
  popups, which report `normal` with `alwaysOnTop` (§2.1). They refuse
  minimizing, so tide for Chrome doesn't track them at all: they stay where they are,
  on every workspace. Chrometile's Meet PiP URL rule covers any that don't.
- **Except Secure Shell**: its terminals open as `popup` windows, so tide for Chrome
  tiles popups whose tab is on Secure Shell's extension origin, like its own
  app popups (§9.1).
- **Your float rules**, on the Floating settings page (§13), as tide for
  Linux's Floating page (its §6.4, §16). Each rule names a site, and that
  site's app windows open floating.
  - Chrome shows an extension no window class. A window's site, the
    origin of its active tab, is the nearest thing: the app keys and
    unread counts know a site the same way (§9.1, §10.3), and §3.5 keeps
    one web app per site. An installed web app's own ID would need the
    `management` permission, and Chrome doesn't say which window is
    whose.
  - A rule covers app windows alone: an installed web app's (`type:
    "app"`) or an app popup tide opened (§9.1). A tab window's site
    changes with its tabs, and popups and devtools float already.
  - A rule floats a window when tide first knows its site: as it opens,
    from where it's going if it's still loading. Without tab search, it
    never does (§14.1).
  - A rule added floats the app windows it covers that are open now, on
    any workspace, unless maximized or full screen. A window you tiled by
    hand under a rule that covered it already stays tiled. Taking a rule
    out, or moving one, tiles nothing.
  - The rules are `floating` in the shared settings: `[{"site":
    "https://meet.google.com"}]`, each saved as its origin, at most 64. A
    bad one fails at load, naming the setting, and the list keeps its
    last good value.
  - chrometile's URL rules (Chrome Remote Desktop's among them) aren't
    built in; a site of theirs is one rule away.
- **chromeOS's Settings app** (`chrome://os-settings`), which no rule can
  name, as tide for Linux floats settings windows. Its other system apps
  tile. Without tab search Chrome hides its address, so it tiles too.
- Anything you float with `Search+Shift+F`, remembered by window ID and
  persisted.
- **Where a floated window goes.** A tiled window that floats, by
  `Search+Shift+F`, a rule or as Settings, leaves its tile for the middle
  of its display, at the size it opened at, or two thirds of the display
  if tide for Chrome never saw it untiled or it opened filling it. One
  that opens floating stays where it opened, and one dragged to native
  float stays where chromeOS put it. Chrome can't keep a window on top,
  so a floating window is only untiled: one you click behind covers it.
  - **Asking to always float.** Floating an app window by hand, when no
    rule covers its site, asks once: *Always float meet.google.com?*,
    with **Always float**, which adds the rule at once, **Edit rule…**,
    which opens the Floating page with the site in its field, and **Not
    now**.
  - tide for Linux asks with a notification. `chrome.notifications` is a
    permission Chrome warns about, and adding one disables an installed
    extension until you accept it, so tide for Chrome asks in a small
    popup window of its own instead, in the bottom-right corner of the
    window's display, opened without focus *(unverified on a device)*.
    Like any popup, it floats untracked.
  - Esc, Not now or 30 seconds unanswered close it. Whatever the answer,
    the site isn't asked about again until the browser restarts: the
    sites asked about are kept in `storage.session` (`floatAsked`).
  - Only `Search+Shift+F` asks. A window a rule floats, or one dragged to
    native float, never does.
- The Floating page's **Floating now** lists the app windows floating
  that no rule covers, one per site, each with **Always float**. A window
  on no website, such as Settings, is listed by its title alone. It reads
  tide for Chrome's stored state and Chrome's windows. A window whose
  site Chrome hides can't be named, so it isn't listed. tide for Linux's
  *Also floating* and *More about this window* aren't ported: Chrome
  says little more of a window than its type and its tabs.

Native dialogs (file chooser, print) aren't Chrome windows. The OS places
them over their parent, which is what tide for Linux's §6.4 asks for.

## 6. Workspaces

### 6.1 Model

- **Workspaces have names, not numbers,** as tide for Linux's (tide for Linux §6.5) and
  tide for macOS's (tide for macOS §6.1). A workspace exists once it has a name. They're
  listed, on the dashboard's bar and its Workspaces scope (§8.1, §9.4), in
  bar order: the standing workspaces, then the rest in the order they
  were made.
- **Standing workspaces** are a setting, a list of names on the options
  page (§13), "in", "re", "oc" and "me" by default, as tide for Linux's
  `workspaces.json`.
  - They're always listed, made or not. Each is made the first time you
    show it or move a window to it, and never removed, even when empty.
  - An empty list, or a name listed twice, ignoring case, is refused on
    the options page, naming it.
- **The first in the list is home** ("in" by default). tide for Chrome makes
  it at start. It can't be removed; putting another name first makes that
  one home. It holds the apps you keep open all day, and only theirs
  (below).
- **The others are made by naming them** (the name prompt, below) and
  follow the standing ones, in the order they were made. An empty one is
  removed once it isn't showing. One holding only windows you
  minimized isn't empty, and nor is one holding a window a restart hasn't
  brought back yet (§14.2).
  - A name dropped from the standing list is an ordinary workspace from
    then on *(a guess)*.
- **Before names**, tide for Chrome stored nine numbered workspaces. A state in
  that shape is named as it loads: workspace 1 becomes home, and each
  other one holding a window or showing keeps its number as its name,
  after the standing ones, in number order *(a guess)*. The empty hidden
  ones go.
- **A name** is one line, trimmed, at most 32 characters, with no quotes
  (`"`, `'`, `` ` ``), backslashes, `@` or control characters, as on tide for Linux. It
  reaches storage, the badge, the pages and logs, so nothing needs quoting,
  and tide for Linux keeps `@` for a monitor's part of a workspace, with the standing
  list shared.
  Names are compared ignoring case, and keep the case they were made
  with, so `RE` is the standing `re`.
- **One workspace shows at a time, on every display,** as tide for Linux's spans
  every monitor (tide for Linux §6.5) and tide for macOS's every display (tide for macOS §6.1).
  - Each window belongs to a display as well as a workspace: the one it
    opened on, or you moved it to. A workspace's windows on one display
    are its **part** there, tiled on that display.
  - A switch shows every display's part. Focus stays on the display you
    were on: the workspace's focused window if it's there, else the one
    there you were in last, else the first tiled there.
  - A display with no window in the part showing gets a home page (§6.2).
  - The stack keys (`focus-next`, `move-next`, `swap-master`) work within
    the focused window's part.
  - **Swap with the master, held,** chooses the window first, as tide for
    Linux's `Alt+Tab` (tide for Linux §6.6). The first press notes the
    focused window and moves nothing. Each further press moves focus to
    the next tiled window in the part, in layout order, round from the end.
    Chrome can't hear `Search` come up, so a half-second pause after the
    last press makes the choice: the focused window becomes the master, or
    stays if focus moved and it's the master already. A tap is the plain
    swap, made after the pause. Another key in the pause makes the choice
    first. Focus anywhere but where the presses left it by then (outside
    Chrome, on a window tide doesn't manage or tile, on another workspace
    or display, or moved some other way) moves nothing. The pause is a timer in the service
    worker, which Chrome keeps awake well past half a second after a key;
    a worker stopped in it forgets the choice, so nothing moves.
  - **Each part has its own layout,** `mfact` and master count, as tide for Linux's
    and tide for macOS's do: the layout keys change only the part on the display
    you're on. A part's layout left unset is its display's default. A
    display that goes away keeps its parts' settings for when it's back.
  - A workspace stored with one layout for all its displays gives that
    layout to each of its parts as it's first used.
  - **A display that goes away** hands its windows to the first display
    left, in the same workspaces, each remembering where it was. When that
    display comes back, each goes back there, unless you moved it to
    another display meanwhile. A new display starts with an empty part.
  - A state stored when each display showed its own workspace loads with
    the first display's showing on all of them, each window on the display
    that showed its workspace; the rest are placed where they are.
- Each workspace stores, in `chrome.storage.local` (§14.2):
  - its windows in tile order;
  - each display's part's layout, `mfact` and master count;
  - its focused window.
- Each window belongs to exactly one workspace, and carries one flag:
  **minimized by you**, set when it's minimized while its workspace is
  showing.
- A new window joins the workspace showing, in the part of the display it
  opens on, except a window of one of home's apps, which always joins
  home. The workspace showing stays put, so it's hidden if home isn't
  showing, as a window moved there is.

**Each workspace's apps** are the web apps you keep open on a workspace:
configured per workspace in `workspaceSettings`' `startApps` (below). For
home (`standing[0]`), when `workspaceSettings` doesn't set home's
`startApps`, top-level `homeApps` stays as a fallback (excluding any app
claimed by another workspace's `startApps`): the app keys' Chat, Calendar
and YouTube Music by default (`["app-chat", "app-calendar", "app-music"]`).
§9.1 has no mail key, so mail is one only once an app key is given its
site. A window is one of them when its active tab's URL is on that app's
site, as the app keys find an existing window (§9.1). Without tab search,
none is (§14.1). A name that isn't one of the app keys, or one listed
twice, is refused, naming the setting.

- An app key for one of them opens its window on its configured workspace,
  and that workspace shows with it, since you asked for it and it takes
  focus *(a guess)*.

**Each workspace's settings** are a shared setting beside those,
`workspaceSettings`, keyed by workspace name, as tide for Linux and tide for macOS key
theirs:

```json
{ "in": { "askForName": true, "startApps": ["app-calendar", "app-chat"], "pinnedApps": ["app-calendar", "app-chat"] }, "mu": { "startApps": ["app-music"] } }
```

- Names are matched ignoring case, as everywhere. A name that can't be
  one, one listed twice, a field that isn't `askForName`, `startApps` or
  `pinnedApps`, an `askForName` that isn't true or false, a `startApps` or
  `pinnedApps` that `homeApps` would refuse, or an app key listed in two
  workspaces' `startApps`, is refused, naming the setting.
- **Unset** (`null`, the default) no workspace asks, nothing is pinned,
  and home falls back to `homeApps`. **Set**, a workspace it leaves out,
  or a field it leaves out, is off (except home's `homeApps` fallback when
  home's `startApps` is unset). Asking stays off until you turn it on,
  since a prompt over each new window gets in the way.
- **`askForName`**: a new window on that workspace asks for a workspace
  (the name prompt, below). An app in any workspace's `startApps` (or
  home's `homeApps` fallback) joins its workspace and never asks.
- **`startApps`**, app keys as `homeApps` names them: their windows join
  that workspace (creating it if needed) and never trigger `askForName`.
- **`pinnedApps`**, app keys as `homeApps` names them, matched to windows
  by site the same way: on tide for Linux and tide for macOS, a pinned app's window on that
  workspace can't be closed by the desktop's close keys. tide for Chrome can't
  refuse a close. Chrome's `Ctrl+W`, `Ctrl+Shift+W` (§7.1) and a window's
  close button never reach an extension, and `windows.onRemoved` fires
  only once the window has gone. So tide for Chrome **reopens** it instead:
  - The window closed was on that workspace, and tide for Chrome last saw that
    app's site in it. `onRemoved` gives no tabs, so each sync and each
    page load keeps every window's app, and keeps it while Chrome hides
    the address (no tab search, §14.1). A window tide for Chrome opened for an app
    key knows its app.
  - It reopens a second after the close, as its app key opens it (an
    app popup, §9.1), but unfocused, at the end of that workspace's stack
    on the display it closed on. Focus and the workspace showing don't
    change; on a hidden workspace it opens hidden.
  - It doesn't reopen when the workspace still has a window of that app,
    or when the pin came out meanwhile. Nor when the close isn't yours to
    undo: while a restart brings windows back (§14.2), when no window but
    tide for Chrome's own (home pages, the dashboard) is left by the time it's
    due (the browser closing, which also ends the worker first), or when a
    display went in that sync. A browser window with the settings in a
    tab is a browser window.
    tide for Chrome's own pages are never an app's.
  - It reopens at most 3 times a minute for each app on each workspace,
    counting only closes it reopened. A fourth in that minute stays
    closed, and the worker's log says so, so a site that keeps closing
    itself can't loop. An app moved to
    another workspace and closed there doesn't reopen, unless it's pinned
    there too.

**The name prompt** is tide for Linux's (tide for Linux §6.5), on the dashboard (§8.1), since
an extension page is the only place tide for Chrome can take typing:

- It's the dashboard opened on its **Workspaces** scope, with the field
  asking for a name: the typed name first, when no workspace has it yet,
  then the workspaces that match it, scored as the launcher scores, a name
  typed in any case first. Enter on the top row makes a new name; `↓`
  picks an existing one. A typed name that can't be one (above) shows why
  in that first row, which Enter can't take.
- **`Search+W`** (tide for Linux: `Super+Return`) opens it to go to a workspace,
  moving no window. Enter shows the workspace, making it if it's new; Esc
  stays put. Home is offered.
- **`Search+Shift+W`** (tide for Linux: `Super+Shift+Return`) opens it for the
  focused window, or, from the dashboard, the window you were last in. Enter
  moves the window there, making the workspace if it's new, and shows it;
  Esc leaves it. Home is listed for every window, one of its apps' or
  not, so an app closed there can be put back. This prompt keeps to
  Workspaces: no other chip, and Tab stays. With no window to move, as on
  an empty workspace, the key does nothing.
- **A new window on a workspace that asks** (`askForName`, above; none
  by default) that isn't one of home's apps opens it too,
  once the window is focused, with the field starting as the window's
  short name, selected, so typing replaces it. Until you type, it filters
  nothing: every workspace follows it, in bar order. Enter moves the window
  there; Esc leaves it where it is, since tide for Chrome can't close a window politely
  *(differs from tide for Linux, whose Esc closes it)*.
  - It's `Search+Shift+W`'s prompt for that window, on the window's
    display.
  - tide for Chrome never takes focus, so a window that opens unfocused asks when
    it's first focused. Each window asks once: a prompt you close, or
    click away from, isn't asked again.
  - Only a tab window or an installed app's own window asks. A popup, a
    dialog, an app key's window, chromeOS's system apps (Settings, Files,
    Camera) and anything tide for Chrome doesn't manage never do. A system app
    reports as an app too, so an app window asks only when its page is a
    website, and without tab search none does (§14.1). Nor do the windows open when tide for Chrome starts, or those a
    restart brings back (§14.2), which aren't new.
  - A window that left for a workspace that doesn't ask before it was
    focused doesn't ask.
  - **The short name** is the first word of its active tab's title, as
    tide for Linux's short name without `namePatterns` *(a guess, to confirm)*.
    Punctuation clinging to the word's end goes (`.` `,` `:` `;` `!` `?`
    `|` `…` and dashes), and a word with no letter or digit is passed
    over. Characters a name can't hold go, and a word over 32 characters
    is cut, so it's always a name. A title with no word, or a page that
    isn't a website, such as the new tab page's "New Tab", starts the
    field empty. The title is the one when the prompt opens: unlike
    tide for Linux's, it doesn't follow a title that changes after.
  - Esc while the field still holds the name it started with closes the
    prompt at once *(a guess)*; typed text is cleared first, as elsewhere.
- One prompt at a time. Its key again closes it, as the dashboard's does,
  and another of these keys, or the dashboard's, takes its place *(a
  guess)*. A new window's prompt asked for while any dashboard is open
  waits its turn, in order, and opens once that one closes. It opens
  where you are, without bringing home back, the field naming the window
  *(a guess)*. One whose window closed or left for a workspace that
  doesn't ask meanwhile goes unasked, as does one whose workspace stopped
  asking.

**`Search+Home`** shows home, and **`Search+End`** the last workspace
other than home you showed, as tide for Linux's `Super+Home` and `Super+End`: from
home the last one, from any other the one before it, skipping one removed
since.
**`Search+1…9`** shows the Nth workspace in bar order, so `Search+1` is
home, and **`Search+Shift+1…9`** moves the focused window to the Nth,
staying put, as tide for Linux's `Super+1…9` (tide for Linux §6.6). A number past the last
workspace does nothing. **`Search+0`** and **`Search+Shift+0`** do the
same for the last workspace in bar order, as tide for Linux's `Super+0`.

**`Search+Page Up`** and **`Page Down`** show the previous and next
workspace in bar order that has a window, as tide for Linux's `Super+PgUp` and
`PgDn` do: an empty one, standing or made, or one whose only windows you
minimized, is passed over. They stop at either end, where tide for Linux's and
tide for macOS's wrap round, and with no workspace that way with a window they do
nothing. **`Search+Shift+Page Up`** and **`Page Down`** send the focused
window to the very next, empty or not, and stay put. They stop at either
end too, where tide for Linux's wrap round and follow the window.

**One rule decides what's on screen.** A window is shown if and only if its
workspace is showing on some display and you haven't minimized it.

- Every operation below changes only the state: which workspace shows,
  and which workspace and display each window belongs to.
- Then one **reconcile** step makes the screen match the rule. It restores
  the windows that should show, in tile order, and only then minimizes the
  ones that shouldn't, so the screen never goes empty in between. Then it
  retiles each display's part.
- Nothing minimizes or restores a window any other way. That's what keeps
  the cases consistent, including two displays and windows you minimized
  yourself.

| Operation | State change | Focus |
|---|---|---|
| **Show** workspace W: `Search+W`'s prompt, the Workspaces scope, `Search+Home`, `Search+End`, `Search+1…9`, `Search+0`, `Search+Page Up` and `Page Down`, a click on the bar | Every display shows its part of W, making W if it's new. | W's window on your display (above) |
| **Move** a window to W: `Search+Shift+W`'s prompt, which then shows W; `Search+Shift+1…9`, `Search+Shift+0` and `Search+Shift+Page Up` and `Page Down`, which stay put | The window moves to the end of W's stack, keeping its display, a new name making W first, at the end of the list. If W is showing, the window stays; if not, it's hidden. | the prompt: that window, as tide for Linux's move; the keys: stays put, as tide for Linux's `Super+Shift+1…9` |
| **Activate** a window: a tab from the launcher (§9.4), a window on its Attention scope (§10.3), a card in the overview (§6.5) | If its workspace isn't showing, show it, as Show W. Clear the window's minimized-by-you flag and its attention mark. | that window |
| **Moved to another display** by you: the native `Search+Alt+M`, or a drag ending with the window's center on another display, seen as an `onBoundsChanged` tide for Chrome didn't cause | The window belongs to that display from now on, at the end of its part, in the same workspace. A window chromeOS moves off a display that went, or tide for Chrome hands back, isn't one. | that window |
| **Minimize** by you | Set the flag. | chromeOS picks |
| **Restore** by you: any un-minimize tide for Chrome didn't cause, from the shelf or Alt+Tab | Clear the window's minimized-by-you flag. If its workspace is hidden, this is Activate, so the workspace comes with it. | that window |

### 6.2 Empty workspaces get a home page

Keys work only while a Chrome window has focus (§2.2), so an empty
workspace, or a display with nothing in its part of the workspace showing
(§6.1), would strand you: no window, no keys. tide for Chrome opens its **home
page** there instead: an extension page in a `popup` window, opened on that
display and then made full screen. It shows:

- the bar (§8.1), across the top or the bottom;
- the launcher (§9.4), focused on its **Launch** scope, ready to type;
- every zone's day, the next clock change and a month calendar (§8.2).

Full screen is the point: a `popup` window otherwise carries chromeOS's
caption bar and possibly a read-only address strip above tide for Chrome's own bar,
which no extension can remove. While the page shows, the shelf is hidden.

The home page takes the keys and doesn't tile. It closes when a real window
arrives, and is never counted as one. If chromeOS shows its "hold Esc to
exit full screen" bubble when it opens is *(unverified)* for extension
windows.

One you close stays closed until its display shows another empty part. One
that went with the browser's restart, or with tide for Chrome reloading or
updating, which closes its pages, wasn't closed by you, so it opens again.
Nor was one whose display went (§6.1): when that display is back with
nothing to show, it has a home page again.
A flag in `chrome.storage.session`, which both empty, tells the two apart
(§14.2). Whether chromeOS also restores the old home page after a restart
is *(unverified)*.

### 6.3 Where it can't reach

- **Android and Linux windows** stay visible on every workspace and aren't
  tiled. tide for Chrome's work area is still the display's, so they overlap tiles.
  Most people will keep them on the native snap keys.
- **Overview** shows every window, minimized ones included *(unverified)*.
- **Native desks**: the setup checklist removes all but one, so a stray
  `Search+]` has nowhere to go. A desk-aware design is open question 1.

### 6.4 What won't play nice

Beyond Android and Linux apps, from Chromium's and Secure Shell's source
*(each unverified on a device)*:

| Thing | What happens | What to do |
|---|---|---|
| **Secure Shell**, from its toolbar popup | A `popup` window. Tiled by tide for Chrome's Secure Shell rule (§5.4); tide for Chrome's keys work. | Fine as is. |
| **Secure Shell**, from "New session" (Ctrl+Shift+N) | An app popup: tiled, but the terminal swallows every Ctrl, Alt and Search combo, so tide for Chrome's keys go dead while it has focus. | Open connections from the toolbar popup or as tabs, or add pass-through keybindings in Secure Shell's options. |
| **Secure Shell**, Shift-click or as a tab | A normal window or tab: tiles, keys work. | Fine. |
| **chromeOS's system apps** (Files, Settings, Camera) | Report as `app`, so they tile like web apps, except Settings, which floats (§5.4), with the page-first keys of §2.2. None asks for a workspace (§6.1). | Fine; expect the odd key to be eaten. |
| **The Terminal system app** | The same terminal as Secure Shell: it tiles, and tide for Chrome's keys go dead in it. | Use Secure Shell from its popup, or Crostini's terminal (§12). |
| **Document picture-in-picture** (a call's pop-out) | Always on top, refuses minimizing; tide for Chrome leaves it alone on every workspace. | Fine; it floats over everything, as it should. |
| **Video picture-in-picture** | Invisible to tide for Chrome; floats over everything. | Fine. |
| **Chrome Apps** (the old `chrome.app.window` kind) | Invisible to other extensions: untiled, on every workspace. | Use the web app instead. |
| **Steam, Parallels** | VM windows, invisible like Linux apps: untiled, on every workspace, keys dead while focused. | Keep them full screen, or on native desks you don't switch. |
| **Incognito windows** | Invisible unless tide for Chrome is allowed in Incognito: untiled, on every workspace. | Allow tide for Chrome in Incognito at `chrome://extensions`. |
| **A second signed-in user, or Guest** | That user's windows are invisible: tide for Chrome can't manage them. | One user per session. |
| **Full-screen video** | tide for Chrome leaves full-screen windows alone (§5.1). | Fine. |
| **Extension popups, the side panel** | Not windows; unaffected. | Fine. |

A window that refuses a state change (a locked full-screen kiosk window, say)
is logged and skipped, so it can't stop the rest of a workspace switch.
tide for Chrome then stops managing it, like an always-on-top window, so it isn't read
as a window you restored by hand on the next event.

### 6.5 The overview

**Built** (2026-11-09), tested only with FakeChrome and the smoke test. It
follows tide for macOS's (tide for macOS §6.9). chromeOS's own Overview shows
every workspace's windows mixed together, the parked ones among them
(§6.3), so tide has its own.

- **What it is:** tide's page `src/overview.html`, full screen over the
  focused display, opened as the dashboard is (§8.1). `overview.js` makes
  the cards from tide's stored state and Chrome's windows;
  `overviewview.js` shows them, on the dashboard's stylesheet.
- **The groups:** each workspace with a window tide manages is a group,
  headed by its name. The one showing comes first, then the rest in bar
  order. The one showing is listed even with no windows, and says so.
- **The cards:** every window tide manages on that workspace, on any
  display: each display's in turn, its tiles in stack order, then its
  floats. Each has its picture, else its favicon, then its title and its
  app: the app key's app it belongs to, else "Browser window", with its
  tab count, else its site. One you minimized says so.
- **Pictures** (`src/pictures.js`). `tabs.captureVisibleTab` captures a
  window's active tab only while it shows, and tide parks the other
  workspaces' windows by minimizing them (§6.1). So tide takes each
  window's picture while it shows and keeps the latest:
  - the window you're in, just before a switch hides it, and as the
    overview opens;
  - in the background, each window showing whose picture is over 15
    seconds old, one every 600 ms, since Chrome allows two captures a
    second (`MAX_CAPTURE_VISIBLE_TAB_CALLS_PER_SECOND`), and none while a
    page of tide's covers them;
  - shrunk to 480 px wide in the worker (`OffscreenCanvas`), kept in
    `storage.session` by window, and dropped when the window closes.
  A capture needs all-sites access or activeTab
  (`PermissionsData::CanCaptureVisiblePage`). activeTab lasts only for a
  tab you clicked tide's button in, so pictures use dimming's optional
  `<all_urls>` (§10.1); tide asks for nothing more. Without it the cards
  show favicons, and the footer says so, linking to Extras. `chrome://`
  pages and the Web Store can't be captured, so those windows show their
  icon too.
- **Titles and favicons need tab search or all-sites access** (§14.1).
  Without either, a card names its app, and the footer says so.
- **Choosing:**
  - A click on a card, or the arrows and Enter, goes to that window: its
    workspace comes with it, and one you minimized is restored (Activate,
    §6.1). The arrows step through the cards in order, starting on the
    window you were in.
  - A click on a group's header shows that workspace.
  - Typing filters the cards by title and app with the launcher's fuzzy
    match (§9.4). Backspace takes a letter back.
- **Closing:** Esc, its key again, a click on empty space, or a click on
  another window. The dashboard's key swaps it for the dashboard, and back.
- **Its key isn't settled** (open question 5). tide for Linux has no
  overview key yet (tide for Linux §8.7), and tide for macOS's is Ctrl+Up.
  Here `Search+W` is the name prompt (§6.1), so the `overview` command has
  no default key, and Chrome's four suggested keys are taken anyway
  (§7.1). Bind one at `chrome://extensions/shortcuts`,
  or open it from the dashboard: Launch and Actions find "Overview of
  every workspace's windows".
- **The page talks to tide** as the dashboard does: it reads `state` from
  `storage.local` and the pictures from `storage.session`, and sends
  `{ activate: id }` or `{ workspace: name }`, which tide takes only from
  its own pages.
- **Unchecked on a Chromebook:** that `captureVisibleTab` works for app
  windows and tide's app popups as for browser windows; how long a capture
  takes, which a switch waits for; that a capture just before minimizing
  shows the window as it was, not mid-animation; whether a window partly
  under another captures its own contents; the page's look; and whether
  chromeOS's full-screen bubble shows as it opens, as for the dashboard.
  Each unfocused window's picture is dimmed, if dimming is on.

## 7. Keys

### 7.1 The map

tide for Linux's keys, with Search for Super, are in one table with every
platform's: tide for Linux's SPEC.md §6.6, whose chromeOS column is this
extension's. This section keeps what's tide for Chrome's alone: how each
key is bound, and the keys that differ, with why.

**How they're bound:**
- **tide for Chrome's commands**, about 50, are in `manifest.json`. Four
  ship with suggested keys: `Search+A` for attention, as tide for Linux's
  `Super+A` is bound from the start, and the three used most, `Search+J`,
  `Search+K` and `Search+Space` for the dashboard. Off chromeOS they're
  `Alt+Shift+U`, `J`, `K` and `Space`. Attention was `Search+Tab` until
  2026-11-14; whether Chrome moves an install's binding to the new
  suggestion on update is *(unverified)*. You bind the rest once at
  `chrome://extensions/shortcuts`; some, like the overview and going to
  the next window wanting attention (§10.3), have no key until you give
  them one. The keys checklist (§7.4, on the
  Keyboard page) lists every unbound command and opens that page.
- **chromeOS's own:** tap Search for the launcher, `Search+L` to lock,
  `Search+Alt+M` to move the window to the other display, `Alt+=` to
  maximize, the fullscreen key, and screen capture (§2.4, §11).
- **The Shortcuts app:** `Search+Shift+N` for the notification center, if
  the action is editable *(unverified)*.
- **Chrome's own:** `Ctrl+Shift+W` closes the window.
- **App letters** (§9) open or focus an app; they're commands too.

**Keys that differ** from tide for Linux's:

| Action | tide for Chrome | tide for Linux | Why |
|---|---|---|---|
| go to a workspace / move the window to one, by name (§6.1) | `Search+W` / `Search+Shift+W` | `Super+Return` / `Super+Shift+Return` | Chrome can't bind Return (§7.3) |
| grow / shrink the master | `Search+N` / `Search+H` | `Super+\` / `Super+/` | Chrome can't bind `\` or `/` |
| add / remove a master | `Search+I` / `Search+D`, dwm's letters | `Super+=` / `Super+-` | Chrome can't bind `=` or `-`; `Search+D` once dictation's shortcut is removed (§7.2) |
| monocle | `Search+O` alone | ``Super+` `` or `Super+O` | Chrome can't bind a backtick |
| close the window | Chrome's `Ctrl+Shift+W` | `Super+Backspace` | Chrome can't bind Backspace |
| swap with the master, held to choose the window (§6.1) | `Search+Shift+M`, M for master | `Alt+Tab` | chromeOS keeps `Alt+Tab` for cycling windows |
| maximize / fullscreen | chromeOS's `Alt+=` / the fullscreen key | `Super+X` / `Super+Shift+X` | no command here; chromeOS's own work |
| focus / move the window that way | none | `Super` and an arrow, with Shift | chromeOS keeps `Search` and an arrow (§7.2) |
| the dashboard: tide for Chrome's bar and launcher, full screen (§8.1) | `Search+Space` | `Super+Space`, the launcher | tide for Chrome's launcher is the dashboard's |
| the overview of every workspace's windows (§6.5) | none yet, bound by hand | none yet; tide for macOS: `Ctrl+Up` | its key isn't settled |
| keep awake (§11), as the bar's cup does | `Search+S` | `Super+S` | the same key, once select to speak is removed (§7.2) |
| report a bug (§14.7) | `Search+Shift+B`, bound by hand | `Super+Alt+B` | Chrome refuses Alt with Search (§7.3); Shift marks a rare action |

The seven keys the Commands API can't carry (§2.2) move by §7.3's rule.
tide for Linux's `Super+Shift+M` is mic mute, which has no tide for
Chrome key. Chrome's close is one no extension can refuse, so a
workspace's pinned apps (§6.1) close as any window does, then reopen.
Maximize, fullscreen and restore were to go on `Search+Up`,
`Search+Shift+Up` and `Search+Down` in the Shortcuts app, but chromeOS
turns those into Page Up and Page Down below it (§7.2, §7.3).

### 7.2 Conflicts to settle in M2

chromeOS uses Search as its remapping key, and some tide for Linux combos land on
those remaps. Each must be checked on a device, and the answer goes in this
table:

| Combo | chromeOS default | Plan |
|---|---|---|
| Search+Left / Right, and with Shift | Home / End, and Shift to select to the beginning or end of the line, remapped before Chrome sees them, so `chrome://extensions/shortcuts` refuses Search+Right and Search+Shift+Right ("include Ctrl, Alt, or Search") | the Shortcuts app lists them as the beginning and end of line under Text, but can't edit them; so Search+Page Down / Page Up, which the shortcuts page accepts, step the workspaces |
| Search+Up / Down | Page Up / Down, at the keyboard level: the Shortcuts app doesn't list them, and the shortcuts page refuses them the same way | Search+Page Up / Page Down for the workspace steps |
| Search+1…= | F1–F12 when "top row as function keys" is off *(unverified on current builds)* | turn the setting off; else Alt+Shift+1…9 |
| Search+Shift+G | Snap Group | unbind in the Shortcuts app, freeing it for the third profile |
| Search+Shift+D | minimize Snap Group | keep; tide for Chrome doesn't use it (remove a master is Search+D) |
| Search+Space | none known *(unverified)* | keep |
| Search+Shift+Space | emoji picker | removable; tide for Chrome doesn't use it (monocle is Search+O) |
| Search+C | calendar panel | remove it in the Shortcuts app (Device), freeing it for app 1 |
| Search+M | microphone mute | remove it in the Shortcuts app (Device), freeing it for app 3 |
| Search+X | picture-in-picture | keep; tide for Chrome doesn't use it |
| Search+F | Quick Insert | remove it in the Shortcuts app, freeing it for the second profile (§9.2) |
| Search+V | clipboard history | keep; tide for Chrome doesn't use it |
| Search+Backspace | Delete, locked | keep; tide for Chrome doesn't use it |
| Search+Z, Search+Alt+F | layout menu, float | keep; they don't clash |
| Search+Alt+M | move the window to another display | keep; tide for Chrome follows the move (§6.1) |
| Search+/ and Search+= on Dvorak (Search+[ and ] on QWERTY) | the desk to the left and right | keep; with one desk (§6.3) they do nothing, and tide for Chrome doesn't use them |
| Search+Shift+A | assign the window to all desks | keep; tide for Chrome doesn't use it |
| Search+D | dictation | remove it in the Shortcuts app, under Accessibility, to use Search+D |
| Search+S | select to speak | remove it in the Shortcuts app, under Accessibility, for keep awake, as tide for Linux's and tide for macOS's `Super+S` *(untried: it may be locked)* |
| Search+I | none | free; tide for Chrome's add-a-master key |

The Shortcuts app's settings are in Settings › Keyboard and inputs ›
View keyboard shortcuts; Calendar and microphone mute (under Device), the emoji picker and
Quick Insert are editable there; Search+Left / Right are listed under Text but locked. A padlock marks a shortcut that can't be changed; an editable one shows a pencil on hover. chromeOS takes its own shortcuts before Chrome sees them, so a
tide for Chrome key on one does nothing until it's removed there.

Whatever moves to Alt+Shift moves as a set, so the map stays learnable.

### 7.3 Keys tide for Chrome can bind

Chrome binds an extension command only to a letter, a digit, Comma, Period,
Space, Tab, an arrow, Insert, Delete, Home, End, Page Up or Page Down, with
Search, Ctrl or Alt, and optionally Shift (`ui/base/accelerators/command.cc`).
So tide for Linux's `\` `/` `=` `-` `` ` ``, Return and Backspace can't be tide for Chrome keys at all.

The rule for choosing (maintainer, 2026-10-24): an action used often gets
Search and one key, no other modifier; Shift means moving the window (to a
workspace, along the stack), or marks a rare action like floating. T stays
reserved for the terminal.

This is every Search combo, from tide for Chrome's manifest and from trying them on a
Chromebook. **OS, removable** means chromeOS has it and the Shortcuts app
(§7.2) can take it off; **OS, locked** means it can't; a blank is untried.
Search+Ctrl is allowed too, and untried unless listed.

**Search+Alt can't be an extension key.** Chrome reads Search as its
Command modifier, and refuses Alt with Command as it refuses Ctrl+Alt,
"because of AltGr": `HasValidModifierCombination` in
`ui/base/accelerators/command.cc`, whose `allow_ctrl_alt` defaults to
false, which `extensions/common/command.cc` keeps both for a manifest's
suggested key and for a key you set. So a manifest suggesting one fails to
install, and one typed at `chrome://extensions/shortcuts`, whose widget
lets it through on chromeOS, is saved as no key *(read from Chromium
`main`, `chrome/VERSION` major 160, on 2026-11-18; untried on a device)*.
The Search+Alt column is chromeOS's own. Those keys don't toggle Caps
Lock, which needs Search and Alt pressed and let go with nothing between
(`ash/accelerators/accelerator_capslock_state_machine.cc`).

| Key | Search+key | Search+Shift+key | Search+Alt+key |
|---|---|---|---|
| A | tide for Chrome: attention | OS: assign to all desks | |
| B | | tide for Chrome: report a bug (§14.7) | Chrome refuses it |
| C | tide for Chrome: app 1 (Chat); OS calendar panel, removable | tide for Chrome: app 2 (Calendar) | |
| D | tide for Chrome: remove a master; OS dictation, removable (Accessibility) | OS: minimize Snap Group (§7.2) | |
| E | | | |
| F | OS: Quick Insert, removable; tide for Chrome planned: second profile (§9.2) | tide for Chrome: toggle floating | OS: float |
| G | tide for Chrome: browser | OS: Snap Group; tide for Chrome planned: third profile | |
| H | tide for Chrome: shrink master; OS Explore app, removable | | |
| I | tide for Chrome: add a master | | |
| J | tide for Chrome: focus next | tide for Chrome: move down the stack | |
| K | tide for Chrome: focus previous | tide for Chrome: move up the stack | |
| L | OS: lock, editable, kept | | |
| M | tide for Chrome: app 3 (Meet); OS microphone mute, removable | tide for Chrome: swap with master | OS: move to other display |
| N | tide for Chrome: grow master | OS: notification center *(unverified)* | |
| O | tide for Chrome: monocle | | |
| P | | | |
| Q | | | |
| R | | | |
| S | tide for Chrome: keep awake; OS select to speak, removable *(untried)* | | |
| T | tide for Chrome: app 5 (Secure Shell, the terminal) | | |
| U | | | |
| V | OS: clipboard history | | |
| W | tide for Chrome: go to a workspace by name | tide for Chrome: move the window to a workspace by name | |
| X | OS: picture-in-picture | | |
| Y | tide for Chrome: app 4 (YouTube Music) | | |
| Z | OS: window layout menu | | |
| 1–9 | tide for Chrome: go to the Nth workspace | tide for Chrome: move the window to the Nth workspace | |
| 0 | tide for Chrome: go to the last workspace | tide for Chrome: move the window to the last workspace | |
| Comma | tide for Chrome: previous layout | | |
| Period | tide for Chrome: next layout | | |
| Space | tide for Chrome: dashboard | OS: emoji picker, removable | |
| Tab | free; only a manifest suggestion can bind it (§19.1) | | |
| Left / Right | OS, locked: Home / End | OS, locked: select to line start / end | |
| Up / Down | OS, locked: Page Up / Page Down | OS, locked | |
| Page Up / Down | tide for Chrome: previous / next workspace | tide for Chrome: send to previous / next workspace | |
| Home / End | tide for Chrome: home / the last other workspace | | |
| Insert / Delete | | | |

Search+Ctrl+S opens the Shortcuts app itself, and Search+Esc the task manager (Esc can't be a tide for Chrome key anyway). Search+S, Search+V, Search+X and Search+Z may be removable too: whether the
Shortcuts app shows them with a padlock is untried.

`commands.getAll` names a bound key as Chrome's menus do, not as a
manifest does: `Page Up`, `Page Down`, `Period`, `Comma`, `Left Arrow` and
the other arrows, `Ins` and `Del` (tried in Chromium 153 on Linux; on
chromeOS *(unverified)*). The keys checklist (§7.4) reads each as the
`PageUp`, `PageDown`, `.`, `,`, `Left`, `Insert` or `Delete` it suggests,
so a command on its suggested key shows as done.

### 7.4 Start from another window manager's keys

The keys checklist's **Start from** (tide, dwm, i3, sway, xmonad or bspwm)
picks whose keys it suggests, from tide for Linux's presets
(`src/keymaps.mjs`, a copy of tide for Linux's `shell/lib/keymaps.mjs`),
with Search for Super (`src/presets.js`). Chrome lets no extension set its
keys, so a preset changes only the suggestions: you bind them at
`chrome://extensions/shortcuts`, and a command is done once Chrome has
bound the key suggested, as with tide's own.

- Each of tide for Linux's binding names maps to the command here that does
  the same (`launcher` to the dashboard, `focus_down` to focus next, and so
  on). One with no command here is dropped: the terminal, close (Chrome's
  own), quit, reload, fullscreen (chromeOS's), focus and move left and
  right, resize mode, and `home_or_back` and `last_layout` (dwm's
  Super+Space, the layout used last), which no command here does.
- Of a binding's keys, the first Chrome can bind (§7.3) is suggested. If it
  has none, as with Return, `[` or a Search+arrow chromeOS keeps (§7.2),
  the command keeps this spec's key, and the keys checklist says why.
- No two commands are suggested one key: the preset's wins, and a command
  whose key it takes is suggested none, for you to choose. With i3,
  Search+D is the dashboard, so remove a master is yours to place.
- The choice is this Chromebook's, in `storage.local` (`keysPreset`), as
  Chrome's keys are.

## 8. Status, bar and clocks

### 8.1 No top bar

tide for Linux's bar can't be drawn: the shelf goes bottom, left or right, never top,
and an extension window has a caption and can't reserve space. A
**bar window** (a short popup that tide for Chrome tiles around) was considered and
rejected: it would have a title bar, take focus when clicked, and appear in
Alt+Tab and Overview.

Instead:

- **The shelf** at the bottom, as chromeOS puts it, holds the status area:
  network, volume, Bluetooth, battery, notifications and the local clock.
  That's tide for Linux's right-hand side, native.
- **tide for Chrome's toolbar icon**, tide for Linux's waves (see the top), shows the current
  workspace's name as its badge, cut to its first four characters, the
  most a badge shows, amber when another workspace holds a
  window wanting attention. The icon
  is on every browser window's toolbar and pinned, and is absent in web app
  windows, which have no toolbar.
- **tide for Chrome's dashboard**, from `Search+Space` or the toolbar icon, is the home
  page's sibling (§6.2), full screen over the focused display: the bar on
  top, or along the bottom with the setting (below), and the launcher
  (§9.4), opening on its
  **Tabs** scope for switching. It closes once you choose, on Esc, when you
  click away, or on its key again. It doesn't use Chrome's action popup,
  which is small, anchored to the toolbar and refused where there's no
  toolbar, as in web app windows ("Browser window has no toolbar",
  `extension_action_api.cc` `OpenPopupInBrowser`). If chromeOS's full-screen
  bubble shows on every open, the dashboard falls back to a large centered
  window *(unverified)*.
- **The bar**, on the dashboard and the home page alike, is tide for
  Linux's: its wave logo, the workspaces in its style (current, occupied,
  empty, and an inline amber dot beside the name when urgent, lifting an
  empty chip to the occupied fill), the layout symbol, the workspace's name,
  keep awake's cup (§11) and the clocks (§8.2).
- **The logo** is first on the left, as on tide for Linux's bar: tide for Linux's two waves
  in the accent blue, the icon 12px from the bar's edge and 8px from the
  first workspace. A tap on the dashboard's closes it, as its key does,
  since tide for Linux's logo closes an open launcher; on the home page, whose
  launcher is always there, it goes back to **Launch** with an empty
  query, ready to type.
- **No dead clicks in the bar.** The logo's click target reaches the
  bar's left edge, top and bottom, and halfway to the first workspace
  chip. Each chip's reaches the bar's top and bottom and halfway to the
  next chip. The clocks are one target, every zone's name and time
  and the gaps between them, the bar's height and out to its right edge.
  The launcher's scope chips meet halfway too. Under the pointer, the
  item's own cell shows as a rounded rect a shade darker than the bar in
  light, lighter in dark (`--hover`), as if half pressed: a chip with the
  space around it, the clocks as one row. It reaches at most 4px past each
  end, never the rest of the target, as tide for Linux's does, so the
  first chip, the logo and the clocks don't light up to the bar's edge.
  The rounding is drawn, not
  hit-tested, so it leaves no dead corners. tide for macOS's bar shares this
  stylesheet. Neither bar has an appearance (dark mode) button.
- **A right-click on a bar item opens its settings page,** as tide for Linux's
  bar opens a page (tide for Linux §7.1), in place of Chrome's menu
  (`BAR_SECTIONS` in `launcher.js`, kept in step with tide for Linux's
  `shell/lib/barsettings.mjs`): the workspaces and the title, which
  names the workspace here, open Workspaces, and the clocks Clocks. The
  logo, and the bar anywhere off its items, open the Bar page, as tide
  for Linux's do. Keep awake opens the first page, since tide for Chrome
  has no Idle page, which tide for Linux's opens.
- **The bar can sit along the bottom** of the dashboard and the home page,
  as tide for Linux's can along its monitor's (`barPosition`, `"top"` or
  `"bottom"`, the same key and values as tide for Linux's
  `appearance.json`). The options page's **Bar** page, after Appearance
  as in tide for Linux, sets it in its **Position** row, Top or Bottom,
  shared, and an open dashboard or home page moves the bar at once. At
  the bottom the page is mirrored top to bottom: the launcher sits above
  the bar, its field below the results with the best result next to it
  and the scope chips under it, so Up goes on to the next result; the
  clocks' panel and the extras open above the launcher, and the footer
  is on top. The page keeps the last place it drew the bar in
  `localStorage`, so it opens there rather than moving once the settings
  load. Tooltips are Chrome's own and go where Chrome puts them.
- **The bar's color is yours to set,** in light and dark mode, as tide
  for Linux's is (`lightBarColor` and `darkBarColor`, the same keys and
  values as its `appearance.json`): `#rrggbb` or `#rgb`, or `null` for
  the page's own. The bar's text stays the mode's, so a color must
  contrast with it by at least 7:1 (WCAG's AAA): a light color for light
  mode, a dark one for dark. Anything else is an error naming the
  setting. The Bar page's **Light background** and **Dark background**
  each have a color picker and Default, which takes the color out. A
  color the text can't be read on is refused, and the picker goes back.
  Both are shared, and an open dashboard or home page follows at once.
  The page keeps the last colors in `localStorage`, so it opens in them.
- **The bar's items go left, center or right,** as tide for Linux's do
  (tide for Linux §7.1; `barLayout`, the same key and values as its
  `appearance.json`): the logo, the workspaces (with the layout symbol),
  the title, keep awake, and the clocks, each in a zone in the order
  given, or hidden. By default the bar is as it was: the logo and the
  workspaces left, the title centered, keep awake and the clocks right.
  The clocks are an item of their own, as on tide for Linux, so they can
  sit left or in the center. They were once one item with keep awake: a
  layout from then, which doesn't name them, keeps them where keep awake
  is, shown or hidden with it. The center zone sits on the bar's true
  middle: with an odd number of shown items the bar is a grid of two equal
  sides and the center; with an even number the bar splits into two equal
  halves so the first half ends at the middle and the second half starts
  there, keeping centered workspaces pinned even as the workspace name
  changes or is empty. Either way the center moves over only when a side
  needs more than its half (`launcher.css`'s `.zone` and `.center-split`).
  The Bar page's **Layout** table lists the items by zone, Left, Center, then
  Right, each with a Show box and ↑ and ↓, which move it, past its
  zone's end into the next (`barlayout.js`, after tide for Linux's
  `shell/lib/barlayout.mjs`). It's shared, and an open dashboard or home
  page follows at once. The page keeps the last layout it drew in
  `localStorage`, as it keeps the bar's edge. A bar without zones, such as
  an older page's, gets them when the page loads.

### 8.2 Clocks

tide for Linux's clock rules, in the bar of the dashboard and the home page, with the detail under it (over it with the bar at the bottom, §8.1):

- `SF`, `NYC`, `LON` and local, 24-hour, tabular figures, as tide for
  Linux's `shell/lib/clocks.mjs` has them.
- Labels are fixed place names, not CLDR names.
- A zone matching the local zone ID is hidden.
- A different day shows `−1` / `+1`.
- Each zone has a 24-hour day/night/working-hours strip.
- The next DST change is named.
- A month calendar with ISO week numbers, Monday first, marks today and
  steps by month. It opens on today's month each time the detail does.
- Scrolling scrubs time in 15-minute steps.
- `Intl.DateTimeFormat` with `timeZoneName: "short"` gives the abbreviation.
  CLDR gives `GMT+1` for London in en-US, so tide for Chrome keeps tide for Linux's
  tzdata-abbreviation table instead.
- Settings: the same `{zone, label}` list as tide for Linux's `clocks.json`, synced
  (§13).
- **Which clocks are in the bar** is tide for Linux's setting too (tide for Linux §7.3): every
  zone is unless its entry says `"bar": false`, and the clock panel lists
  them all. The options page's **Bar** box on each clock sets it. Anything
  but `true` or `false` is an error that names the clock.

## 9. Launcher and app keys

### 9.1 Web apps

Each letter **opens a new window** of its app on the current workspace,
even when one is already open, as tide for Linux's and KDE's keys launch the app
(maintainer, 2026-10-24). Getting back to an open window is the launcher's
Tabs scope (§9.4) or `Search+A` (§10.3):

| Key | App | How |
|---|---|---|
| `Search+G` | browser | §9.1, browser windows |
| `Search+F` | browser, second profile | §9.2 |
| `Search+Shift+G` | browser, third profile | §9.2 |
| `Search+C` | Google Chat | installed web app |
| `Search+Shift+C` | Google Calendar | installed web app |
| `Search+M` | Google Meet | installed web app |
| `Search+Y` | YouTube Music | installed web app |
| `Search+T` | Secure Shell, as the terminal | its extension page, app 5 |
| *unbound* | apps 6 to 8 | off until you give each an app |

- **The eight app keys are slots.** Chrome fixes an extension's commands in
  its manifest, so `app-calendar`, `app-chat`, `app-meet` and `app-music`
  are named for their defaults, then `app-5` to `app-8`. The options page
  gives each any website or extension page (a name and an address), or
  none, which turns the key off. A site, or an extension, is one app's
  alone. Chrome binds no key to the new four: each is bound at
  `chrome://extensions/shortcuts`, Search+T suggested for app 5.
- **The terminal.** chromeOS's Terminal app is a `chrome-untrusted://`
  page, which Chrome won't let an extension open *(unverified on a
  device)*, so app 5 starts as Secure Shell's terminal page, which tiles
  like any app window. Settings saved before app 5 existed keep their
  four apps, and app 5 off. Their
  descriptions on `chrome://extensions/shortcuts` stay the manifest's, but
  the options page's keys checklist names each by its app ("Open Slack"),
  or "App 3, off".
- **Browser windows**, for `Search+G`: a new `type: "normal"` window, with
  `windows.create({})`. Profiles (`Search+F`, `Search+Shift+G`) follow
  §9.2.
- **Open**: tide for Chrome opens the address with
  `windows.create({url, type: "popup"})`, an app-like window without the
  browser's toolbar, but not the installed app. It records that window's
  ID (in `chrome.storage`, §14.2) as the app's, so it tiles like an app
  window (§5.1). Other popups still float.
- Opening the installed app itself, with `chrome.management.launchApp(id)`,
  would need the `management` permission and each app's ID. Whether it
  opens web apps, rather than only legacy Chrome Apps, is *(unverified)*,
  so it waits for M2.
- The app list is a setting: each key's name and address.

### 9.2 Profiles

`browser2` and `browser3` run Chrome with separate `--user-data-dir`s.
chromeOS has one Chrome profile per signed-in account. The choices are:

- **A second chromeOS account**, switched with Ctrl+Alt+, and .
  *(unverified)*. Its windows are invisible to tide for Chrome in the first account.
- **Chrome profiles inside the session**: reportedly gone with Lacros in
  M128 *(secondary:
  [Chrome Unboxed](https://chromeunboxed.com/lacros-is-gone-so-google-should-bring-account-switching-to-the-chromeos-browser/))*.
- **Linux Chrome in Crostini**, with `browser2`'s and `browser3`'s
  `--user-data-dir`s unchanged. They're real profiles, but Linux windows
  that tide for Chrome can't tile (§12).
- **Incognito or Guest** for throwaway use.

tide for Chrome binds the keys to whichever works, decided in M3.

### 9.3 Linux apps and the terminal

An extension can't start a Linux app. The keys that run Linux apps (`T`
terminal, `W` terminal on the workstation, `E` files, `N` notepad, `B`
headphones) use the **shelf**: pinned
in a fixed order, by hand (not a setup checklist item, as it's personal), and **Alt+1…8** launches shelf item N *(unverified on
current builds)*. If the Shortcuts app lets "launch shelf item N" take an
extra combo, `Search+T` and the rest map there; that's
*(unverified)* and is checked in M2.

### 9.4 The launcher

The native launcher stays: tap Search, type, Enter. It searches apps,
files, settings and the web. What's missing from tide for Linux §8:

- **Quick actions**: screenshot, lock and so on are native keys instead.
  chromeOS gives an extension no way to lock, log out, restart or shut
  down, so tide for Chrome's Actions scope has none of them.
- **Launcher scripts**: tide for Chrome's commands appear in it only as the extension
  itself.

tide for Chrome adds its own launcher on top, on the home page (§6.2) and the
dashboard (§8.1), for what the native one doesn't do: switching among open
tabs and running tide for Chrome's commands.

- **Five scopes**, in this order, switched by their chips, or Tab and
  Shift+Tab: **Launch** (the app keys' apps, each with its key, and Tide
  Settings), **Tabs** (every open tab but tide for Chrome's own, with its
  workspace), **Workspaces** (the name prompt, §6.1), **Attention** (the
  windows wanting attention, §10.3) and **Actions** (tide for Chrome's
  actions, then its commands). That's tide for Linux's switcher's order
  (tide for Linux §8.1), with Tabs for its Windows. The home page
  opens on Launch, the dashboard on Tabs, `Search+W` and
  `Search+Shift+W` open it on Workspaces, and `Search+A` on Attention.
  Without the `tabs` permission
  (§14.1) the dashboard opens on Launch too, and Tabs offers "Allow tab
  search". The page learns which from its address: `scope=workspaces` or
  `scope=attention`, and
  `move=1` for `Search+Shift+W`, with `allowHome=1` for a window of one
  of home's apps and `name=`, URL-encoded, for a new window's short name.
- **Tide Settings** is listed on Launch as an app, and opens the options
  page. Each of the page's sections is found from Launch by a query, by
  its name, by "Tide Settings", or, for less, by what it covers ("time
  zone" finds Clocks), and opens the page scrolled to it. Only the
  sections the page shows on this platform are found (§14.6). Chrome
  brings an open settings tab forward rather than opening another, so
  the section goes by session storage, `settingsSection`, which the page
  scrolls to and clears; an address's `#anchor` works too.
- **Actions** lists, with nothing typed, every action and then every
  command, not just the best eight: **Keep awake**, saying whether it's
  on; on chromeOS **Rename workspace**, which renames the current
  workspace inline (pre-filled with its name, updating `standing` and
  `workspaceSettings` too if it's standing, and refusing invalid names or
  other workspaces' names ignoring case); on chromeOS **Dim inactive
  windows**, on or off, which turns dimming on or off, or, without its
  access, asks Chrome for it first; **Report a bug** (§14.7); and
  **Reload tide**, which restarts the extension. Keep awake's and Report
  a bug's commands are these actions, so they aren't listed twice. A
  query in Launch finds actions and commands too.
- **Workspaces** lists every workspace in bar order, the standing ones
  even before they're made, each under tide for Linux's switcher's words: "current"
  for the one showing where you are, else "not made yet", "empty", or how
  many windows; home's starts "home · ". Enter shows the one chosen, as a
  click on the bar does. Its "Go to a workspace by name" command, chosen
  on Launch, goes to this scope.
- **Attention** lists every window wanting attention (§10.3), on any
  workspace, most recent first, each with its title and, after "window
  on", its workspace and its unread count. The title is its active tab's,
  else another of its tabs' that Chrome shows: without tab search, only
  the watched sites' titles show. Typing filters by title, or for less
  by workspace. Enter goes there (§6.1 Activate), which clears its mark;
  the others keep theirs. With none it says "No window wants attention",
  as tide for Linux's does. It has a chip only where the page is given
  tide for Chrome's marks, so a copy of the page on another host that
  gives none has no Attention scope. Its "Go to a window wanting
  attention" command, chosen on Launch, goes to this scope.
- **Fuzzy matching:** every query letter in order, with word starts and runs
  scoring higher, so "gc" finds Google Calendar. A tab matches by title,
  by the name of the app whose site it's on (so "calendar" finds Calendar's
  tabs), and, for less, by host. Ties go to the most recently used (`tab.lastAccessed`).
- **Empty query:** Launch lists only the apps and Tide Settings, as a
  start menu would; Tabs, tabs most recent first; Attention, every mark;
  Actions, the actions before the commands. A settings section shows
  only for a query.
- **Nothing in scope:** a query that matches nothing in its scope searches
  them all, so a tab still turns up from Launch.
- **Enter** goes there: a tab comes forward with its window and workspace
  (§6.1 Activate); an app or command runs as its key would, so an app
  opens a new window (§9.1). Arrows choose,
  Esc clears, then closes the dashboard.
- **The footer** names only the keys that work in the scope you're in, as
  tide for Linux's switcher footer does: Enter to run on Launch and Actions, to go there on
  Tabs, Workspaces and Attention, to move the window there in `Search+Shift+W`'s
  prompt, and to allow tab search on Tabs without it, where there's one row
  and so no arrows; Tab names the scope it switches to.

It only opens from a Chrome window or an empty workspace (§2.2): over an
Android or Linux app, tap Search for the native launcher instead.

Off chromeOS the dashboard and its launcher work too, with less in them
(§14.6).

## 10. Focus cue, focus and attention

### 10.1 Dimming inactive windows

- tide for Chrome injects a content script into the visible tab of every **unfocused**
  tiled window. It adds a full-page overlay at 12% black, ignoring the
  pointer, at the top of the stacking order: tide for Linux's dimming strength, and
  within the 10–15% of other desktops. The options page sets the
  strength, from 2% to 50% (§13).
- The focused window's overlay goes the instant focus arrives.
- No dimming when the workspace has one visible window, over fullscreen video,
  or in PiP, as in tide for Linux §6.2.
- **It covers the page only.** The tab strip, toolbar and the web app title
  bar stay undimmed. `chrome://` pages, the Web Store and the PDF viewer
  can't be injected, so they never dim.
- **It costs the "read and change all your data on all websites" permission**
  (`<all_urls>` host access plus `scripting`). That's the warning users
  rightly fear. So dimming is **optional**, off by default, and requested
  at runtime when you turn it on under Extras in the settings (§13).

### 10.2 Focus

- **Focus follows mouse is a chromeOS flag**, `#focus-follows-cursor`
  (`features::kFocusFollowsCursor`, "sloppyfocus"). It's off by default;
  on, the window under the pointer takes focus without a click and isn't
  raised. Chromium 158's `about_flags.cc` still lists it for chromeOS, with
  `expiry_milestone` 200 in `flag-metadata.json`. tide for Chrome can't turn a flag on,
  so the setup checklist links to it (§3.4). It works on a Chromebook with
  Chrome windows. Whether it reaches Android and Linux windows is
  *(unverified)*.
- tide for Chrome never focuses a window you didn't ask for. It focuses only on its
  own keys, a workspace switch, or a close (the next window in the stack).
- Whether a new window takes focus is chromeOS's call. Chrome windows you
  open do; tide for Linux's "a window from another app opens dimmed and urgent" has
  no equivalent.

### 10.3 Attention

Chrome on chromeOS doesn't raise urgency for web notifications, and tide for Chrome
can't see other sites' notifications. tide for Linux's §14.4 derives attention from
notifications; tide for Chrome derives it from **page titles** instead:

- Gmail, Chat and Calendar put an unread count in the title, like
  `Chat (3)`. A content script on the allowed sites, and only those,
  reads the title and tells tide for Chrome when the count goes up.
- tide for Chrome marks the window: the badge goes amber (§8.1), the workspace is
  marked in the bar, and `windows.update({drawAttention: true})` flashes
  its shelf icon.
- `Search+A` opens the dashboard on its Attention scope (§9.4), as tide
  for Linux's `Super+A` opens its switcher on Attention (tide for Linux
  §8.1): every marked window, on any workspace, most recent first. Enter
  activates one (§6.1), which clears its mark. With nothing marked, the
  list says so. The key again closes it (maintainer, 2026-11-14).
- "Go to the next window wanting attention" (`attention-next`) goes
  straight to the newest mark, on any workspace, as Enter on the top row
  of `Search+A`'s list would, and clears it, so the next press goes to the
  next. With nothing marked it does nothing. It has no key until you give
  it one, on every platform, as tide for Linux's `next_attention` has
  none (maintainer, 2026-11-15).
- A mark clears when the window is focused.
- **Counting an unread count as attention is deliberate.** tide for Linux
  and tide for macOS don't (tide for Linux §14.4), since a count rises with
  every message, wanted or not. tide for Chrome can't see a page's
  notifications, so a rising count is the one signal it has. TODO.md has
  a way to try notifications.
- The sites are a setting, **Unread counts**, with Gmail, Chat and
  Calendar to start with. Each needs its own access, asked for on the
  options page, without the all-sites warning. tide for Chrome registers the title
  script for each allowed site at runtime
  (`scripting.registerContentScripts`). Grants are per Chromebook while
  settings sync, so a site added elsewhere waits for its access here.

## 11. The rest of the desktop

All native, set from the setup checklist (§3.4). tide for Chrome owns none of it.

- **Notifications**: the chromeOS notification center keeps history and has
  Do Not Disturb. Chrome web notifications show there with the site.
  Automatic DND while presenting is *(unverified)*; if chromeOS doesn't,
  tide for Chrome doesn't either.
- **Idle and lock**:
  - Settings › Power picks what happens when idle (sleep, display off, or
    keep on) on charger and on battery. The display-off and lock delays are
    fixed by the OS *(unverified)*, so tide for Linux's 2:30 / 5:00 / 5:30 / 30:00
    timeline is approximated, not matched.
  - **Not there:** tide for Linux's On AC power and On battery power
    profiles (its SPEC.md §16). chromeOS gives an extension no power
    profile to set, and Settings › Power has none.
  - "Lock when sleeping" on, as tide for Linux locks before sleep.
  - **Keep awake** is tide for Chrome's: `Search+S`, a click on the cup on the
    bar of the dashboard and the home page, or the launcher's Keep awake,
    calls `chrome.power.requestKeepAwake("display")` until you turn
    it off, as tide for Linux's does. Meet already keeps the screen on by itself.
    - The cup is a cup of coffee, tide for Linux's and tide for macOS's icon: faint while
      off, in the accent color while on. Hovering it says "Keeping awake"
      or "Not keeping awake", tide for Linux's words, and so does the toolbar
      button's tooltip after each toggle.
    - tide for Linux's OSD has no equivalent, so `Search+S` itself shows nothing
      more: an extension's own notification would cost the
      `notifications` permission's install warning.
    - It lasts the browser session, in `storage.session`. A browser
      restart, a login, drops Chrome's request and empties that store
      together, so it's never left on across a login, as in tide for Linux.
      Reloading or updating tide for Chrome does both too.
    - tide for Linux's **presenter mode** (`Super+P`) isn't here: it's keep awake
      plus Do not disturb, and an extension can't reach chromeOS's Do not
      disturb, so it would be keep awake under another name. tide for Linux's mic
      hold has no equivalent either; Meet keeps the screen on itself.
- **Screenshots**: Ctrl+Show windows for the screen, Ctrl+Shift+Show
  windows for the capture tool's window and region modes. Shots are copied
  to the clipboard and saved to Downloads, as tide for Linux saves to
  `~/Pictures/Screenshots`; the save folder is a setting. The Shortcuts
  app adds `Print`-style combos if the keyboard has one.
- **Screen sharing**: Meet's picker offers a tab, a window or the whole
  screen. tide for Linux's 16:9 slice of an ultrawide has no native equivalent;
  sharing a window is the workaround, as tide for Linux's default on an ultrawide.
- **Theme**: Personalization › Dark mode › Auto follows sunset and sunrise.
  Chrome and web apps follow it. tide for Linux's fixed 07:00–19:00 schedule isn't
  offered *(unverified)*.
- **Keyboard**: US Dvorak; Caps Lock remapped to Escape or Ctrl (there's
  no Compose); key repeat in Settings.
- **Mouse**: Settings › Mouse, per device: swap primary button,
  speed 5 with acceleration on, and "Controlled scrolling" with scroll
  speed 5. §19.2 has the numbers and the finer route.
- **Fonts**: Ubuntu Mono inside Linux. chromeOS UI fonts aren't settable.

## 12. Linux apps (Crostini)

Crostini runs kitty, the shell config and the terminal tools, so `conf` and
`setup` apply there like on any Debian machine.

- Each Linux window is its own chromeOS window, managed by the OS and
  invisible to tide for Chrome. They get native snap and float, not tiling.
- **Nested tiling, as an option**: sway (or cage running kitty) inside one
  Sommelier window would tile Linux windows among themselves *(unverified:
  no report found of sway nested under Sommelier)*. The outer window is
  still a Linux window, invisible to tide for Chrome, so it doesn't join tide for Chrome's layouts
  or workspaces. It's placed with native snap or float, or kept
  fullscreen. It's worth trying only if Linux apps become the main work.
  Baguette, the containerless Crostini that is default for new installs from
  M147 *(secondary)*, lists graphics acceleration among things no longer
  supported, so a nested compositor may be slow.
- `setup` has a Crostini mode in `scripts` (§15, A.5): the packages, kitty and
  conf, without a desktop session.

## 13. Settings

- One **options page** with the same sidebar as tide for Linux's settings
  panel (tide for Linux §16) and tide for macOS's settings window: a
  sidebar on the left lists the pages under the headings Hardware, Windows
  and General, and the page chosen shows beside it, one at a time, under
  its title and what to know first. Each scrolls on its own. A page has
  tide for Linux's name where it's the same page: Mouse and Keyboard (the
  keys checklist) under Hardware; Layouts, Workspaces and Floating
  (§5.4) under Windows;
  Appearance (dimming strength), Bar (where the bar sits, §8.1),
  Notifications (unread counts), Clocks and Start at login under
  General. Chrome's own pages follow tide for Linux's in
  their group: Apps under Windows; Extras, Tabs in tide's switcher (Linux
  only), the Setup checklist, and Import and export at the end of General
  *(a guess)*. A page the platform hides (§14.6) isn't in the sidebar,
  nor is a group with none. `SETTINGS_SECTIONS` in `launcher.js` is the
  one list of pages, with each one's group, icon, name and words, so the
  sidebar and Launch (§9.4) agree. Up and Down in the sidebar move a page,
  over the headings, stopping at either end. The page opens on the first
  page; on Extras when tide is installed; and on the page an address's
  anchor (`#clocks-section`), Launch or the bar asks for, which shows at
  once in a page already open.
- Every change applies live; no reload.
- **Shared vs per-machine**, as tide for Linux's §16.1: `chrome.storage.sync` holds
  the shared settings, such as the apps, clocks, layouts, workspaces,
  float rules and the bar's place (`SHARED` in `src/settings.js` lists
  them). `chrome.storage.local` holds per-machine overrides
  (`PER_MACHINE`): the lone-window widths by aspect, the ultrawide
  threshold, the wheel step and Start at login. Layouts lists its two
  below the shared layouts, saying they stay on this Chromebook. Chrome's
  key bindings, the keys preset and the setup checklist's ticks are this
  Chromebook's too (§7.4). Objects merge key by key; lists replace whole.
- **Setting names** are tide for Linux's where the setting is the same
  (`clocks`, `standing`, `workspaceSettings`, `defaultMode`, `modes`,
  `ultrawideAspect`, `dimStrength`, `barPosition`, `barLayout`, `lightBarColor`,
  `darkBarColor`). Two differ:
  `homeApps` is tide for Linux's `inApps`, naming app keys rather than
  programs, and `singleRules` is its `single`, the same list of
  `{minAspect, width}`. "Mode" in a name means the layout.
- A bad value is an error on the options page naming the setting, and the
  last good value stays.
- Import and export as JSON, in the same shape as tide for Linux's
  `~/.config/tide/*.json`, so one clocks list and one layouts file serve
  both.
- A **search field** at the top of the sidebar, "Search settings", as tide
  for Linux's and tide for macOS's, has the keyboard when the page opens.
  Typing keeps the pages a query finds, each under its group's heading,
  and no heading with none left under it, using tide for Linux's matcher
  and its `searchedRows` (`src/settingssearch.js`, copied unchanged). A
  page is found by its name or by the words `SETTINGS_SECTIONS` says it
  covers, as Launch finds it (§9.4); every word typed must start a word
  there. A page the platform hides is never found. If the page showing
  isn't kept, the first kept shows; when none is, "No settings match"
  shows in the sidebar and the page showing stays. Up and Down in the
  field move among the pages kept. Esc clears the query, listing every
  page again and keeping the one showing; with the field empty, Esc
  closes the settings tab, as tide for Linux's panel closes, since an extension
  page may close its own tab with `window.close()`. A page an address,
  Launch or the bar asks for clears the search. tide for Linux opens a
  page found only by a part of it (Keyboard's shortcuts) scrolled there;
  tide for Chrome's pages have no such parts.
- **Built so far:** the clocks page (zones, labels, cities and order, and
  each zone's daytime and working hours), the apps page (each app key's
  name and address, beside the key Chrome has bound), the keys checklist
  (every command, the key this spec gives it and the key Chrome has bound,
  the unbound ones first, with a button to `chrome://extensions/shortcuts`;
  a command on another key counts as done; Start from suggests another
  window manager's keys instead, §7.4), the setup checklist (the
  chromeOS settings in §3.4, each with how to set it and, where it has
  one, a button to its `chrome://os-settings` page; you tick them off, as
  chromeOS can't be read, and the ticks stay in `storage.local`), the
  extra sites watched for
  attention (§10.3), dimming strength (2% to 50%,
  repainting what's already dimmed), the bar at the top or the bottom
  (§8.1), this Chromebook's
  layouts (the ultrawide threshold and the lone-window widths, kept in
  `storage.local`), this Chromebook's mouse wheel step, for the login
  reminder (§19.2), this Chromebook's Start at login list (below), the
  float rules and Floating now (§5.4), and import, export and reset of
  the shared settings.
  `src/settings.js` checks every value, and the dashboard and home page pick
  up a change at once through `storage.onChanged`; tide for Chrome reads its settings
  on each step. The Layouts page sets the layout a workspace starts in,
  on an ultrawide and on any other display, and each layout's main share
  and master count, under tide for Linux's names (`defaultMode`, `modes`), as
  tide for Linux's Layouts page does. A
  change reaches every workspace and replaces what the keys set there, as
  in tide for Linux.
  As on tide for Linux's Workspaces page, the Workspaces page lists the
  **standing workspaces** (`standing`, §6.1) and each workspace's own
  settings (`workspaceSettings`), both shared (legacy `homeApps` stays
  as home's fallback when home's `startApps` is unset):
  - The standing workspaces are a list of names, in order, the first
    marked "home", so moving another first makes it home. Each row has
    an edit pencil to the right of its name that opens an inline field
    to rename it; the arrows move one and × takes it out. One typed in
    the field at the foot ("Add a workspace, such as docs") is added at
    the end with Enter.
  - A name that can't be one, or another workspace's name ignoring case,
    is marked as you type, with why as its tooltip. Saving it is
    refused, and the page says why, naming the setting, as for any
    other. So is taking out the last one. A refused addition, move or
    removal is put back; a refused rename stays open in the field to
    fix, or Esc cancels it.
  - Renaming a standing workspace renames the workspace in place: its
    live windows, layout settings and `workspaceSettings` entry move to
    the new name (changing only case is allowed), and colliding with
    another standing or open ad-hoc workspace ignoring case is refused.
  - Below them, when any non-standing workspace is open, **Open
    workspaces** lists each one in bar order with an edit pencil to
    rename it inline through the same check.
  - Below them, each standing workspace (and any extra workspace in
    `workspaceSettings`) has its own box, "New windows ask for a
    workspace", a box for each app key under "Start here" (`startApps`,
    called by its app's name, §9.1, or "App 3, off" for a key with none,
    refusing an app already set on another workspace), and a box for each
    app key under "Pinned apps", saving `workspaceSettings` (§6.1), with
    a line saying a pinned app's window reopens if you close it. While
    `workspaceSettings` is unset every box is off except home's inherited
    `homeApps`, and a box changed saves only its own workspace's setting.
    A standing workspace added gets its own boxes, and one renamed keeps
    its boxes under the new name.
  The Floating page lists the float rules (§5.4) by site, as tide for
  Linux's does by class: arrows move one and × takes it out. A site typed
  at the foot ("meet.google.com", or any address on it) is added with
  Enter. One listed already is refused, saying why, and stays in the
  field to fix. A move or removal names its rule by place and site, so one
  from a page showing rules since changed elsewhere is refused.

### 13.1 Start at login

tide for Linux's Settings page of the same name runs commands once a login, and
starts each workspace's `startApps` as programs or web addresses. An extension can't run a
program, so tide for Chrome's list is web addresses alone.

- **Start at login on this Chromebook** lists the websites tide for Chrome opens
  each time you log in, in order. It's `startup` in `storage.local`, empty
  by default, since a machine's list is its own, as tide for Linux's
  `startup.local.json` is. It isn't in the JSON export, which is the
  shared settings.
- An address is typed and added with Enter, at the end. The arrows move
  one, and × takes it out. One that isn't an `http` or `https` address,
  or one listed already, is refused, and the page says why.
- **At login**, chromeOS starts Chrome and tide for Chrome hears
  `runtime.onStartup`. tide for Chrome then opens each address as an app key opens
  its app (§9.1): an app-like `popup` window that tide for Chrome tiles as an app
  window. They join the workspace showing, on the focused display, else
  the first, in the list's order, and none takes focus, as tide for Linux's
  background launches don't. An app in any workspace's `startApps` (or
  home's `homeApps` fallback, §6.1) joins its configured workspace, as
  tide for Linux's do.
- They're tracked from the moment they open, so a Start at login window
  never takes the place of a window Chrome is still restoring (§14.2).
- Chrome may restore a window on the same site as well, which then shows
  twice, as tide for Linux's web addresses do when Chrome reopens their windows
  itself.
- A window that can't open is logged and skipped, and the rest still
  open.
- A change takes effect at the next login. Nothing opens from the page.

## 14. The extension

### 14.1 Manifest

- MV3, service worker background, minimum Chrome version set to the M2
  device's.
- Permissions: `storage`, `system.display`, `scripting` and `power` (keep
  awake, §11), none with an install warning, so tiling and workspaces need
  nothing sensitive. (`management`, for opening the installed apps, would
  join them if M2 finds it opens web apps, §9.1.)
- Optional, each asked for from a click under **Extras**, at the end of
  General in the settings (§13), which a new install opens once. The dashboard also shows a
  card offering the extras still off, with an Allow button each, until
  you dismiss it (kept in `storage.local`). Turning unread counts for
  Gmail, Chat and Calendar off takes them out of the list, since
  all-sites access for dimming keeps their access:
  - `tabs`, for tab search (§9.4), matching windows after a restart
    (§14.2) and recognizing Secure Shell's popups (§6.4). Without it,
    Chrome hides each tab's address and title from tide for Chrome. So no
    float rule (§5.4) or home app (§6.1) finds its window, no app window
    asks for a workspace (§6.1), those popups float, and a restart loses
    workspaces.
  - Each unread-count site's own origin (§10.3). Gmail, Chat and Calendar
    are one Allow.
  - `<all_urls>`, for dimming inactive windows (§10.1). The overview's
    pictures of windows use it too (§6.5).
- On Linux only, `tabs` and `nativeMessaging` together, for tide for Linux's
  switcher (§14.6). They're asked for from their own Allow on the settings,
  never on chromeOS.

### 14.2 Living with the service worker

- **Every listener is registered synchronously at the top of the worker**,
  before any `await`, so the event that wakes a sleeping worker is handled.
  This is the fix for chrometile's likely first-key bug.
- **State goes to storage on every change**: workspaces, tile order, float
  list, attention marks. Use `chrome.storage.session` for what dies with the
  browser and `chrome.storage.local` for what survives a restart.
- On wake, tide for Chrome reconciles stored state with `windows.getAll`: unknown
  windows join the current workspace; vanished ones are dropped.
- Window IDs change across a browser restart. tide for Chrome stores each window's tab
  URLs with its place, refreshed as pages load, and knows a restart when none of the stored IDs
  exist; closing windows one by one never looks like that, since each sync
  forgets the closed ones. Each new window then takes the place of the old
  one it shares the most URLs with (closest fit first, each used once): its
  workspace, place in the stack and float. Chrome's restored minimized
  states aren't read as your doing; tide for Chrome just puts the screen back. A
  window it can't match joins the workspace showing on its display, as any
  new window does.
- Chrome may bring the windows back over several events, so old windows
  nothing has matched yet wait for later ones to match, even when the first
  to come back matches none of them, until your first
  command says the restore is over. Each joins the end of its workspace's
  stack.
- The worker can wake before Chrome has restored any window. With no window
  at all, the old ones wait too, unless this browser session has already had
  a window: then you closed them all, and nothing waits. A flag in
  `chrome.storage.session`, which a browser restart empties, tells the two
  apart.

### 14.3 Cost and reliability

- **Dollars**: none to run. Publishing to the Web Store takes a one-time
  $5 developer registration *(secondary)*.
- **Latency**: no network calls. Each key is a few `chrome.windows` calls;
  a workspace switch is one minimize and one restore per window plus the OS
  animation.
- **Failure modes**:
  - A Chrome update could change how bounds or minimize behave; CI can't
    catch that, so M2's device checks are re-run on each chromeOS major.
  - chromeOS's Android-based successor, Googlebook OS, is already
    shipping on new laptops (§20). chromeOS itself is reported to continue
    for enterprise and education, with updates through 2034
    *(secondary)*.
- **If tide for Chrome is off or crashes**, windows stay where they are and the native
  keys still work. Nothing it does is needed to use the machine.

### 14.4 On a managed work machine

The target is a work machine, so admin policy decides parts of this before
any code does. None of these policy names or behaviors has been checked
against the policy list yet *(unverified)*; M2 reads the machine's
`chrome://policy` first.

- **Installing tide for Chrome**: it comes from the Web Store (§14.5), so what matters
  is whether policy blocks Web Store extensions, or allows only a list. If
  so, the admin has to add tide for Chrome's ID.
- **Dimming inactive windows** (§10.1) needs all-sites access, which policy can withhold from
  extensions.
- **Linux** (§12, Appendix A) can be turned off by policy, and so can USB
  passthrough and port forwarding.
- **The Shortcuts app and keyboard settings** may be locked.
- **The `#gesture-properties-dbus-service` flag** (§19.2) can't be set
  where policy blocks `chrome://flags`.

### 14.5 Distribution

tide for Chrome ships on the **Chrome Web Store**; loading it unpacked is for
development only. That shapes the design *(Web Store policy, secondary)*:

- **One purpose**: window management. The clocks, keep-awake and attention
  belong to it as the desktop around the tiles; the listing says so.
  Feeding tide for Linux's switcher the tabs on Linux (§14.6) is a second job, so the
  listing's single purpose has to name it too, or the Linux part stays out
  of the store build. That's the maintainer's call (TODO.md).
- **Every permission is justified in the listing** (PUBLISHING.md):
  `system.display` for layout, `scripting` for unread counts and dimming,
  `power` for keep awake, and, optional and asked for at runtime, `tabs`, each unread-count site,
  and all sites for dimming (§14.1). So the install shows no warning, and
  review stays simpler.
- **No remote code** and no network calls, which MV3 requires anyway.
- Updates go through Web Store review, so a fix after a chromeOS change
  takes days, not minutes. Keep a tested build ready before each chromeOS
  major (§14.3).

tidal would ship on the **Play Store** (§20.4).

### 14.6 Off chromeOS: no tiling, and tide for Linux's tabs on Linux

tide for Chrome asks `chrome.runtime.getPlatformInfo()` which platform it's on, at
each event, since Chrome answers at once.

- **chromeOS** (`cros`): everything in this spec.
- **Anywhere else**: tiling, workspaces and everything that places a window
  are off: no layout, no workspace keys, no home page, no dimming and no unread
  marks.
  - Every tiling, focus and workspace command does nothing. The toolbar's
    tooltip says tiling and workspaces work only on chromeOS.
  - The dashboard, from its key or the toolbar button, its launcher and the
    app keys still work, and so does keep awake. A window they open goes
    where the desktop puts it.
  - The dashboard's bar shows no workspaces, and says tiling and
    workspaces work only on chromeOS. Its launcher has no Workspaces or
    Attention scope, and `Search+A` and the next-attention command do
    nothing. Launch and Actions list only the commands that place no
    window: the dashboard, the app keys, keep awake and Report a bug. Actions has no
    dimming, and Launch finds only the settings pages shown there.
  - The settings hide what only tiling uses: the setup checklist, Start at
    login, Notifications (unread counts), Appearance (dimming),
    Workspaces, Layouts, Floating and Mouse. Extras offers tab search
    alone, and Keyboard lists only the commands that work.
  - The manifest's suggested keys stay. Each needs a default for the
    extension to install off chromeOS, and the tiling ones there do
    nothing; unbind them at `chrome://extensions/shortcuts`.
- **Linux** (`linux`) also hands the tabs to tide for Linux's switcher (tide for Linux §8.3).
  - A separate Allow on the settings asks for `tabs` and `nativeMessaging`.
    Both may be optional: Chromium marks neither
    `kFlagCannotBeOptional` (`chrome_api_permissions.cc`,
    `extensions_api_permissions.cc`, `main` on 2026-11-01).
  - The worker connects to the native-messaging host
    `io.github.mikelward.tide.tabs`, tide for Linux's `tide-tabs`, which relays to
    tide for Linux's shell. `setup` writes the host's manifest for each browser. It
    allows the store's ID (PUBLISHING.md) and an unpacked checkout's, which
    Chromium makes from the checkout's path, since the manifest has no
    `key` to fix it. It sends every normal window's tabs, whole, on each
    change, gathered over 100 ms: window ID, whether it's focused, its
    title (its active tab's), and each tab's ID, title, address and whether
    it's active. No favicons and no incognito windows.
  - The host asks it to bring a tab up. It makes that tab active and
    focuses its window. That's all the host can ask.
  - The settings say whether it's connected, waiting for tide for Linux's shell, or
    missing its host, and what to do.
  - **The worker stays up.** An open native port keeps an MV3 worker
    running from Chrome 105. On Chromium 153.0.8010.12 (Playwright 1.63)
    with the real host, the worker was still running after 70 s idle, and
    sent a tab change after it.
  - **Reconnects.** A port that closes (no host, the host stopped) is
    retried after 1 s, doubling to a minute. A worker that stops meanwhile
    retries at its next start, or on its next tab event. The host keeps the
    port open while the shell restarts, and the tabs show again in under a
    second.
  - Cost: none. No network call, and one small process per browser while
    it runs. Without the host, or outside a tide for Linux session, the switcher just
    lists no tabs, and the settings say why.
- **Other platforms** (macOS, Windows): nothing more. The settings say
  tiling works only on chromeOS.

### 14.7 Report a bug

For a bug such as a workspace that jumps by itself, **Report a bug** makes
a plain-text report of what tide for Chrome did just before, for an issue
at `github.com/mikelward/tideco`. It's on `Search+Shift+B` and on the
launcher's Actions (§9.4): tap `Search+Space`, type "bug", Enter. Every
platform has it (§14.6).

- **The key.** tide for Linux's is `Super+Alt+B`, but Chrome takes no
  Search+Alt key (§7.3), so it's `Search+Shift+B`, Shift marking a rare
  action. The four suggested keys are taken (§7.1), so you bind it by hand,
  as the keys checklist says.
- **What it says**, as of the key or the action:
  - tide for Chrome's version and how it was installed
    (`management.getSelf`, which needs no permission), the browser's
    version and the OS's, from client hints (`navigator.userAgentData`),
    else the user agent; its permissions and the displays.
  - On chromeOS, tide's workspaces now: the one showing, each display's
    layout, and each workspace's windows, by ID and app name or title.
  - **Only the last 30 seconds** of the worker's log and of its workspace
    and focus changes (maintainer, 2026-11-18). Each change names its
    cause: the key or page that asked (`key: workspace-next`, `launcher:
    report-bug`), or the Chrome event (`window 12 took focus`), plus what
    tide made of it: a window that came back outside tide, so its
    workspace showed; one moved to another display; a browser restart.
- **Where that comes from.** Two ring buffers in the worker, each the last
  200 entries or 15 minutes, more than a report takes: every line the
  worker logs (its `console`, wrapped), and every change of the
  workspace showing or the window focused on it, with its cause, written
  as each step ends. A worker that stops at idle (§14.2) would lose them,
  so each is written to `storage.session` too, one write at a time, and a
  new worker starts from them. A browser restart empties them. The pages'
  own logs aren't in it.
- **What it does.** The worker keeps the report in `storage.session` and
  opens it in a tab, `src/report.html`. The page copies it with
  `navigator.clipboard`, which needs no permission in a page with focus,
  then opens the issue page with a title and a short body: the privacy
  note, the version, and "The full report is on your clipboard: paste it
  below." The address stays far under ~6000 characters. A page that
  opened without focus can't copy, so its **Copy and open the issue page**
  button does both. **Save as a file** downloads it, a link with
  `download`, which needs no permission either.
- **No permission is added.** An offscreen document's copy needs
  `clipboardWrite` and a notification `notifications`, both with install
  warnings (`chrome_permission_message_rules.cc`), which an update would
  have to ask for. So the page is the notice, and the issue body says the
  report is on the clipboard.
- **Privacy.** It names apps and window titles. Nothing is sent: you read
  it and submit the issue. Email addresses become `user@example.com`, and
  home folders (`/home/name`, `/Users/name`, chromeOS's
  `/home/chronos/u-…`) `~`. An extension can't learn the machine's name.
  The first line of the report and of the issue says so.
- Cost: none. Two small writes to `storage.session` per step that logs or
  changes something, coalesced while one is under way.

## 15. Where things live

| Repo | Gets |
|---|---|
| **tide for Chrome** (this) | The spec. The extension: worker, layout geometry, workspaces, the full-screen dashboard and home page with the launcher, the overview, options page with the keys and setup checklists, attention and dimming content scripts. Its tests. |
| **tide for Linux** | Its layout fixtures (window counts → rectangles) are the reference tide for Chrome's geometry tests are checked against, copied with a note of the commit. Its settings matcher, copied unchanged for the options page's search (§13). `tide-tabs`, the native-messaging host and relay tide for Chrome's Linux tab list talks to, and the switcher's side of it (§14.6). |
| **conf** | The shared `clocks.json` and layouts settings, if tide for Chrome imports them (§13). Crostini needs nothing new: the Debian path already covers it. |
| **scripts** | `setup` installs `tide-tabs`'s host manifest for Chrome and Brave, naming tide for Chrome's extension ID (§14.6). `setup` detects Crostini (`/dev/.cros_milestone` or `/opt/google/cros-containers`, *(unverified on a device)*) and skips the desktop: no KDE, no tide for Linux, no display manager (A.5). |

## 16. Milestones

| # | Milestone | Done when |
|---|---|---|
| **M1** | This spec | agreed; open questions answered |
| **M2** | Device checks + layouts | every *(unverified)* claim in §2, §7.2, §9 and §11 is checked on a Chromebook, with the chromeOS version, and this spec updated. The four layouts and the lone-window rule tile Chrome and web app windows on the laptop panel and on an ultrawide. Frame offsets are measured and tiles meet. State survives the worker sleeping and a browser restart. |
| **M3** | Workspaces + keys | named workspaces, home first and the standing ones always listed, switch and move by name and by number on one and two displays, with the home page on empty ones. Every key in §7.1 is bound or listed by the keys checklist. App keys open a new window of each web app and profile. |
| **M4** | Dashboard, clocks, attention | the dashboard shows workspaces and urgency from live state, the clocks follow tide for Linux's rules across a DST fixture, and a Chat message marks its window and `Search+A` lists it. |
| **M5** | Dimming + settings | optional dimming works and is off without the permission. The options page edits everything live, syncs, and imports tide for Linux's JSON. |
| **M6** | Linux | `setup` runs in Crostini; the nested-sway experiment is tried and written up, keep or drop. |

## 17. Testing

- **Pure logic in plain JavaScript modules**, run by `node --test` in CI, as
  tide for Linux does: layout geometry, workspace state transitions, settings merge
  and validation, clock labels and DST, attention title parsing.
- **Geometry fixtures** from tide for Linux's layout tests, so the two desktops tile
  the same way for the same windows.
- **A `chrome.*` fake** for the worker: windows with IDs, types, states and
  bounds, and events, so switching, sending, reconciliation after a
  restart, and a worker woken by a command are tested without a browser.
  Bounds off by a frame, to test the offset correction, are planned with
  it (§5.3).
- **Playwright with Chromium** loads the unpacked extension on Linux for
  what the fake can't show: the dashboard and home page, options page and content scripts.
  Window management on Linux Chromium differs from chromeOS, so those
  results don't stand in for M2's device checks.
  - `test/smoke.js`, run by `make smoke` and CI's `smoke` job, checks that
    the worker starts, that the options page lists every page and
    saves a setting and a setup checklist tick, that the Floating page and the
    question after floating a window add a float rule, that the home page and
    dashboard render the bar, clocks, launcher and calendar, and that the
    overview renders, filters and closes and shrinks a picture, and that
    Report a bug shows its report, copies it and opens the issue page,
    all with no page errors. Content scripts aren't covered yet.
  - Playwright is tide for Chrome's one dependency, a pinned dev dependency for tests
    only; the extension still loads `src/` as it is. CI caches npm and
    Chromium, and mikelward/npm-update batches its updates weekly.
- `make lint` checks that every script parses, the pages' own included,
  which no node test imports.
- `make check-tide-defaults`, run by CI against a tide for Linux checkout,
  fails when a default tide for Chrome restates drifts from tide for
  Linux's: the layouts' main shares and counts, the cycle, the ultrawide
  aspect, the lone-window rules, the main share's bounds, the clocks and the
  standing workspaces. A deliberate difference is listed, with its reason,
  in `scripts/check-tide-defaults.mjs`.
- No test sleeps; events are driven in order by the fake.

## 18. Open questions

1. **Workspaces: tide for Chrome's (minimize) or native desks?** §3.2 recommends tide for Chrome's,
   for exact per-workspace tiling and tide for Linux's keys, at the cost of the
   minimize animation and Android/Linux windows showing everywhere.
   Native desks give OS animations and keys that work over every app, but
   tide for Chrome can't see them, so it would tile every desk's windows on a display
   together: per-desk tiling breaks. A hybrid that guesses each window's
   desk from focus changes would go wrong on any native desk move, with
   nothing to correct it. So it's tide for Chrome's own workspaces, unless M2 shows the
   minimize animation can't be lived with.
2. **Is dimming inactive windows worth the all-sites permission?** §10.1 makes it optional,
   off by default.
3. **How much of the off-ramp (§3.6) should this repo document**, given the
   tide for Linux spec already covers the desktop it would run?
4. **Googlebook**: the target is a work machine. Accessibility services
   and sideloading aren't ruled out; adb is unknown. That decides whether
   tidal (§20.4) could re-tile, or only place apps at launch. The same
   machine's chromeOS policy (§14.4) decides whether tide for Chrome loads at all.
5. **The overview's key** (§6.5). `Search+W` is the name prompt, and tide
   for Linux has no overview key yet. Until it's settled, you bind the
   command by hand.

## 19. Upstream patches and workarounds

Where a limit is in Chromium code rather than in policy, a patch could lift
it. Each subsection says what it would take and whether it's worth trying.
None of tide for Chrome's milestones depends on one landing.

### 19.1 More keys for extension commands

**The ask.** tide for Linux binds `Super+Return`, `Super+\`, `Super+/`, `Super+=`,
`Super+-`, ``Super+` `` and `Super+Backspace`, and no extension can
bind any of them (§2.2). Comma and period already work, which is why §7.1
uses them.

**Where the limit is** (Chromium `main` at `a3f88457`):

- `ui/base/accelerators/command.cc`:
  - `ParseImpl` turns `"Search+Shift+Period"` into an accelerator. It
    accepts a single character, but then keeps only A–Z and 0–9, plus a
    fixed list of named keys: Comma, Period, the arrows, Insert, Delete,
    Home, End, PageUp, PageDown, Space, Tab and the media keys.
  - `Command::AcceleratorToString` is a hand-written `switch` over the same
    keys, going the other way. Anything else becomes `""`.
  - `HasValidModifierCombination` requires a modifier, refuses Shift
    alone, and refuses Ctrl+Alt "because of AltGr" (the only reason the
    code gives anywhere).
- `ui/base/accelerators/command_constants.h` holds the token strings.
- `extensions/common/command.cc` wraps the parser. A manifest with an
  unknown key **fails to install**.
- `chrome/browser/extensions/commands/command_service.cc` saves a user's
  binding as `"<platform>:" + AcceleratorToString(...)`. So the two
  directions must change together, or a save writes a broken pref.
- The shortcuts page, `chrome://extensions/shortcuts`, uses the shared
  `ui/webui/resources/cr_components/cr_shortcut_input/` widget.
  `cr_shortcut_util.ts` has its own `Key` enum of the same keys, as
  `keyCode` numbers, and `isValidKeyCode` rejects the rest. It never
  captures Tab (it lets Tab move focus), and `onKeyUp_` ignores Enter.
- **Matching has no further filter.**
  `chrome/browser/ui/views/extensions/extension_keybinding_registry_views.cc`
  registers the accelerator with the `FocusManager` at high priority, by
  key code and modifiers. Once one parses, `VKEY_RETURN` or `VKEY_OEM_2`
  (slash) would fire.

**Why the limit exists.** No design note, bug or CL found states it. The
history couldn't be read (shallow clone; the Chromium Gerrit, issue tracker
and docs sites were blocked from this sandbox). The likely reason is
**keyboard layout**:

- `VKEY_OEM_*` punctuation codes follow what the layout types.
- The shortcuts page draws the US glyph whatever the layout
  (`DomCodeToUsLayoutCharacter`).
- On Dvorak, which you use, `/`, `=`, `-` and `\` sit on different keys
  than on QWERTY. `Slash` would bind the Dvorak `/` key, and display as
  whatever US key is in that position.
- Comma and Period are the most layout-stable punctuation, which fits
  them being the two let in.

**Prior art.** Firefox allows F1–F12 in `suggested_key`, and since
Firefox 135 lets users assign F13–F19, but likewise no punctuation beyond
comma and period *(secondary, MDN)*. No Chromium request or attempt was
found *(the tracker was unreachable, so this is weak evidence)*.

**A patch** is about 6–8 files plus tests, 1–2 days of careful work:

1. One `{token, VKEY}` table in `command.cc`, used by both `ParseImpl` and
   `AcceleratorToString`, replacing the duplicated `if` chain and `switch`.
   New tokens named after `KeyboardEvent.code` (`Enter`, `Backspace`,
   `F1`–`F12`, `Slash`, `Backslash`, `Equal`, `Minus`, `Backquote`).
2. Tests in `ui/base/accelerators/command_unittest.cc` and
   `extensions/common/command_unittest.cc`.
3. `cr_shortcut_util.ts`: the new key codes, behind an opt-in property so
   the widget's other user (the settings page's omnibox shortcut) doesn't
   change. `cr_shortcut_input.ts`: take Enter on keydown. Their WebUI
   tests.
4. Names for F2, F3, F5, F7–F10 and F12 in `ui/strings/ui_strings.grd`,
   since `accelerator.cc` `KeyCodeToName` lacks them.
5. The `commands.json` docs, and the "Supported keys" list on
   developer.chrome.com.

**What reviewers would push back on:**

- **Layout**, for the punctuation keys, as above. Making them safe means
  matching by physical key (`DomCode`) or by character. That's a bigger,
  cross-platform design change, not a token-list edit.
- **Stealing keys from pages.** Extension accelerators beat the page:
  Ctrl+/ comments code in web editors, Ctrl+Enter submits, Ctrl+Backspace
  deletes a word.
- **Older Chrome.** A manifest using a new token won't install on a Chrome
  that predates it, so developers would declare it per platform or not at
  all. That matters less to tide for Chrome: a user-set binding is a pref, not a
  manifest key.
- **Shared code.** The widget and `ui::Command` have non-extension callers,
  including the autofill shortcut in
  `chrome/browser/renderer_preferences_util.cc`.

**Verdict:**

| Keys | Odds | Why |
|---|---|---|
| F1–F12 | fair | Firefox parity, layout-independent. On a Chromebook, F-keys are Search+top row, so it doesn't help tide for Chrome much. |
| Enter, Backspace | fair | Layout-independent. Needs the Enter fix in the widget. Gives tide for Chrome `Search+Return` back. |
| `\` `/` `=` `-` `` ` `` | low | Layout-dependent. Only with a positional-matching design, which would be a project in itself. |

**Recommendation.** Not on tide for Chrome's critical path. If anything, file a
Chromium issue for Enter and Backspace with tide for Chrome as the use case, and offer
the CL if a reviewer in `ui/base/accelerators/OWNERS` is open to it. Don't
attempt the punctuation keys. Meanwhile §7.1's combos stand, settled on
a Chromebook by §7.3's rule (maintainer, 2026-10-24).

### 19.2 Mouse speed, acceleration and scroll speed

**What the setup asks for** (conf `config/hypr/hyprland.lua` 536–555 and
`config/hypr/scripts/apply-input.sh`):

- Pointer `sensitivity = 1.0`, libinput's fastest, with
  `accel_profile = "adaptive"`. The comment says flat and custom curves
  "felt wrong on a real session".
- Every mouse left-handed.
- Every mouse wheel at `scroll_factor = 3`, three times libinput's
  default. kitty adds `wheel_scroll_multiplier 5.0` on top.
- Touchpads: natural scrolling, tap to click, disable while typing.

**What chromeOS offers.** The settings are per device
(`ash/public/mojom/input_device_settings.mojom`, `MouseSettings`), set in
Settings › Mouse
(`chrome/browser/resources/ash/settings/device_page/per_device_mouse_subsection.ts`):

- swap primary button;
- cursor acceleration, on or off;
- pointer speed, **five steps** (`ticks = [1, 2, 3, 4, 5]`), default 3;
- reverse scrolling;
- "Controlled scrolling", which turns scroll acceleration off;
- scroll speed, five steps, **only while Controlled scrolling is on**.

Chrome writes them to the input stack as libgestures properties
(`ui/events/ozone/evdev/input_device_factory_evdev.cc` 329–366). The
curves are in libgestures, read here from an AOSP mirror of it
(`platform.external.libchrome-gestures`) and assumed to match chromeOS's
copy *(unverified)*:

- **Pointer, acceleration on**: five fixed curves
  (`kMaxAccelCurves = 5`, `accel_filter_interpreter.h`).
- **Pointer, acceleration off**: one slope per step,
  `{2, 4, 8, 16, 24}` (`accel_filter_interpreter.cc` 132). Each step
  doubles the speed, so there's nothing between them.
- **Wheel, Controlled scrolling on**: a fixed offset per notch,
  `{20, 36, 72, 112, 164}` (`mouse_interpreter.cc` 239).
- **Wheel, acceleration on** (the default): the speed slider is ignored.
  The offset per notch follows a curve in wheel velocity, small when slow,
  large when spun.

**What maps.** Speed 5 with acceleration on is the nearest to
`sensitivity 1.0` adaptive. Controlled scrolling at speed 5 gives 164 per
notch against 72 at the middle step. That's 2.3× the middle step,
close to the 3× target, if you accept losing the faster spin.
Left-handed is the button swap. Touchpad natural scrolling is native. The
finer steps and the exact 3× aren't offered in Settings.

**Finer than Settings**, most practical first:

1. **A mouse that stores its DPI.** libgestures assumes 1000 counts per
   inch (`Mouse CPI`), so a mouse sending more moves the pointer that much
   faster at every speed step. It's the one fix that survives reboots,
   needs no flag or developer mode, and reaches Android and Linux windows
   too. Some office mice, such as Logitech's M510, are fixed at 1000;
   Solaar (`solaar show`) lists `ADJUSTABLE DPI` on a Logitech mouse that
   can change it. Gaming mice keep it in onboard memory: set it once with
   Solaar, libratbag or the maker's app, on any machine.
2. **`gesture_prop` in crosh.** Tried on a Chromebook, in normal mode,
   with a Logitech M510:
   - It needs `chrome://flags/#gesture-properties-dbus-service`
     (`kGesturePropertiesDBusService`, off by default) and a restart.
     Then crosh's `gesture_prop` works without developer mode.
   - `gesture_prop devices` lists each input device's ID;
     `gesture_prop list <id>` its properties; `get <id> "<name>"` a
     value. `set` takes D-Bus typed values, such as
     `array:double:200,0,0,0,0` or `array:boolean:false`; a bare `3` is
     refused as badly formed.
   - crosh runs only the first line of a paste, so each command goes in
     on its own.
   - The wheel, with Controlled scrolling off:
     - `Mouse Scroll Accel Curve` is five polynomial coefficients in wheel
       speed, `10.374, 0.41773, 0.025737, 8.0428e-05, -9.1149e-07` by
       default. Its first term is the step per click.
     - It has no effect while `Mouse High Resolution Scrolling` is on,
       which it is by default, even on a wheel without high-resolution
       steps. Set that to `false` first.
     - A flat curve, `200,0,0,0,0`, gives every click the same, much
       longer step, with no acceleration; 200 suited the tester. Tripling
       all five coefficients only tripled the accelerated curve.
     - `Scroll Y Out Scale` (2.5 by default) didn't change wheel
       scrolling; it seems to be for the touchpad.
   - The pointer: `Mouse CPI` (default 1000), lower is faster in
     continuous steps; and `Mouse Pointer Accel Curve`, with
     `Use Custom Mouse Pointer Accel Curve`. Neither has been tried.
   - Chrome writes `Mouse Scroll Acceleration` and
     `Mouse Scroll Sensitivity` from Settings, but not the curve or the
     high-resolution switch.
   - **It's per device, and nothing re-applies it.** Whether a value
     survives a reboot, resume, replug, or a change in Settings is
     *(unverified)*. A device's ID may change between boots.
   - **tide for Chrome's reminder.** No extension can run crosh, so with a wheel
     step set on the options page (`wheelStep`, per Chromebook, off by
     default), tide for Chrome opens `src/mouse.html` at each login
     (`runtime.onStartup`). It shows `gesture_prop devices`, a box for the
     mouse's ID (the last one used filled in), and the two lines for that
     ID and step, each with a Copy button. The options page can open it
     any time, say after a replug.
3. **Developer mode**, with rootfs verification off: a file in
   `/etc/gesture/` (read at startup, `gesture_property_provider.cc`)
   makes the same properties stick. It costs verified boot, and updates
   overwrite the rootfs. That's the off-ramp (§3.6), not tide for Chrome.
4. **Web pages only**: extensions can rescale wheel events in pages, not
   in the shell or Linux apps. That's a poor fit.
5. **Linux apps**: exo converts chromeOS's offset to Wayland axis units
   (`components/exo/wayland/wayland_pointer_delegate.cc`). Sommelier has
   no scroll-scale option (`vm_tools/sommelier/sommelier-seat.cc`), so
   per-app multipliers, like kitty's, are the tool.

**No extension API or policy** reaches these. `settingsPrivate` is for
component extensions, and its allowlist has no mouse prefs. The only
mouse policy is the primary-button swap.

**A patch** would span two repos:

- libgestures, for more curves or a continuous value;
- Chromium, for the slider ticks, mojom ranges, clamps, metrics that
  assume 1–5, and tests.

A cheaper version is a "flat speed" and a "scroll multiplier" that map
onto `Mouse CPI` and the scroll curve. Either way it's 1–2 weeks of work
plus review across ash settings, ozone and gestures, and an outside patch
is unlikely to land. The five steps are a product choice by the chromeOS
peripherals team, though a flag or an accessibility framing would help.
**And it wouldn't reach this Chromebook** until it shipped, since a
patched Chrome needs developer mode and a custom image. No existing
request was found *(issue tracker unreachable)*.

**Recommendation.** Use Settings: speed 5, acceleration on, button swap,
Controlled scrolling at 5. Try `gesture_prop` once, to see whether
`Mouse Scroll Accel Curve` ×3 feels like home and whether it survives a
reboot, and record the result in M2. Don't patch.

## 20. Googlebook OS (tidal)

chromeOS's successor, codenamed Aluminium, is Android-based. If tide for Chrome ever
follows it, the port is **tidal**. This section records what that OS
allows, so tide for Chrome's core is built to carry over. Checked 2026-10-23. The
Android sites, news sites and Google hosts were mostly unreachable from
the sandbox, so most dates here are *(secondary)*.

### 20.1 Status

- **Timeline** *(secondary)*:
  - Google announced the chromeOS and Android merger in 2025.
  - It announced the **Googlebook** laptop brand on 2026-05-12, with Acer,
    ASUS, Dell, HP and Lenovo.
  - It named the OS **Googlebook OS** in September 2026.
  - Laptops went on sale in the US in early October 2026.
- developer.android.com lists Googlebook as a device category: existing
  Android apps "will work on Googlebook"
  ([verified](https://developer.android.com/googlebook)).
- It's reported to be based on Android 17 *(secondary)*.
- **Existing Chromebooks**: "many" newer ones, mostly commercial models,
  will be able to switch, with no list yet. chromeOS continues for
  enterprise and education, with updates through 2034 *(secondary)*.

### 20.2 What it offers natively

From AOSP `android16-qpr1-release`, on the GitHub mirror; Android 17 source
isn't public yet:

- **Snapping, not tiling**: snap left or right half, maximize, minimize,
  move to the next display. WM Shell's `windowdecor/tiling` is a two-window
  pair with a divider. There's no master/stack and no automatic layout.
- **Desks**, switched by key, with a basic UI *(secondary)*.
- **Shortcuts**: you can rebind system actions in Settings, as long as each
  includes the G key *(secondary)*. Apps can't add their own; the API needs
  `MANAGE_KEY_GESTURES`, a signature permission.

### 20.3 What a third-party app can do

| Need | Possible? | How | Caveats |
|---|---|---|---|
| List every window with its bounds | yes | `AccessibilityService.getWindowsOnAllDisplays()` | Play makes apps declare accessibility use. Android 17's opt-in Advanced Protection blocks services not marked as accessibility tools *(secondary)*. |
| **Global keys** | likely | accessibility `onKeyEvent` with key filtering, which sees keys before apps and before the system's key gestures (AOSP `KeyboardInterceptor`) | Not tried on a Googlebook. This is what chromeOS lacks (§2.2). |
| Place a window when launching it | yes | `ActivityOptions.setLaunchBounds()` | Launch time only; the system may adjust. |
| Move or resize another app's running window, public API | **no** | none. Android 17's `AppTask.moveTaskTo` moves only the caller's own tasks, and needs a role only the default browser gets. | none |
| Move or resize it through Shizuku or adb | yes | `IActivityTaskManager.resizeTask`, `setTaskWindowingMode`; the shell user holds `MANAGE_ACTIVITY_TASKS` | Hidden APIs that break between releases. Shizuku needs re-arming over wireless debugging after each reboot. Enterprise policy can disable adb, which ends it. |
| A bar | overlay only | an overlay window or a home app | The window decorations, taskbar and desks belong to SystemUI. |
| Chrome extensions | yes | Googlebook's Chrome runs extensions *(secondary)*. Chromium builds `commands` and `windows` for desktop Android (`chrome/browser/extensions/api/BUILD.gn`). | Still only Chrome's windows, and still no global commands. Changing bounds needs Chrome to be the default browser and the window to be freeform (`windows_api.cc`). |
| Linux GUI apps | not yet | The Terminal app's Debian VM is CLI-only today. GUI apps and GPU are planned *(secondary)*. | none |

**Prior art.**
[Aypex/android-tiling-wm](https://github.com/Aypex/android-tiling-wm)
(Apache-2.0, v0.1.0) tiles with Shizuku plus accessibility events: master
and stack, rows, monocle. It reports working on Android 17 on a Pixel, after
two breakages. It has no workspaces and no keyboard control yet.

### 20.4 What it means for tide for Chrome

- **tidal could tile every app**, not just Chrome's, and catch keys
  globally. That's more than tide for Chrome can ever do on chromeOS. The price is
  Shizuku: developer options, re-arming after each reboot, and hidden APIs
  that move every release.
- **It ships on the Play Store.** That means declaring the accessibility
  use and passing Play's review of it, including the 2026 rule against
  apps that act autonomously *(secondary)*. Apps that use Shizuku are on
  Play today *(unverified)*, but Play could still object to the hidden
  APIs. The accessibility-only tier (global keys, placing apps at launch)
  is the safer listing; the Shizuku tier is opt-in inside it.
- **A managed laptop is the deciding question.** If policy disables
  developer options or adb, tidal falls back to accessibility only: global
  keys, and placing apps at launch, but no re-tiling of running windows.
- **The shared core is cheap insurance.** tide for Chrome's geometry, workspace state
  machine (§6.1), settings schema and key-map model are already specified
  free of `chrome.*` (§5.2, §17). tidal would reuse them unchanged behind an
  accessibility service and a Shizuku layer. So tide for Chrome does nothing for
  Googlebook now beyond keeping that line clean.
- **Upstream is a poor bet.** AOSP has developed in private since 2025, and
  publishes source twice a year *(secondary)*. A WM Shell patch would land
  on code months stale. Not worth trying.
- **The Chromium key patch** (§19.1) still applies to both, since the
  commands code is shared with desktop Android. But tidal's accessibility
  keys make it matter less there. It stays optional.

## Appendix A: the rest of the setup

Everything else in `mikelward/conf` and `mikelward/scripts`, and what
chromeOS can do with it. The desktop pieces are in §4; this is the rest.

- **Crostini**: works inside Linux on chromeOS.
- **Native**: chromeOS has its own equivalent.
- **Partial** or **no**: the gap is named.

Unmarked claims come from reading the configs and scripts.
*(unverified)* marks chromeOS behavior not yet checked on a device.

### A.1 Works in Crostini

| What | Notes |
|---|---|
| Shells and prompt: zsh, bash, fish, nushell, Elvish, mesh, ksh (`shrc`, `shrc.vcs`, `config/{fish,nushell,elvish,mesh}`), the `vcs` binary | The Terminal app opens the container user's login shell, so `chsh` to zsh works *(unverified)*. crosh isn't a real shell; not a target. |
| `env`, `config/environment.d` | The container runs a systemd user manager (garcon runs under it), so apps from the launcher should get the environment *(unverified)*. |
| readline and tool rc files (`inputrc`, `editrc`, `exrc`, `nanorc`, `gdbinit`, `screenrc`, `muttrc`, …) | Affect Linux apps only. |
| kitty, sakura | kitty needs OpenGL 3.3. Classic Crostini has virgl where the board supports it. Baguette drops GPU support, so kitty would render on the CPU through llvmpipe *(unverified)*. kitty's auto light/dark likely doesn't see chromeOS's dark mode *(unverified)*. |
| vim, nvim, helix, emacs, Sublime Text; `codeedit`, `idea`, `makemakefile`, `precommit` | GUI editors run as their own chromeOS windows. `homepkg` handles aarch64 for ARM Chromebooks. |
| tmux, shpool, `sessionlib` and the session scripts | `setup`'s systemd user unit works. Sessions outlive a closed Terminal window but not a chromeOS reboot or a Linux shutdown *(unverified)*. |
| git, hg, jj and their config; `gitbackup`, `confinst`, `confdist`, `homepkg`, `package` | The container's `$HOME` is separate from chromeOS's files. Share through "Linux files" or a shared folder. |
| atuin, lf, fzf, zoxide, rg, fd, bat, delta, gh, uv; the small utilities (`args`, `clocks`, `filter`, `total`, …) | `diskspace` and `diskuse` report the VM's disk, not chromeOS's. `mailifnotempty` needs an MTA. |
| ssh config, `set-ssh-alias`, `terminal_on`, `terminal_on_workstation` | ssh-agent works per container. |
| Agent config (`conf/claude`, `conf/gemini`, `conf/agents`) | The CLIs run in Linux. |

### A.2 Native on chromeOS instead

| What | chromeOS has |
|---|---|
| `bluetooth-connect` | Quick Settings › Bluetooth. The container has no Bluetooth stack. |
| `vol`, `playpause`, `media` | Media and volume keys, Quick Settings. pactl in the container moves only its own stream. |
| `pulseprofile.py`, `pa.py` | The Quick Settings audio output and input picker. |
| `connect`, `showconn` (nmcli) | Settings › Network. The container has its own virtual network. |
| `external_monitors_only`, `monitor-hotplug.sh` | Settings › Displays, and docked mode with the lid closed *(unverified)*. |
| `left`, `right` (button swap) | Settings › Mouse › Swap primary button, per device (§19.2). |
| `lock-screensaver`, `screensaver`, `xsecurelockrc` | The lock screen and screen saver. |
| `devilspie`, `moveto`, `snap` | Desks and snapping, or tide for Chrome. |
| `gmail`, `google-calendar`, `google-chat`, `google-meet`, `music`, `discord`, `remote-desktop` | Installed web apps (§3.5, §9.1). |
| `home` | The Files app. |

### A.3 Partial

| What | Gap |
|---|---|
| US Dvorak with Caps Lock as Compose (`setup` `configure_keyboard`, `dvorak`, `dvorak.kmap`) | Dvorak is native. There's no Compose key anywhere in chromeOS *(unverified)*. In Crostini, `setxkbmap compose:caps` affects only X apps, and may map them differently from Wayland apps *(unverified)*. |
| espanso | Its Wayland backend needs evdev and uinput, which Crostini doesn't expose. Its X11 backend could expand inside X apps only *(unverified)*. Text-expander extensions work only in web pages. |
| `xbindkeys`, `xmodmaprc`, `imwheelrc`, `Xdefaults`, `kev` | X apps under Xwayland only, while one has focus. |
| `chrome` and `browser1`–`3` run from Linux | They start a Linux Chrome, if one is installed. To send plain links to the chromeOS browser instead, point `BROWSER` at `garcon-url-handler` *(secondary)*. `--app=` can't go that way. |
| `pidcat`, adb | adb reaches chromeOS's own Android from Crostini once ADB debugging is on in Settings › Linux, which may need a powerwash *(secondary)*. A USB phone needs per-device USB passthrough. |
| `chrome-remote-desktop-session` | Controlling other machines works. Hosting from a consumer Chromebook is Remote Support codes only; unattended access is an admin policy *(secondary)*. |

### A.4 Not possible

| What | Why |
|---|---|
| sway, Hyprland, i3, qtile, xmonad, wingo; waybar, polybar, xmobar, dunst, swaync, fuzzel, swaylock, compton, uwsm, tide for Linux | Linux windows are guests of chromeOS's window manager. A WM can only run nested in one window (§12). |
| `xinitrc`, `xsession`, `xsessionrc` | There's no X session to start. |
| `ddcinput` | No i2c in the container, and no DDC control in chromeOS *(unverified)*. |
| `amethyst.yml`, `setup-macos`, karabiner | macOS only. chromeOS's per-keyboard modifier remapping covers the basic swaps. |

### A.5 `setup` in Crostini

`setup` doesn't know about Crostini today. Line numbers are from
`mikelward/scripts` `main` on 2026-10-23.

- `detect_os` (695–713) sees apt and picks `debian`. Sommelier sets
  `DISPLAY` and `WAYLAND_DISPLAY`, so `have_display` (720–728) turns the
  GUI on.
- `install_packages` (978–996) then installs KDE and Plasma with their
  recommends: gigabytes on a default Linux disk of about 10 GB, possibly
  pulling in sddm, which can't run in the container *(unverified)*.
- `setup-kde` runs against a session that doesn't exist. `--tide` would
  try to install Hyprland and greetd.
- `configure_keyboard` (2169–2215) writes `/etc/default/keyboard`, which
  does nothing with no VT. Its `setxkbmap … dvorak compose:caps` affects
  X apps only.
- `keep_display_gpu_awake` (2283–2330) finds no matching GPU and does
  nothing, but shouldn't run.
- `MIN_DISK_GB=15` (125) would quietly force the minimal profile and skip
  helix, jj and nushell.
- `gpasswd -a "$USER" root` (2486–2492) isn't needed; the Crostini user
  already has sudo *(unverified)*.
- What works: fonts, kitty, the shpool unit (1394–1455), `make -C root
  install`.

**The Crostini mode** (mikelward/scripts#306, merged 2026-10-24) does
these:

- detects Crostini (`/dev/.cros_milestone` or
  `/opt/google/cros-containers`, *(unverified on a device, and for
  Baguette)*), on Debian only;
- keeps kitty and fonts, but skips KDE, `setup-kde`, tide for Linux, the keyboard
  config, the GPU rule and the root group, printing what to set in chromeOS
  Settings instead;
- explains the disk-size cutoff, pointing at Settings › About chromeOS ›
  Linux development environment › Disk size;
- comes with `setup_test` cases.

Still to do, in that repo's `TODO.md`:

- set `BROWSER` to `garcon-url-handler`, and teach `chrome` to hand plain
  URLs to the chromeOS browser;
- warn on Baguette that kitty will render on the CPU.

## Sources

Checked 2026-10-23:

- Chromium `main` at `a3f88457` (major 158), via the
  [GitHub mirror](https://github.com/chromium/chromium):
  `chrome/common/extensions/api/windows.json`,
  `chrome/browser/extensions/browser_extension_window_controller.cc`,
  `chrome/browser/extensions/api/tabs/windows_util.cc`,
  `extensions/common/api/system_display.webidl`,
  `extensions/common/api/commands/commands_handler.cc`,
  `ui/base/accelerators/command.cc`,
  `chrome/browser/extensions/extension_commands_global_registry.cc`,
  `ui/base/ime/ash/input_method_ash.cc`,
  `chrome/common/extensions/api/_permission_features.json`,
  `extensions/common/api/_manifest_features.json`,
  `chromeos/ash/experiences/extensions/common/api/_permission_features.json`,
  `ash/public/cpp/accelerators.h`,
  `ash/webui/shortcut_customization_ui/backend/accelerator_layout_table.cc`,
  `ash/constants/ash_features.cc`,
  `ash/wm/tile_group/window_tiling_controller.h`,
  `chrome/common/chrome_features.cc`
- For §19: `ui/base/accelerators/command_constants.h`,
  `extensions/common/command.cc`,
  `chrome/browser/extensions/commands/command_service.cc`,
  `ui/webui/resources/cr_components/cr_shortcut_input/`,
  `chrome/browser/ui/views/extensions/extension_keybinding_registry_views.cc`,
  `ash/public/mojom/input_device_settings.mojom`,
  `chrome/browser/resources/ash/settings/device_page/per_device_mouse_subsection.ts`,
  `ui/events/ozone/evdev/input_device_factory_evdev.cc`,
  `components/exo/wayland/wayland_pointer_delegate.cc`
- libgestures via the AOSP mirror
  [platform.external.libchrome-gestures](https://github.com/msft-mirror-aosp/platform.external.libchrome-gestures):
  `accel_filter_interpreter.{h,cc}`, `mouse_interpreter.cc`;
  ChromiumOS platform2: `vm_tools/sommelier/sommelier-seat.cc`,
  `crosh/crosh` (`gesture_prop`)
- [chrometile](https://github.com/brockgr/chrometile) at `af8e367`
  (2026-10-13)
- [Quilt](https://github.com/MrViolets/Quilt),
  [chromewm](https://github.com/JayGoldberg/chromewm),
  [virtualdesktops-extension](https://github.com/google/virtualdesktops-extension)
- [crouton](https://github.com/dnschneid/crouton) README and commit
  `59e36db` (end of life, 2024-12-31)
- *(secondary)* [chromeOS developer news](https://developers.google.com/chromeos/app-development/develop/news)
  for Baguette; [Chromebook keyboard shortcuts](https://support.google.com/chromebook/answer/183101);
  [9to5Google on Lacros](https://9to5google.com/2024/07/12/chromeos-lacros-ending/);
  [Aluminium OS](https://en.wikipedia.org/wiki/Aluminium_OS)
- tide for Linux's [SPEC.md](https://github.com/mikelward/tide/blob/main/SPEC.md) and
  `mikelward/scripts`' `setup-kde` for the behavior being matched
