// ===========================================================================
// storage.rs  —  the ONLY place that touches the disk.
//
// Everything about *how* the board is persisted is isolated here. If you ever
// want to switch from a JSON file to SQLite, you only rewrite this file; the
// rest of the app (main.rs and the UI) does not change, because it only ever
// calls load() and save().
//
// Design choices, and why:
//   * We store ONE json file (board.json) in the OS "app data" directory.
//     On Windows that resolves to  C:\Users\<you>\AppData\Roaming\com.kanban.board\
//   * Writes are ATOMIC: we write to a temp file first, then rename it over the
//     real file. A rename is atomic on all major OSes, so a crash mid-write can
//     never leave you with a half-written, corrupted board.
//   * We never hold two copies of the board in memory; we stream it straight
//     to the temp file. This keeps memory use low, per the project goals.
// ===========================================================================

use std::fs;
use std::io::Write;
use std::path::PathBuf;
use tauri::{AppHandle, Manager};

const FILE_NAME: &str = "board.json";

// ---------------------------------------------------------------------------
// Resolve the full path to board.json, creating the app-data folder if needed.
// ---------------------------------------------------------------------------
fn board_path(app: &AppHandle) -> Result<PathBuf, String> {
    // app_data_dir() gives the per-user, per-app data folder for this identifier.
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("could not resolve app data dir: {e}"))?;

    // Make sure the folder exists before we try to write into it.
    fs::create_dir_all(&dir).map_err(|e| format!("could not create data dir: {e}"))?;

    Ok(dir.join(FILE_NAME))
}

// ---------------------------------------------------------------------------
// LOAD: read board.json and parse it. If the file does not exist yet (first
// run), hand back a sensible default board so the UI has something to show.
// ---------------------------------------------------------------------------
pub fn load(app: &AppHandle) -> Result<serde_json::Value, String> {
    let path = board_path(app)?;

    if !path.exists() {
        return Ok(default_board());
    }

    let text = fs::read_to_string(&path).map_err(|e| format!("could not read board: {e}"))?;

    // If the file is somehow corrupt/unparseable, fail loudly with a clear
    // message rather than silently wiping the user's data.
    serde_json::from_str(&text).map_err(|e| format!("board.json is not valid JSON: {e}"))
}

// ---------------------------------------------------------------------------
// SAVE: write the board atomically (temp file -> fsync -> rename).
// ---------------------------------------------------------------------------
pub fn save(app: &AppHandle, board: &serde_json::Value) -> Result<(), String> {
    let path = board_path(app)?;
    let tmp = path.with_extension("json.tmp");

    // Pretty-print so the file is human-readable and easy to inspect/debug.
    let text =
        serde_json::to_string_pretty(board).map_err(|e| format!("could not serialize board: {e}"))?;

    // Scope the File so it is closed before we rename.
    {
        let mut f = fs::File::create(&tmp).map_err(|e| format!("could not open temp file: {e}"))?;
        f.write_all(text.as_bytes())
            .map_err(|e| format!("could not write temp file: {e}"))?;
        // Flush OS buffers to disk so the rename really commits durable data.
        f.sync_all().map_err(|e| format!("could not fsync temp file: {e}"))?;
    }

    // Atomic swap: after this line board.json is either the OLD or the NEW file,
    // never a partial mix.
    fs::rename(&tmp, &path).map_err(|e| format!("could not commit board file: {e}"))?;

    Ok(())
}

// ---------------------------------------------------------------------------
// The starter state shown on first launch: one board ("My Board") with three
// classic columns and no cards. The shape here MUST match what src/app.js
// expects (see the data-shape comment at the top of app.js). Older single-board
// save files are upgraded on load by app.js::migrate, so the backend only ever
// needs to emit the current shape.
// ---------------------------------------------------------------------------
fn default_board() -> serde_json::Value {
    serde_json::json!({
        "version": 2,
        "theme": "dark",
        "activeBoardId": "board-default",
        "boards": [
            {
                "id": "board-default",
                "name": "My Board",
                "columns": [
                    { "id": "col-todo",        "title": "To Do",       "cards": [] },
                    { "id": "col-inprogress",  "title": "In Progress", "cards": [] },
                    { "id": "col-done",        "title": "Done",        "cards": [] }
                ]
            }
        ]
    })
}
