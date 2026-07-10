# Architecture

This document explains how the app is put together so you can navigate and
change it confidently. It's short on purpose — the app is small.

## The big picture

```
┌──────────────────────────────────────────────────────────┐
│  FRONTEND  (src/)  — runs inside the system WebView        │
│                                                            │
│   index.html   page skeleton + the card editor modal       │
│   app.css      pastel theme via CSS variables, dark/light  │
│   app.js       ALL UI logic:                               │
│                 • `board` object = single source of truth  │
│                 • render() draws the DOM from `board`      │
│                 • edits mutate `board` -> render + save    │
└───────────────┬────────────────────────────────────────────┘
                │  window.__TAURI__.core.invoke(...)   (IPC)
                │  "load_board" / "save_board"
┌───────────────▼────────────────────────────────────────────┐
│  BACKEND  (src-tauri/src/)  — native Rust                   │
│                                                            │
│   main.rs      registers the two commands, opens the window │
│   storage.rs   the ONLY code that touches the disk:        │
│                 • resolves %APPDATA%\com.kanban.board\      │
│                 • load()  reads board.json (or a default)  │
│                 • save()  atomic temp-file + rename write   │
└───────────────┬────────────────────────────────────────────┘
                │
          board.json   (one file, pretty-printed JSON)
```

## The data model

One JSON object is the whole application state. It is created by
`storage.rs::default_board` on first run and mirrored by `app.js::defaultBoard`.

```jsonc
{
  "version": 1,              // schema version, for future migrations
  "theme": "dark",           // "dark" | "light"
  "columns": [
    {
      "id": "col-todo",
      "title": "To Do",
      "cards": [
        {
          "id": "card-abc123",
          "title": "Write the README",
          "notes": "free text",
          "date": "2026-07-10",       // ISO date string, or ""
          "severity": "high",          // low | medium | high | critical
          "subtasks": [
            { "id": "sub-1", "text": "outline", "done": true },
            { "id": "sub-2", "text": "draft",   "done": false }
          ]
        }
      ]
    }
  ]
}
```

The **backend does not know or care** about this shape — it treats the board as
opaque JSON (`serde_json::Value`). The frontend fully owns the model. That's
deliberate: you can add card fields (see the how-to guide) without touching Rust
at all.

## Key design principles

**1. Single source of truth + one-way render.**
`board` is the only state. The screen is always a pure function of it via
`render()`. We never read values back out of the DOM. This is the single most
important idea for understanding `app.js`: find where `board` is mutated, and
you've found the behavior.

**2. Storage is isolated.**
Only `storage.rs` (Rust) and the `storage` adapter (JS) know about persistence.
Swapping JSON for SQLite, or changing the file location, is a change to those
two spots and nowhere else. The ADR in `docs/adr-0001-stack-and-storage.md`
records why JSON was chosen.

**3. Memory-conscious by default.**
No UI framework or bundled runtime. Saves are debounced (400 ms) so typing
doesn't serialize on every keystroke. The Rust release profile is tuned for a
small binary (`opt-level = "z"`, LTO, `panic = abort`, `strip`). Writes stream
straight to a temp file rather than duplicating the board in memory.

**4. Atomic, corruption-safe writes.**
`save()` writes to `board.json.tmp`, `fsync`s it, then renames it over
`board.json`. A rename is atomic on every major OS, so an interrupted save
leaves the previous good file intact.

## Gotcha: drag-and-drop needs `dragDropEnabled: false`

The card and column drag-and-drop uses standard HTML5 drag events
(`dragstart` / `dragover` / `drop`). These work in a plain browser but will
**silently fail in the packaged desktop app** unless Tauri's own native
drag-and-drop handler is turned off.

By default Tauri v2 wraps each window with an OS-level drag handler (for file
drops onto the window). On Windows/WebView2 that native handler sits in front of
the webview and swallows the OS drag events, so they never reach the DOM and our
listeners never fire. The symptom is telling: drag works when you open
`index.html` in Chrome, but does nothing in the built app.

The fix lives in `src-tauri/tauri.conf.json`, on the `main` window:

```jsonc
"dragDropEnabled": false   // let the webview's HTML5 DnD receive events
```

(In Tauri v1 this property was named `fileDropEnabled`.) The trade-off: we lose
native file-drop *onto the window*, which this app doesn't use. If you ever add
that feature, you'll need to re-enable this and handle drops through Tauri's
event API instead of HTML5 DnD.

## Request/response walkthrough

**Startup**
1. `app.js::init()` calls `storage.load()` → `invoke("load_board")`.
2. Rust `load_board` → `storage::load` reads `board.json`, or returns the
   default board if the file doesn't exist.
3. The JSON comes back to JS, becomes `board`, and `render()` paints the screen.

**Editing a card**
1. You change a field in the modal; the event handler mutates the live card
   object inside `board`.
2. `scheduleSave()` sets a 400 ms timer (resetting any pending one).
3. When it fires, `storage.save(board)` → `invoke("save_board", { board })`.
4. Rust `save_board` → `storage::save` writes it atomically.

## Where things live (quick index)

| Concern                       | File / function                          |
| ----------------------------- | ---------------------------------------- |
| App state                     | `board` in `src/app.js`                  |
| Draw the board                | `render()`, `renderColumn()`, `renderCard()` |
| Card editor                   | `openCard()`, `renderSubtasks()`, `closeModal()` in `app.js` |
| Drag & drop (cards)           | `handleDrop()`, `dropIndex()` in `app.js`|
| Drag & drop (reorder columns) | `handleColumnDrop()`, `columnDropIndex()` in `app.js` |
| Save/load bridge (JS side)    | `storage` object in `app.js`             |
| Save/load (Rust side)         | `src-tauri/src/storage.rs`               |
| Commands exposed to JS        | `src-tauri/src/main.rs`                  |
| Theme / colors                | `:root[data-theme=...]` in `src/app.css` |
| Window & installer config     | `src-tauri/tauri.conf.json`              |

## Known limitations / future ideas

- Full `render()` on every change is fine for personal use; for thousands of
  cards, re-render only the affected column.
- No undo. Could keep a small history stack of `board` snapshots.
- No search/filter. Would be a filter applied in `render()`.
- Storage could move to SQLite behind the same `load`/`save` interface if data
  grows large.
