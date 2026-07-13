// Overlay de WebView nativa para Android: equivalente móvil de los child
// webviews de desktop (create_webview/resize_webview/... en lib.rs).
// Los comandos viven en Kotlin (WebOverlayPlugin); en desktop este plugin se
// registra vacío solo para que los permisos `weboverlay:*` existan en ambas
// plataformas y las capabilities validen.
use tauri::{
    plugin::{Builder, TauriPlugin},
    Runtime,
};

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("weboverlay")
        .setup(|_app, _api| {
            #[cfg(target_os = "android")]
            _api.register_android_plugin("com.steel.weboverlay", "WebOverlayPlugin")?;
            Ok(())
        })
        .build()
}
