
# Docs

What the code can't tell you: what we measured, what we found, and why
things are the way they are. How something is built belongs in the code and
its comments; what was built when is in git history. No roadmaps or build
logs here: when a finding changes, change the doc that holds it.

| Doc | What it holds |
|---|---|
| [calls.md](calls.md) | What testing showed about calls and meetings: always relayed, UDP first, voice sent twice, audio first, why not Google Meet |
| [customization.md](customization.md) | What the art packs hold and where the files live, what items, layouts and characters need to be, and what trying them in the lab showed |
| [sites.md](sites.md) | The site and the app as two Workers: links that must keep working, and the build gotchas |
| [desktop.md](desktop.md) | The desktop app plan: a Tauri shell around app.tinyfloor.com, start at login, tray, `tinyfloor://` links, sign-in through the browser, updates, and the order to build it |
| [development.md](development.md) | Known debt: adding pages and languages without gaps, pages still to decide, what waits on search engines |

Docs that hold our own numbers or the business's private setup (analytics,
billing, costs, pricing, product, search) sit beside these on the
maintainer's machine and are kept out of git (`.gitignore`).
