# Desktop app

The plan for a TinyFloor desktop app, decided 9 December 2026, and what is
built so far.

## What it is for

Presence, not speed. TinyFloor only works if people are in the office all day,
and a tab gets lost or closed. The app starts at login, sits in the tray and
keeps you in your office.

## Shape

- **Tauri 2.** A small Rust shell around the system webview: WebView2 on
  Windows, WKWebView on macOS. No Electron.
- **The window loads `https://app.tinyfloor.com`.** It is the same UI as the
  browser and updates with every web deploy: the window is only hidden, never
  closed, so it reloads to any new web build at a quiet moment (no call,
  nothing typed, no dialog; hidden or untouched for a minute), checking every
  half hour (`lib/updates.ts`). Browsers reload only when the floor or the
  room's messages change. The session cookie on
  `.tinyfloor.com` works as it does in a browser. Don't bundle the app files:
  the app is server-rendered through OpenNext, and the API would no longer get
  the cookie.
- **Windows and macOS first.** Linux only if WebKitGTK calls are good enough
  (they weren't when this was written).
- The code lives in `desktop/` (`src-tauri`).

## What the shell adds

- **Start at login**, hidden in the tray, already in your office
  (`tauri-plugin-autostart`, started with `--hidden`). The installer's last
  page asks (ticked by default); an installed app then turns it on at its
  first run. Turned off there or in the tray, it stays off (the marker file
  `start-at-login-set` in the app's config folder). Dev builds never add
  themselves.
- **Usage data** can be turned off on the installer's last page, which also
  links the privacy policy (`installer.nsh`, `NSIS_HOOK_PREFINISHPAGE`). It
  leaves `no-analytics` in the config folder; the window's
  `tinyfloorDesktop.analytics` is then false and the page never loads
  PostHog. Updates install quietly and skip the page, so choices stay.
- **A tray icon** with a menu: Open TinyFloor, Start at login, the update
  item, Quit (`tray.rs`). Clicking the icon opens the window. Closing the
  window hides it to the tray, still in the office; only Quit ends the app.
  Still to come: status and mute in the menu, a monochrome icon with status.
- **Its own title bar**, as Discord and Slack have (0.1.2). The window has
  no frame (`decorations: false`); the page draws the bar
  (`web-shared/src/shell/TitleBar.tsx`), the same on every page and in
  Windows' measures: 32 tall, no logo (the page's own is just below), the
  office's name in the middle, and in chat the conversation after it
  ("Acme · #design", `lib/window-title.ts`), 46-wide buttons,
  red behind close, the app's light or dark theme, quieter when another
  window has focus. Dragging it moves the window, a double click maximises
  (Tauri's `data-tauri-drag-region`). The page knows from
  `tinyfloorDesktop.titlebar`; older apps keep their frame and get no bar.
  The body moves under the bar (`ui.css`), and full-height layouts use
  `--app-height` instead of `100dvh`. `capabilities/app.json` opens only the
  window's buttons and the two update commands to app.tinyfloor.com;
  everything else native stays refused. Ship the web side before a shell
  that has no frame.
- **Updates show in the bar.** A downloaded update puts a green arrow next to
  the window's buttons; clicking it restarts into the new version
  (`update_version`, `install_update` in `updates.rs`; the shell tells the
  page with a `tinyfloor:update` event). The arrow turns while the update
  installs; the same event stops it if the install didn't go ahead. The
  tray's "Restart to update" still works, and quitting still installs it.
- **One copy only.** Opening the app again focuses the running one.
- **Native notifications** (`toast.rs`, Windows). The page's notifications
  (`lib/notify.ts`: walk-ups, waves, calls, messages) come to the shell
  through WebView2's `NotificationReceived` and show as Windows toasts under
  TinyFloor's name and icon, in the notification centre. Clicking one brings
  the window back and tells the page; a call answered elsewhere takes its
  toast back; one with the same tag replaces the last. They're silent, as the
  app plays its own sounds. Windows shows them under the Start menu shortcut
  that carries the app id (`com.tinyfloor.desktop`), which the installer
  makes: without it (a dev build) they only reach the notification centre. To
  test banners from a dev build, make a Start menu shortcut to the dev exe
  with that id.
  macOS isn't built yet: it needs its own path from the page to the system.
- **A mute shortcut** that works from any app.
- **The pop-out** (0.1.3). WebView2 has no Document Picture-in-Picture
  window, so in the app the page opens a blank popup instead
  (`lib/pip.ts`, `tinyfloorDesktop.popOut`) and the shell makes it a small
  window over every other (`pop_out` in `lib.rs`); the page draws the office
  or the call into it as it does in Chrome. Hiding or minimising the app
  during a call opens it, as leaving the tab does in Chrome.
- **No white flash.** The window shows once its page has loaded (at most
  4 seconds), not before, and the app's sign-in pages (`/desktop/…`) wear
  the theme from the first paint.
- **No background throttling.** `backgroundThrottling: disabled`.
- **Mic, camera and notifications are allowed without a prompt**, only while
  the page is app.tinyfloor.com (`on_permission_request` in `lib.rs`;
  notifications are also set to allowed for the app's origin, so
  `Notification.permission` is `granted` from the first launch). The OS
  mic, camera and notification switches still apply, and so does the app's
  own notification setting.

## Opening an office: app or browser

- The app registers the `tinyfloor://` scheme. `tinyfloor://office/<id>`
  opens that office in the window (lib.rs `office_path`: only letters,
  digits, `-` and `_` per part, so it can't reach outside `/office/`); a link
  that starts the app is taken against the start address, as the window
  hasn't loaded yet. Apps before 0.1.5 only come forward.
- **Open in the app** (app-frontend `components/app/OpenInApp.tsx`, since
  2026-12-11; it replaces "the web never asks" of 2026-12-09): on Windows,
  outside the app, when a page is opened at an office from outside (its
  navigation entry is that office; moving inside the app never stops), and
  not on the first visit from that browser (`tf_been_in`), the office hands
  over to the app at once: "Opening TinyFloor…", then after 2 s "Having
  trouble opening TinyFloor?" with try again and the download. The way on in
  the browser is a real link under the text (`?in=browser`, so a new tab
  works too; the mark is taken off the address); it holds for the tab
  (`tf_open_here` in sessionStorage). "Don't show this again" (`tf_app_prompt_off`)
  shows from the third time (`tf_app_prompt_seen`). The launch waits until the
  tab has focus; Firefox launches through a hidden frame so a missing app
  doesn't leave an error page. The office doesn't start behind it (no one is
  on the floor twice); `warmFloor` fetches its code meanwhile. Every other
  computer, the Mac, phones and tablets, and an Xbox (it calls itself
  Windows) go straight in. Events: `open_in_app` with `step`
  shown, opened, missing, retry, browser, download, dont_ask.
- **Download page** (`/download` on the site, `components/download`): the
  button is Microsoft's Store installer (`get.microsoft.com/installer/download/9NK8LG90PR2L`),
  a small exe signed by Microsoft that installs the Store copy, so Windows
  shows no warning (since 2026-12-11; the listing went live 2026-12-10). The
  line under it links the newest GitHub release's installer, for computers
  with the Store turned off; it's asked from GitHub's API when the page opens
  (kept for an hour in sessionStorage) and falls back to the releases page.
  Both send `desktop_download` with `source` store or github. On a Mac or a
  phone the browser leads. The page ends with how releases are built and
  signed (`#code-signing-policy`, the old anchor kept for release notes).
  Linked from the footer and the Product menu.

## Sign-in

- **Email code** works inside the window as it is.
- **Google won't sign in inside a webview** (Google blocks it as
  `disallowed_useragent`), so in the app the Google button opens the browser
  (`web-shared/lib/desktop.ts`):
  1. The window keeps a random secret in sessionStorage and opens
     `/desktop/sign-in?challenge=<sha256 of it>` in the browser.
  2. The browser signs in as usual, then asks worker-api for a one-time code
     bound to the challenge (`POST /v1/auth/desktop/codes`, two minutes, one
     use) and opens `tinyfloor://auth?code=…`.
  3. The app loads `/desktop/signed-in?code=…`, which trades the code and the
     secret for its own session (`POST /v1/auth/desktop/exchange`) and goes
     back to where sign-in started.
- A caught code is useless without the secret, which never leaves the window.
- The page knows it's in the app by `window.tinyfloorDesktop`, which the shell
  sets on app.tinyfloor.com only. One Tap and "connect Google" are off there.
- Links to other sites and pop-ups open in the browser.
  The opener plugin's own click handler is off (`open_js_links_on_click`): it
  calls a command the page isn't allowed, so until 0.1.5 links that open a new
  tab did nothing. For those copies the page opens them itself
  (`openLinksInBrowser`, web-shared `lib/desktop.ts`).
- Not yet: Google Calendar's connect (a Google pop-up) doesn't work in the app.
- **Test the Creem checkout** inside the window (it's an overlay iframe). The
  billing portal opens in the browser.

## Updates, installer, icon

- **Updates** (`updates.rs`): the UI updates with the web, so desktop
  releases are only for shell changes. Tauri's updater reads `latest.json`
  from the latest GitHub release (the repo is public), at start and every
  six hours. Like Discord, the app opens with a small window
  (`splash.rs`, `desktop/splash`) that looks before the office does: an
  update found then downloads there with a progress bar, installs out of
  sight and the app starts again on it; with none (or no answer within 5 s)
  the office opens and the small window goes once it has drawn. Started at
  login, the same happens in the tray. Later ones download quietly; the
  title bar's arrow and the tray's "Restart to update to x.y.z" restart into
  it, Quit installs it on the way out, and the next start does if neither
  happened. A running app never restarts itself, so a call isn't cut.
- **How a restart into an update goes** (Windows, 0.1.4): the app runs the installer
  itself, quiet (`/S /UPDATE`), and keeps what's on screen meanwhile (the
  office with its turning arrow, or the small window). The installer moves
  the running app's file aside to `tinyfloor-desktop.old` (a running program
  can be renamed, not replaced; `installer.nsh`, `NSIS_HOOK_PREINSTALL`) and
  puts the new one in its place. The app then starts the new copy with the
  same arguments plus `--after-update <pid>` and exits; the new copy waits
  for it to be gone, then removes the `.old` file and the downloaded
  installer. Measured from the arrow: the office stays about 5 s while it
  installs, then about 2 s with nothing on screen before the new copy's small
  window. If the move fails, the installer asks the app to close the way
  Windows does at sign-out and starts the new copy itself. The app answers
  that at once through a hidden window titled with its path
  (`session.rs`): without it, Windows' Restart Manager waited over a
  minute before ending it by force. That also makes sign-out and shutdown
  quick. Quit hands the update to Tauri's installer path, without a
  restart.
- **Update signing:** updates are signed with the updater key; the app
  checks them against the public key in `tauri.conf.json` before installing.
  The private key and its password are kept outside the repo and in the
  repo's Actions secrets (`TAURI_SIGNING_PRIVATE_KEY`,
  `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`). Losing the key means installed apps
  can't update any more: keep a backup.
