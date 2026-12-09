# Desktop app

The plan for a TinyFloor desktop app, decided 9 December 2026. Nothing is built
yet.

## What it is for

Presence, not speed. TinyFloor only works if people are in the office all day,
and a tab gets lost or closed. The app starts at login, sits in the tray and
keeps you in your office.

## Shape

- **Tauri 2.** A small Rust shell around the system webview: WebView2 on
  Windows, WKWebView on macOS. No Electron.
- **The window loads `https://app.tinyfloor.com`.** It is the same UI as the
  browser and updates with every web deploy. The session cookie on
  `.tinyfloor.com` works as it does in a browser. Don't bundle the app files:
  the app is server-rendered through OpenNext, and the API would no longer get
  the cookie.
- **Windows and macOS first.** Linux only if WebKitGTK calls are good enough
  (they weren't when this was written).
- The code lives in `desktop/` (`src-tauri`).

## What the shell adds

- **Start at login**, hidden in the tray, already in your office.
- **A tray icon** that shows your status, with a menu: open, mute, status,
  quit.
- **One copy only.** Opening the app again focuses the running one.
- **Native notifications** when someone walks up, calls or messages.
- **A mute shortcut** that works from any app.
- **A small always-on-top window** for calls, in place of Document
  Picture-in-Picture. WebView2 has the API (not yet tried); WKWebView doesn't.
- **No background throttling.** `backgroundThrottling: disabled`.
- **Mic, camera and notifications are allowed without a prompt**, only while
  the page is app.tinyfloor.com (`on_permission_request` in `lib.rs`). The OS
  mic and camera switches still apply.

## Opening an office: app or browser

- The app registers the `tinyfloor://` scheme, for example
  `tinyfloor://office/<id>`.
- Office and invite links on the web first try the scheme. If the app opens,
  you're done. If not, the page offers **Download the desktop app** or
  **Continue in browser**. A browser can't tell whether the app is installed,
  so try the scheme and fall back.
- Remember "Continue in browser" (localStorage) so the choice isn't asked every
  time.
- The site gets a download page, linked from that choice and the footer.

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
- Not yet: Google Calendar's connect (a Google pop-up) doesn't work in the app.
- **Test the Creem checkout** inside the window (it's an overlay iframe). The
  billing portal opens in the browser.

## Updates, installer, icon

- **Updates:** the UI updates with the web, so desktop releases are only for
  shell changes. Use Tauri's updater with a signed manifest on GitHub Releases
  (or R2). It checks at start and once a day.
- **Installers:** NSIS `.exe` for Windows, `.dmg` for macOS with a universal
  build (Intel and Apple Silicon).
- **Signing:** Windows through Azure Trusted Signing (avoids SmartScreen),
  macOS through an Apple Developer account with notarization. Unsigned builds
  are only for testing.
- **Icon:** the existing logo mark, exported for each platform with
  `tauri icon`. The tray icon gets a small monochrome version with status
  variants.
- **CI:** GitHub Actions with `tauri-action`, run on a `desktop-v*` tag. It
  never runs on web deploys.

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
the preview with `TINYFLOOR_APP_URL=https://app-preview.tinyfloor.com`, and
registers `tinyfloor://` for itself.

## Order

1. **A one-week test on Windows and macOS:** the shell loading the app, a real
   call, screen share (macOS WKWebView is the risk), the floor, noise
   suppression, the window left in the background for an hour, and email
   sign-in. If calls or screen share fail on macOS, stop and rethink.
2. Google sign-in through the browser (built; see Sign-in).
3. Tray, start at login, notifications, the mute shortcut, single instance.
4. `tinyfloor://` links and the "app or browser" choice on the web.
5. Signing, updater, CI, the download page.
6. Later: unload the webview when idle, then the mini window.
