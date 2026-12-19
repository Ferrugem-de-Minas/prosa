//! Prosa: cliente leve do Slack, com respostas automáticas pelo Claude.
//!
//! Camadas, de dentro para fora:
//! - `domain`   regras puras: estado do workspace, regras de resposta, preferências
//! - `slack`    tudo que conhece o Slack (API, tempo real, login). Mudou a API? É aqui.
//! - `ai`       Claude: decidir e escrever respostas; o piloto automático
//! - `infra`    arquivos, cofre de segredos, diagnóstico
//! - `commands`, `tray`, `updater` e este arquivo: a montagem do app

mod ai;
mod commands;
mod domain;
mod infra;
mod slack;
mod tray;
mod updater;

use ai::autopilot::Autopilot;
use domain::workspace::Workspace;
use infra::health::Health;
use infra::secrets::SecretStore;
use infra::store::{AccountStore, RuleStore, SettingsStore};
use slack::api::SlackApi;
use slack::types::Session;
use slack::Connection;
use std::sync::Mutex;
use tauri::{Manager, RunEvent, WindowEvent};
use tauri_plugin_autostart::MacosLauncher;
use tokio::sync::watch;

pub const MINIMIZED_ARG: &str = "--minimized";

pub struct AppState {
    pub settings: SettingsStore,
    pub accounts: AccountStore,
    pub rules: RuleStore,
    pub secrets: SecretStore,
    pub health: Health,
    pub pilot: Autopilot,
    pub ws: Mutex<Workspace>,
    pub session: Mutex<Option<Session>>,
    pub api: Mutex<Option<SlackApi>>,
    pub stop: Mutex<Option<watch::Sender<bool>>>,
    pub connection: Mutex<Connection>,
}

impl AppState {
    pub fn api(&self) -> Option<SlackApi> {
        self.api.lock().unwrap().clone()
    }

    pub fn claude_key(&self) -> Option<String> {
        self.secrets.claude_key()
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| tray::show_main(app)))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_autostart::init(MacosLauncher::LaunchAgent, Some(vec![MINIMIZED_ARG])))
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|app| {
            let dir = app.path().app_config_dir()?;
            let handle = app.handle().clone();
            let settings = SettingsStore::open(dir.join("settings.json"));
            let minimized = settings.get().start_minimized || std::env::args().any(|a| a == MINIMIZED_ARG);
            app.manage(AppState {
                settings,
                accounts: AccountStore::open(dir.join("contas.json")),
                rules: RuleStore::open(dir.join("regras.json")),
                secrets: SecretStore::new("app.prosa.slack"),
                health: Health::default(),
                pilot: Autopilot::default(),
                ws: Mutex::new(Workspace::default()),
                session: Mutex::new(None),
                api: Mutex::new(None),
                stop: Mutex::new(None),
                connection: Mutex::new(Connection { state: "connecting".into(), message: String::new() }),
            });
            tray::create(&handle)?;
            if !minimized {
                tray::show_main(&handle);
            }
            updater::start(&handle);
            tauri::async_runtime::spawn(async move {
                let _ = slack::start(handle).await;
            });
            Ok(())
        })
        .on_window_event(|window, event| {
            if let WindowEvent::CloseRequested { api, .. } = event {
                if window.label() == "main" && window.app_handle().state::<AppState>().settings.get().close_to_tray {
                    api.prevent_close();
                    let _ = window.hide();
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            commands::overview,
            commands::login_open,
            commands::login_manual,
            commands::switch_account,
            commands::reconnect,
            commands::logout,
            commands::list_conversations,
            commands::list_users,
            commands::open_conversation,
            commands::close_conversation,
            commands::thread,
            commands::send_message,
            commands::react,
            commands::get_rule,
            commands::set_rule,
            commands::suggest_reply,
            commands::activity,
            commands::get_settings,
            commands::save_settings,
            commands::set_paused,
            commands::set_claude_key,
            commands::diagnostics,
        ])
        .build(tauri::generate_context!())
        .expect("erro ao iniciar o Prosa");

    app.run(|handle, event| {
        if let RunEvent::Exit = event {
            updater::install_on_exit(handle);
        }
    });
}