- **Installers:** NSIS `.exe` for Windows. macOS (`.dmg`, universal) comes
  back with the Mac app.
- **Signing (free only):** Azure Artifact Signing takes individuals only in
  the US and Canada, and paid certificates are out. The free routes:
  - **Microsoft Store (MSIX)**, the route taken: the Store signs the
    package itself, and the individual account is free (see Microsoft Store
    below).
  - **SignPath Foundation:** applied 2026-12-09 and turned down the same
    day for too little public visibility yet (stars, articles, discussion).
    They take new applications once a project is better known.
  - The direct download stays unsigned: Windows shows "Windows
    protected your PC", and people choose More info, then Run anyway. Updates
    through the app's updater don't ask again.
  - MSI instead of the `.exe` changes nothing for trust, and Tauri's MSI
    installs for all users, so every install and update would ask for admin
    rights.
- **Icon:** the existing logo mark, exported for each platform with
  `tauri icon`. The tray icon gets a small monochrome version with status
  variants.
- **CI** (`.github/workflows/desktop.yml`): runs when `desktop/` changes on
  master. It releases only a version that has no release yet, so bumping
  `version` in `tauri.conf.json` is what ships one. It makes a draft release
  `desktop-v<version>`, builds the Windows installer into it with
  `tauri-action`, and publishes it only once that's built, so apps never see
  a half-uploaded release. On dev (or run by hand on another branch) it only builds and
  attaches the installer to the run as an artifact. A failed run leaves the draft, and the next
  run builds it again. Keep other releases out of this repo: the updater
  reads the latest one.

