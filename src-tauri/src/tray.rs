//! Ícone na bandeja: estado da conexão, pausa geral das respostas automáticas e sair.

use crate::AppState;
use tauri::image::Image;
use tauri::menu::{CheckMenuItem, Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager};

const TRAY_ID: &str = "main";
const ICON: &[u8] = include_bytes!("../icons/tray.png");

pub fn show_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

fn build_menu(app: &AppHandle) -> tauri::Result<Menu<tauri::Wry>> {
    let st = app.state::<AppState>();
    let conn = st.connection.lock().unwrap().clone();
    let status = match conn.state.as_str() {
        "online" => "Conectado ao Slack",
        "connecting" => "Conectando…",
        "reconnecting" => "Reconectando…",
        _ => "Fora do Slack",
    };
    let active = st.rules.enabled().len();
    let paused = st.settings.get().ai.paused;
    let auto_label = match active {
        0 => "Respostas automáticas: nenhuma conversa".to_string(),
        1 => "Respostas automáticas em 1 conversa".to_string(),
        n => format!("Respostas automáticas em {n} conversas"),
    };
    Menu::with_items(
        app,
        &[
            &MenuItem::with_id(app, "status", status, false, None::<&str>)?,
            &MenuItem::with_id(app, "auto", auto_label, false, None::<&str>)?,
            &CheckMenuItem::with_id(app, "pause", "Pausar todas as respostas automáticas", true, paused, None::<&str>)?,
            &PredefinedMenuItem::separator(app)?,
            &MenuItem::with_id(app, "open", "Abrir o Prosa", true, None::<&str>)?,
            &MenuItem::with_id(app, "quit", "Sair", true, None::<&str>)?,
        ],
    )
}

pub fn create(app: &AppHandle) -> tauri::Result<()> {
    TrayIconBuilder::with_id(TRAY_ID)
        .icon(Image::from_bytes(ICON)?)
        .tooltip("Prosa")
        .menu(&build_menu(app)?)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id().as_ref() {
            "open" => show_main(app),
            "pause" => {
                let st = app.state::<AppState>();
                let paused = !st.settings.get().ai.paused;
                let _ = st.settings.update(|s| s.ai.paused = paused);
                let _ = tauri::Emitter::emit(app, "settings-changed", ());
                refresh(app);
            }
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                show_main(tray.app_handle());
            }
        })
        .build(app)?;
    Ok(())
}

pub fn refresh(app: &AppHandle) {
    if let (Some(tray), Ok(menu)) = (app.tray_by_id(TRAY_ID), build_menu(app)) {
        let _ = tray.set_menu(Some(menu));
    }
}
