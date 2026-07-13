const COMMANDS: &[&str] = &["create", "resize", "destroy", "navigate"];

fn main() {
    tauri_plugin::Builder::new(COMMANDS)
        .android_path("android")
        .build();
}
