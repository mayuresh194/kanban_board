// Tauri's build script. It runs at compile time and generates the glue code
// (app context, icon embedding, capability checks) that main.rs relies on.
// You almost never need to touch this file.
fn main() {
    tauri_build::build();
}