## Microsoft Store

The Store's copy is the same program as the direct download, packed as an
MSIX (`desktop/store`): `AppxManifest.xml` (filled in by `pack.ps1`), the
icons in `Assets` (from `icons/icon.png`, at the sizes and scales Windows
picks from), and `pack.ps1`, which stages them with the exe, indexes the
icons (`makepri`) and packs them (`makeappx`), unsigned. The Store signs it
after certification.

- **Knowing it's packaged** (`package.rs`): the program asks Windows at
  start. Packaged, it leaves updates to the Store (no update checks, no tray
  item, no arrow in the title bar), starts at login by the package's
  startup task `TinyFloorAtLogin` (on from the first run, like the
  installer's; the tray switch and Settings, Startup apps turn it off),
  starts in the tray when that task started it, and shows toasts under the
  package's identity.
- **Links:** the package declares `tinyfloor://`, and Windows starts the app
  with the link as its argument, as the installer's registry entry does.
- **Mic and camera:** declared, so Windows lists TinyFloor under its own name
  in Settings, Privacy.
- **Its own data:** a package keeps its own copy of the app's data, so the
  Store's copy starts signed out even beside the direct download.
- **Identity:** Partner Center's Product identity (package name, publisher
  `CN=…`, publisher display name) goes in the repository variables
  `STORE_IDENTITY_NAME`, `STORE_PUBLISHER` and `STORE_PUBLISHER_NAME`. CI
  packs the MSIX on every desktop build and attaches it to the run
  (`microsoft-store`); upload that file to the submission. Versions are
  `x.y.z.0`, and each submission needs a higher one.
