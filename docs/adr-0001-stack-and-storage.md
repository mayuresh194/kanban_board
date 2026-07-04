# ADR 0001 — Stack and storage for the Kanban app

- **Status:** Accepted
- **Date:** 2026-07-04
- **Context owner:** project

## Context

We need a **local Windows desktop** Kanban app that is **simple**, **minimal**,
and **memory-optimized**, with cards that carry subtasks, notes, a date, and a
severity color code. The developer works on **macOS**, which cannot natively
compile a Windows binary. The app must be easy to read and modify by someone
learning the codebase.

Two decisions needed early: (1) the application framework, and (2) how the board
is persisted.

## Decision

**Framework: Tauri v2** with a plain HTML/CSS/vanilla-JS frontend (no React/Vue).

**Storage: a single pretty-printed JSON file** (`board.json`) in the OS
app-data directory, behind an isolated storage module.

**Windows builds: GitHub Actions** (Windows runner), with a local Windows PC as
a backup build path.

## Options considered (framework)

| Option              | Memory        | Binary size | Build-on-Mac | Simplicity | Verdict |
| ------------------- | ------------- | ----------- | ------------ | ---------- | ------- |
| **Tauri**           | ~30–60 MB     | ~5–10 MB    | via CI       | high       | **Chosen** |
| Electron            | ~150 MB+      | ~120 MB     | easy         | high       | Rejected — violates memory goal (bundles Chromium) |
| Python + Tk/PySide  | ~80–150 MB    | large       | painful      | medium     | Rejected — cross-packaging to Windows exe from Mac is hard |
| .NET / Avalonia     | moderate      | moderate    | ok           | lower      | Rejected — more boilerplate than a simple app warrants |

Tauri wins because it reuses the OS WebView (WebView2 on Windows) instead of
bundling a browser, giving the smallest footprint while letting us build the UI
with familiar, dependency-free web tech.

## Options considered (storage)

| Option            | Simplicity | Memory | Debuggability | Verdict |
| ----------------- | ---------- | ------ | ------------- | ------- |
| **Single JSON**   | highest    | tiny   | human-readable | **Chosen** |
| SQLite            | medium     | small  | needs a tool   | Deferred — overkill for personal scale |

For a personal Kanban (tens–hundreds of cards) a JSON file is more than enough,
is trivial to inspect and back up, and makes the code easy to learn. To keep the
door open, all persistence is isolated in `storage.rs` / the JS `storage`
adapter, so switching to SQLite later touches only those.

## Consequences

**Positive**
- Small, low-memory app that meets the stated goals.
- Tiny, approachable codebase (two Rust files + three static frontend files).
- Human-readable data file; easy backups and manual fixes.
- Atomic writes (temp-file + rename) prevent corruption.

**Negative / trade-offs**
- Requires a Rust toolchain to build, and Windows binaries must be produced via
  CI or on Windows (accepted; automated in `build-windows.yml`).
- JSON is loaded/saved whole rather than queried; fine at this scale, would need
  revisiting (SQLite) for very large boards.
- Tauri's WebView means rendering depends on the OS WebView2 runtime being
  present (standard on modern Windows).

## Revisit if…

- Boards routinely exceed a few thousand cards (consider SQLite).
- We need multi-device sync (consider a different storage/back end entirely).
