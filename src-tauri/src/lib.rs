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
pub mod mcp;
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

/// O que fazer com os argumentos de `prosa` (sem o nome do programa).
#[derive(Debug, PartialEq)]
pub enum Launch {
    /// A janela, como no menu de aplicativos ou ao entrar no computador.
    App,
    /// `prosa mcp`: o servidor MCP do terminal.
    Mcp,
    /// Um comando que esta versão não conhece, de uma versão mais nova ou de outro programa.
    /// Abrir a janela aqui faria o Prosa aparecer sozinho a cada vez que alguém o chamasse.
    Unknown(String),
}

pub fn launch(args: impl IntoIterator<Item = String>) -> Launch {
    match args.into_iter().find(|a| !a.starts_with('-')) {
        None => Launch::App,
        Some(cmd) if cmd == "mcp" => Launch::Mcp,
        Some(cmd) => Launch::Unknown(cmd),
    }
}

pub struct AppState {
    pub settings: SettingsStore,
    pub accounts: AccountStore,
    pub rules: RuleStore,
    pub secrets: SecretStore,
    pub health: Health,
    pub pilot: Autopilot,
    pub recorder: infra::recorder::Recorder,
    pub ws: Mutex<Workspace>,
    /// A atividade: menções, diretas, respostas nas suas threads e reações.
    pub inbox: Mutex<domain::inbox::Inbox>,
    pub session: Mutex<Option<Session>>,
    pub api: Mutex<Option<SlackApi>>,
    pub stop: Mutex<Option<watch::Sender<bool>>>,
    /// De quem o tempo real acompanha a presença (online ou ausente).
    pub presence_people: Mutex<Option<watch::Sender<Vec<String>>>>,
    pub connection: Mutex<Connection>,
    /// Login do Claude Code (assinatura): conferido ao abrir e depois de cada login.
    pub claude: Mutex<ai::claude_code::Status>,
    pub claude_login: tokio::sync::Mutex<Option<ai::claude_code::Login>>,
    /// Pasta vazia onde o Claude Code roda (sem projeto, sem CLAUDE.md).
    pub claude_dir: std::path::PathBuf,
}

impl AppState {
    pub fn api(&self) -> Option<SlackApi> {
        self.api.lock().unwrap().clone()
    }

    pub fn claude_key(&self) -> Option<String> {
        self.secrets.claude_key()
    }

    /// O Claude configurado nas preferências, pronto para uso, ou o motivo de não estar.
    pub fn brain(&self) -> Result<ai::Brain, String> {
        match self.settings.get().ai.engine {
            domain::settings::Engine::Subscription => {
                let s = self.claude.lock().unwrap().clone();
                if !s.installed {
                    Err("Instale o Claude Code para usar a sua assinatura, ou use uma chave da API.".into())
                } else if !s.logged_in {
                    Err("Conecte o Claude em Preferências > IA.".into())
                } else {
                    Ok(ai::Brain::Subscription { workdir: self.claude_dir.clone() })
                }
            }
            domain::settings::Engine::Api => ai::client(self.claude_key()).map(ai::Brain::Api),
        }
    }
}

/// Confere o login do Claude Code e avisa a interface.
pub async fn refresh_claude(app: &tauri::AppHandle) -> ai::claude_code::Status {
    let s = ai::claude_code::status().await;
    *app.state::<AppState>().claude.lock().unwrap() = s.clone();
    let _ = tauri::Emitter::emit(app, "claude-changed", s.clone());
    s
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        // Só traz a janela quando alguém abre o Prosa, não quando chamam um comando dele.
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            if launch(args.into_iter().skip(1)) == Launch::App {
                tray::show_main(app);
            }
        }))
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
                recorder: Default::default(),
                ws: Mutex::new(Workspace::default()),
                inbox: Mutex::new(Default::default()),
                session: Mutex::new(None),
                api: Mutex::new(None),
                stop: Mutex::new(None),
                presence_people: Mutex::new(None),
                connection: Mutex::new(Connection { state: "connecting".into(), message: String::new() }),
                claude: Mutex::new(Default::default()),
                claude_login: tokio::sync::Mutex::new(None),
                claude_dir: app.path().app_cache_dir()?.join("claude"),
            });
            app.manage(mcp::McpState::default());
            mcp::start(&handle);
            tray::create(&handle)?;
            if !minimized {
                tray::show_main(&handle);
            }
            updater::start(&handle);
            let h2 = handle.clone();
            tauri::async_runtime::spawn(async move {
                refresh_claude(&h2).await;
            });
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
            commands::list_groups,
            commands::list_presence,
            commands::open_conversation,
            commands::close_conversation,
            commands::thread,
            commands::older_messages,
            commands::mark_read,
            commands::list_emoji,
            commands::file_image,
            commands::file_audio,
            commands::messages_around,
            commands::list_sections,
            commands::set_star,
            commands::open_direct,
            commands::join_huddle,
            commands::search_messages,
            commands::audio_start,
            commands::audio_stop,
            commands::audio_cancel,
            commands::audio_send,
            commands::send_files,
            commands::send_message,
            commands::edit_message,
            commands::delete_message,
            commands::react,
            commands::get_rule,
            commands::set_rule,
            commands::suggest_reply,
            commands::activity,
            commands::list_inbox,
            commands::read_inbox,
            commands::get_settings,
            commands::save_settings,
            commands::set_paused,
            commands::set_claude_key,
            commands::diagnostics,
            commands::claude_status,
            commands::claude_login_start,
            commands::claude_login_code,
            mcp::mcp_command,
            mcp::mcp_attention,
            mcp::mcp_ready,
            mcp::mcp_reply,
        ])
        .build(tauri::generate_context!())
        .expect("erro ao iniciar o Prosa");

    app.run(|handle, event| {
        if let RunEvent::Exit = event {
            mcp::stop();
            updater::install_on_exit(handle);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn args(list: &[&str]) -> Vec<String> {
        list.iter().map(|a| a.to_string()).collect()
    }

    #[test]
    fn so_abre_a_janela_sem_comando() {
        assert_eq!(launch(args(&[])), Launch::App);
        assert_eq!(launch(args(&[MINIMIZED_ARG])), Launch::App);
        assert_eq!(launch(args(&["mcp"])), Launch::Mcp);
        assert_eq!(launch(args(&["--minimized", "mcp"])), Launch::Mcp);
        assert_eq!(launch(args(&["serve"])), Launch::Unknown("serve".into()));
    }
}
