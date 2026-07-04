// ===========================================================================
// main.rs  —  the Rust "backend" of the Kanban app.
//
// This file is deliberately tiny. Its only jobs are:
//   1. Register two commands the web UI can call: load_board / save_board.
//   2. Start the Tauri window.
//
// All the real UI logic lives in the frontend (src/app.js). All the file
// reading/writing lives in storage.rs. Keeping those concerns separated is
// what makes the codebase easy to read and change.
// ===========================================================================

// Hide the extra console window on Windows in release builds. In debug builds
// we keep the console so you can see println! output while developing.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod storage; // pulls in storage.rs (the JSON read/write module)

// ---------------------------------------------------------------------------
// COMMAND: load_board
// Called by the UI on startup. Returns the saved board as JSON, or a fresh
// default board if no save file exists yet.
//
// `serde_json::Value` means "any JSON" — the Rust side does not need to know
// the exact shape of the board, which keeps the backend generic. The frontend
// owns the data model.
// ---------------------------------------------------------------------------
#[tauri::command]
fn load_board(app: tauri::AppHandle) -> Result<serde_json::Value, String> {
    storage::load(&app)
}

// ---------------------------------------------------------------------------
// COMMAND: save_board
// Called by the UI (debounced) whenever the board changes. Writes the JSON to
// disk atomically. Returns Ok(()) or an error string the UI can log.
// ---------------------------------------------------------------------------
#[tauri::command]
fn save_board(app: tauri::AppHandle, board: serde_json::Value) -> Result<(), String> {
    storage::save(&app, &board)
}

fn main() {
    tauri::Builder::default()
        // Expose our two commands to JavaScript. In the UI you call them via
        // window.__TAURI__.core.invoke("load_board") etc.
        .invoke_handler(tauri::generate_handler![load_board, save_board])
        .run(tauri::generate_context!())
        .expect("error while running the Kanban application");
}