- **Trying it locally:** with Developer Mode on, `pack.ps1 -Register`
  installs it from the staged folder. Use a test build
  (`TAURI_CONFIG={"identifier":"com.tinyfloor.desktop.test"}`) and
  `-Scheme tinyfloor-test`, so it doesn't take the installed app's links;
  remove it after (`Get-AppxPackage TinyFloor.Test | Remove-AppxPackage`),
  or its startup task starts it at login.

## macOS

- Not built yet: CI builds Windows only until the Mac app is tested.
- **Signing:** the only way past Gatekeeper's warning is the Apple Developer
  Program ($99 a year), so the app is unsigned for now. People open it once
  through System Settings, Privacy & Security, Open Anyway; the app's own
  updates don't ask again. Homebrew's main cask list no longer takes apps
  that fail Gatekeeper (from September 2026); a tap of our own still can.
- **Works as on Windows:** the window, the tray (menu bar), start at login, one
  copy, `tinyfloor://`, the updater.
- **Mic and camera:** `Info.plist` says what they're for; without it macOS
  refuses them.
- **Notifications:** WKWebView doesn't show the page's notifications, so they
  need a path from the page to the shell (one command the app's pages may
  call), sent as macOS notifications.
- **Screen share:** WKWebView's `getDisplayMedia` depends on the macOS version
  and on how the shell answers WebKit's permission requests; it has to be
  tried on a real Mac. Background throttling and calls need the same test.

## Later: lighter when idle

When the window is closed to the tray, unload the webview completely. Rust
keeps the office connection (presence, walk-ups, status, unread) over the
realtime WebSocket, with native notifications. Opening the window or starting
a call loads the full UI again. This makes the app close to free when idle,
which no browser tab can be.

After that, small surfaces can become native if they're worth it: the tray
menu, the mini window, status. **The main UI stays web.** The browser version
has to exist anyway, and two UIs would double all the work.

## Windows check (2026-12-09)

Tauri 2.13.0, WebView2 131. Works: the sign-in page, the floor (WebGL), walking
as a guest, mic and camera, WebRTC with STUN candidates, AudioWorklet,
WebSockets, localStorage, and the screen share picker (window or entire screen;
audio only with a whole screen). Timers kept a 100 ms rate with the window
minimized for 70 s, and the page stays `visible` while minimized. Still to do:
a real call between two people, an hour in the background, email sign-in, and
all of it on macOS.

Build needs Rust (MSVC) and the Visual Studio C++ Build Tools; run
`cargo tauri dev` or `cargo build` in `desktop/src-tauri`. A debug build opens
the preview with `TINYFLOOR_APP_URL=https://app-preview.tinyfloor.com`. It
registers `tinyfloor://` for itself only with `TINYFLOOR_DEV_LINKS=1`, as that
takes sign-in's way back from an installed app; reinstalling (or an update)
gives it back. To run one beside the installed app, build it with
`TAURI_CONFIG={"identifier":"com.tinyfloor.desktop.test"}`: its own copy and
profile, signed out. A dev build checks for updates only from
the tray, unless `TINYFLOOR_UPDATE_URL` points it at a local `latest.json`;
then it also checks at start, as a release does. To try updates end to end,
build two versions of a test copy with `cargo tauri build --config` (the
test identifier, a version, the local feed as the updater endpoint and
`dangerousInsecureTransportProtocol`; the CLI ignores `TAURI_CONFIG`), and
set `TINYFLOOR_UPDATE_EVERY_SECS` at build time so the running app checks
every few seconds instead of every six hours. Start the test app from a
plain shell: a process started from Node runs in a job that ends the
installer along with it.

## Order

1. **A one-week test on Windows and macOS:** the shell loading the app, a real
   call, screen share (macOS WKWebView is the risk), the floor, noise
   suppression, the window left in the background for an hour, and email
   sign-in. If calls or screen share fail on macOS, stop and rethink.
2. Google sign-in through the browser (built; see Sign-in).
3. Tray, start at login, notifications (Windows), single instance (built);
   the mute shortcut.
4. `tinyfloor://` links and the "app or browser" choice on the web (built).
5. Updater, CI and the download page (built); code signing through SignPath
   once the first release is out.
6. Later: unload the webview when idle, then the mini window.
