# Kanban Board

A minimal, memory-light Kanban board that runs as a local Windows desktop app.
Built with **Tauri** (a tiny Rust shell around the operating system's built-in
web view) plus a plain HTML/CSS/JavaScript UI — no heavy frameworks, no bundled
browser engine.

- **Small & light:** ships as a ~5–10 MB installer and uses far less memory than
  an Electron app because it reuses Windows' built-in WebView2 instead of
  bundling Chromium.
- **Simple stack:** Rust file (`main.rs` + `storage.rs`) + three static frontend
  files (`index.html`, `app.css`, `app.js`). That's the whole app.
- **Local-only storage:** your board is a single JSON file on your machine.

## Features

Each card supports:

- **Subtasks** with checkboxes and a live progress count (e.g. `2/3`).
- **Notes** — a free-text area per card.
- **Date** — a due/target date.
- **Severity color code** — Low / Medium / High / Critical, shown as a pastel
  stripe and dot.

Board-level: multiple columns (add, rename, delete), **reorder columns** by
dragging their ⠿ handle, drag-and-drop cards between and within columns,
light/dark mode with a pastel palette.

## Project layout

```
kanban_board/
├── package.json                  # npm scripts + Tauri CLI (dev dependency)
├── README.md                     # this file
├── ARCHITECTURE.md               # how the pieces fit together
├── docs/
│   ├── adr-0001-stack-and-storage.md   # why Tauri + JSON (decision record)
│   └── how-to-add-a-feature.md         # worked examples for extending the app
├── .github/workflows/
│   └── build-windows.yml         # builds the Windows .exe/.msi in CI
├── src/                          # the FRONTEND (what you see)
│   ├── index.html                # page structure + the card modal
│   ├── app.css                   # all styling + the pastel/dark theme variables
│   └── app.js                    # all UI logic (state -> render)
└── src-tauri/                    # the BACKEND (Rust)
    ├── Cargo.toml                # Rust dependencies + size-optimized release profile
    ├── build.rs                  # Tauri build glue (don't touch)
    ├── tauri.conf.json           # window size, bundle targets, icons
    ├── icons/                    # app icons (generated)
    └── src/
        ├── main.rs               # registers load_board / save_board, starts the window
        └── storage.rs            # the ONLY file that reads/writes the disk
```

## Prerequisites

You only need these to build/run from source:

- **Node.js 18+** (provides the Tauri CLI via `npm`).
- **Rust** (stable) — install from <https://rustup.rs>.
- **On Windows:** the "Microsoft C++ Build Tools" and **WebView2** runtime
  (WebView2 ships with Windows 10/11 already on most machines).

You do **not** need any of this just to *use* a built installer — that's a
normal double-click install.

## Running in development

From the project folder:

```bash
npm install        # once, installs the Tauri CLI
npm run dev         # opens the app with live reload
```

> Note: `npm run dev` builds a native window, so it must run on the target OS
> (Windows), or on macOS/Linux if you've installed the platform's webview
> dependencies. For quick UI-only tweaks you can also just open `src/index.html`
> in a browser — the app detects there's no Tauri backend and falls back to
> `localStorage` so the interface still works (see `storage` in `app.js`).

## Building the Windows app

You **cannot** compile a Windows `.exe` on macOS directly. Two supported paths:

### 1. GitHub Actions (recommended — no Windows machine needed)

Push this repo to GitHub. The workflow in `.github/workflows/build-windows.yml`
runs automatically and builds the installers on a Windows runner.

- **Every push to `main`:** go to the **Actions** tab → open the run →
  download the **`kanban-windows-installers`** artifact (a zip containing the
  `.msi` and `.exe`).
- **Tagged release:** `git tag v0.1.0 && git push --tags` also drafts a GitHub
  **Release** with the installers attached.
- You can also trigger it by hand from the Actions tab ("Run workflow").

### 2. On your Windows PC (your backup)

With Node + Rust installed, in the project folder:

```bash
npm install
npm run build
```

The installers land in:

```
src-tauri/target/release/bundle/msi/*.msi
src-tauri/target/release/bundle/nsis/*.exe
```

## Where your data is stored

The board is a single file named **`board.json`**. On Windows it lives in your
per-user app-data folder:

```
C:\Users\<you>\AppData\Roaming\com.kanban.board\board.json
```

It's plain, pretty-printed JSON — safe to read, back up, or copy to another
machine. Writes are **atomic** (written to a temp file, then renamed over the
real one), so a crash mid-save can never corrupt it. See `src-tauri/src/storage.rs`.

## How it works, in one paragraph

The UI keeps the whole board in one JavaScript object and re-renders the screen
from it whenever anything changes ("state → render"). When the board changes,
the UI calls the Rust command `save_board` (debounced, so rapid edits collapse
into one write); Rust serializes it to `board.json`. On startup the UI calls
`load_board`. That's the entire data flow. For the full picture see
[ARCHITECTURE.md](ARCHITECTURE.md).

## Where to change things

| I want to…                          | Edit…                                            |
| ----------------------------------- | ------------------------------------------------ |
| Change colors / theme               | `src/app.css` (the `--var` values at the top)    |
| Change what a card shows            | `renderCard()` in `src/app.js`                   |
| Add a new field to cards            | `src/app.js` + `src/index.html` (see the guide)  |
| Change how/where data is saved      | `src-tauri/src/storage.rs` (only)                |
| Change window size / installer type | `src-tauri/tauri.conf.json`                      |

There's a step-by-step walkthrough in
[docs/how-to-add-a-feature.md](docs/how-to-add-a-feature.md).

## Troubleshooting

- **The CI build fails on icons:** make sure `src-tauri/icons/` is committed
  (it contains `icon.ico`, `32x32.png`, etc.).
- **Blank window on Windows:** install the WebView2 runtime from Microsoft.
- **`npm run dev` fails on macOS:** that's expected for a native window unless
  webview deps are installed; use the browser fallback for UI work, and build
  the real app via CI or your Windows PC.

## License

Personal project — use freely.
