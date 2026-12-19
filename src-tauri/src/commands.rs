//! O que a interface pode chamar. Só traduz para as camadas de dentro.

use crate::ai::autopilot::Activity;
use crate::domain::rules::AutoRule;
use crate::domain::settings::Settings;
use crate::domain::workspace::{ConversationView, UserView};
use crate::infra::health::Report;
use crate::slack::{self, api::Credentials, types::*, Connection};
use crate::AppState;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, State};
use tauri_plugin_autostart::ManagerExt;

type R<T> = Result<T, String>;

fn api(st: &AppState) -> R<slack::api::SlackApi> {
    st.api().ok_or_else(|| "Sem conexão com o Slack.".to_string())
}

#[derive(Serialize)]
pub struct Overview {
    connection: Connection,
    session: Option<Session>,
    accounts: Vec<Session>,
    claude_ready: bool,
    version: String,
}

#[tauri::command]
pub async fn overview(app: AppHandle, st: State<'_, AppState>) -> R<Overview> {
    Ok(Overview {
        connection: st.connection.lock().unwrap().clone(),
        session: st.session.lock().unwrap().clone(),
        accounts: st.accounts.get().sessions,
        claude_ready: st.brain().is_ok(),
        version: app.package_info().version.to_string(),
    })
}

#[tauri::command]
pub fn login_open(app: AppHandle) -> R<()> {
    slack::login::open(&app)
}

/// Login avançado: token xoxc e cookie d colados à mão.
#[tauri::command]
pub async fn login_manual(app: AppHandle, token: String, cookie: String) -> R<Session> {
    let token = token.trim().to_string();
    let cookie = cookie.trim().trim_start_matches("d=").to_string();
    if !token.starts_with("xoxc-") || cookie.is_empty() {
        return Err("O token começa com xoxc- e o cookie d com xoxd-.".into());
    }
    let s = slack::sign_in(&app, "https://slack.com/", Credentials { token, cookie }).await?;
    slack::start(app).await?;
    Ok(s)
}

#[tauri::command]
pub async fn switch_account(app: AppHandle, team: String) -> R<()> {
    app.state::<AppState>().accounts.update(|a| a.active = team)?;
    slack::start(app).await
}

#[tauri::command]
pub async fn reconnect(app: AppHandle) -> R<()> {
    slack::start(app).await
}

#[tauri::command]
pub async fn logout(app: AppHandle) -> R<()> {
    slack::stop(&app);
    let st = app.state::<AppState>();
    let team = st.session.lock().unwrap().take().map(|s| s.team_id).unwrap_or_default();
    st.secrets.forget_session(&team);
    st.accounts.update(|a| {
        a.sessions.retain(|s| s.team_id != team);
        a.active = a.sessions.first().map(|s| s.team_id.clone()).unwrap_or_default();
    })?;
    // Apaga a sessão do Slack guardada no navegador do login.
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.clear_all_browsing_data();
    }
    slack::start(app).await
}

#[tauri::command]
pub fn list_conversations(st: State<'_, AppState>) -> Vec<ConversationView> {
    let rules = &st.rules;
    st.ws.lock().unwrap().views(&|id| rules.get(id).is_some_and(|r| r.enabled))
}

#[tauri::command]
pub fn list_users(st: State<'_, AppState>) -> Vec<UserView> {
    st.ws.lock().unwrap().users()
}

#[tauri::command]
pub fn list_groups(st: State<'_, AppState>) -> Vec<Group> {
    st.ws.lock().unwrap().groups()
}

const PAGE: u32 = 80;

/// Abre a conversa: busca as mensagens recentes e marca como lida.
#[tauri::command]
pub async fn open_conversation(app: AppHandle, st: State<'_, AppState>, id: String) -> R<HistoryPage> {
    let api = api(&st)?;
    let page = api.history_page(&id, PAGE, None).await?;
    if let Some(last) = page.messages.last() {
        let _ = api.mark(&id, &last.ts).await;
    }
    {
        let mut ws = st.ws.lock().unwrap();
        ws.set_history(&id, page.messages.clone());
        ws.mark_read(&id);
        ws.open = Some(id);
    }
    meet(&app, &page.messages);
    Ok(page)
}

/// O pedaço do histórico antes da mensagem `before` (ao rolar para cima).
#[tauri::command]
pub async fn older_messages(app: AppHandle, st: State<'_, AppState>, id: String, before: String) -> R<HistoryPage> {
    let page = api(&st)?.history_page(&id, PAGE, Some(&before)).await?;
    meet(&app, &page.messages);
    Ok(page)
}

/// Busca em segundo plano os autores que não vieram na lista de pessoas.
fn meet(app: &AppHandle, list: &[Message]) {
    let st = app.state::<AppState>();
    let ids = st.ws.lock().unwrap().unknown_users(list);
    let Some(api) = st.api().filter(|_| !ids.is_empty()) else { return };
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let mut found = Vec::new();
        for id in ids.iter().take(20) {
            if let Ok(u) = api.user(id).await {
                found.push(u);
            }
        }
        if !found.is_empty() {
            app.state::<AppState>().ws.lock().unwrap().add_users(found);
            let _ = tauri::Emitter::emit(&app, "conversations-changed", ());
        }
    });
}

#[tauri::command]
pub async fn mark_read(st: State<'_, AppState>, id: String, ts: String) -> R<()> {
    Ok(api(&st)?.mark(&id, &ts).await?)
}

#[tauri::command]
pub async fn list_emoji(st: State<'_, AppState>) -> R<std::collections::HashMap<String, String>> {
    Ok(api(&st)?.emoji().await?)
}

#[tauri::command]
pub async fn file_image(st: State<'_, AppState>, url: String) -> R<String> {
    Ok(api(&st)?.media(&url, &["image/"]).await?)
}

#[tauri::command]
pub async fn file_audio(st: State<'_, AppState>, url: String) -> R<String> {
    Ok(api(&st)?.media(&url, &["audio/", "video/", "application/ogg"]).await?)
}

/// O histórico em volta de uma mensagem achada na busca. Não marca nada como lido.
#[tauri::command]
pub async fn messages_around(app: AppHandle, st: State<'_, AppState>, id: String, ts: String) -> R<HistoryPage> {
    let page = api(&st)?.history_around(&id, &ts).await?;
    st.ws.lock().unwrap().open = None;
    meet(&app, &page.messages);
    Ok(page)
}

#[tauri::command]
pub async fn list_sections(st: State<'_, AppState>) -> R<Vec<Section>> {
    Ok(api(&st)?.sections().await?)
}

#[tauri::command]
pub async fn set_star(st: State<'_, AppState>, id: String, on: bool) -> R<()> {
    Ok(api(&st)?.star(&id, on).await?)
}

/// Abre a conversa direta com alguém, mesmo que vocês nunca tenham conversado.
#[tauri::command]
pub async fn open_direct(st: State<'_, AppState>, user: String) -> R<ConversationView> {
    let c = api(&st)?.open_direct(&user).await?;
    let id = c.id.clone();
    let mut ws = st.ws.lock().unwrap();
    ws.add_conversation(c);
    ws.view_of(&id, &|id| st.rules.get(id).is_some_and(|r| r.enabled)).ok_or_else(|| "Conversa não encontrada.".into())
}

/// Busca mensagens em tudo ou, com `scope`, numa conversa só.
#[tauri::command]
pub async fn search_messages(st: State<'_, AppState>, query: String, scope: Option<String>, page: u32) -> R<HitPage> {
    let query = query.trim();
    if query.is_empty() {
        return Ok(HitPage::default());
    }
    let q = match &scope {
        Some(id) => st.ws.lock().unwrap().scoped(query, id).ok_or("Conversa não encontrada.")?,
        None => query.to_string(),
    };
    let mut found = api(&st)?.search(&q, page.max(1)).await?;
    if let Some(id) = &scope {
        found.hits.retain(|h| &h.channel == id);
    }
    Ok(found)
}

#[derive(Serialize)]
pub struct Recording {
    url: String,
    seconds: f32,
    silent: bool,
}

#[tauri::command]
pub async fn audio_start(app: AppHandle, st: State<'_, AppState>) -> R<()> {
    use crate::infra::recorder::Progress;
    st.recorder.start(move |p| {
        let _ = match p {
            Progress::Level(l) => tauri::Emitter::emit(&app, "audio-level", l),
            Progress::Ended => tauri::Emitter::emit(&app, "audio-ended", ()),
        };
    })
}

#[tauri::command]
pub async fn audio_stop(st: State<'_, AppState>) -> R<Recording> {
    use base64::Engine;
    let c = st.recorder.stop().await?;
    let url = format!("data:audio/wav;base64,{}", base64::engine::general_purpose::STANDARD.encode(&c.wav));
    Ok(Recording { url, seconds: c.seconds, silent: c.peak < 0.005 })
}

#[tauri::command]
pub async fn audio_cancel(st: State<'_, AppState>) -> R<()> {
    st.recorder.cancel();
    Ok(())
}

/// Envia a gravação. Se falhar, ela continua guardada para tentar de novo.
#[tauri::command]
pub async fn audio_send(st: State<'_, AppState>, id: String, thread_ts: Option<String>) -> R<()> {
    let clip = st.recorder.clip().ok_or("Nenhuma gravação para enviar.")?;
    st.pilot.human_spoke(&id);
    api(&st)?.upload(&id, thread_ts.as_deref(), "mensagem-de-voz.wav", "Mensagem de voz", clip.wav).await?;
    st.recorder.cancel();
    Ok(())
}

#[tauri::command]
pub fn close_conversation(st: State<'_, AppState>) {
    st.ws.lock().unwrap().open = None;
}

#[tauri::command]
pub async fn thread(st: State<'_, AppState>, id: String, ts: String) -> R<Vec<Message>> {
    Ok(api(&st)?.replies(&id, &ts).await?)
}

#[tauri::command]
pub async fn send_message(st: State<'_, AppState>, id: String, text: String, thread_ts: Option<String>) -> R<Message> {
    if text.trim().is_empty() {
        return Err("Mensagem vazia.".into());
    }
    st.pilot.human_spoke(&id);
    Ok(api(&st)?.post(&id, &text, thread_ts.as_deref()).await?)
}

#[tauri::command]
pub async fn react(st: State<'_, AppState>, id: String, ts: String, name: String, add: bool) -> R<()> {
    Ok(api(&st)?.react(&id, &ts, &name, add).await?)
}

#[tauri::command]
pub fn get_rule(st: State<'_, AppState>, id: String) -> AutoRule {
    st.rules.get(&id).unwrap_or_default()
}

#[tauri::command]
pub fn set_rule(app: AppHandle, st: State<'_, AppState>, id: String, rule: AutoRule) -> R<()> {
    let enabling = rule.enabled && !st.rules.get(&id).is_some_and(|r| r.enabled);
    st.rules.set(&id, rule)?;
    if enabling {
        // Ligar de novo começa do zero, sem a pausa de "respostas seguidas".
        st.pilot.brakes.lock().unwrap().human_spoke(&id);
    }
    crate::tray::refresh(&app);
    Ok(())
}

/// Rascunho do Claude para você revisar no campo de mensagem.
#[tauri::command]
pub async fn suggest_reply(st: State<'_, AppState>, id: String, hint: String, thread_ts: Option<String>) -> R<String> {
    let api = api(&st)?;
    let history = match thread_ts.as_deref().filter(|t| !t.is_empty()) {
        Some(t) => api.replies(&id, t).await?,
        None => api.history(&id, 30).await?,
    };
    let (transcript, owner, name) = {
        let ws = st.ws.lock().unwrap();
        let c = ws.conversation(&id).cloned().unwrap_or_default();
        (ws.transcript(&history), ws.user_label(&ws.me), ws.display_name(&c))
    };
    let ai = st.settings.get().ai;
    let rule = st.rules.get(&id).unwrap_or_default();
    let ctx = crate::ai::Context {
        owner: &owner,
        conversation: &name,
        persona: &ai.persona,
        instructions: &rule.instructions,
        transcript: &transcript,
    };
    let brain = st.brain()?;
    crate::ai::suggest(&brain, &ai.model, &ctx, &hint).await
}

#[tauri::command]
pub fn activity(st: State<'_, AppState>) -> Vec<Activity> {
    st.pilot.activity()
}

#[derive(Serialize, Deserialize)]
pub struct SettingsView {
    #[serde(flatten)]
    settings: Settings,
    launch_at_login: bool,
    has_claude_key: bool,
}

#[tauri::command]
pub async fn get_settings(app: AppHandle, st: State<'_, AppState>) -> R<SettingsView> {
    Ok(SettingsView {
        settings: st.settings.get(),
        launch_at_login: app.autolaunch().is_enabled().unwrap_or(false),
        has_claude_key: st.secrets.claude_key().is_some(),
    })
}

#[tauri::command]
pub fn save_settings(app: AppHandle, st: State<'_, AppState>, settings: Settings, launch_at_login: bool) -> R<()> {
    let settings = Settings { ai: settings.ai.normalized(), ..settings };
    st.settings.update(|s| *s = settings)?;
    let auto = app.autolaunch();
    if auto.is_enabled().unwrap_or(false) != launch_at_login {
        let r = if launch_at_login { auto.enable() } else { auto.disable() };
        r.map_err(|e| format!("Não consegui mudar o início automático: {e}"))?;
    }
    crate::tray::refresh(&app);
    Ok(())
}

#[tauri::command]
pub fn set_paused(app: AppHandle, st: State<'_, AppState>, paused: bool) -> R<()> {
    st.settings.update(|s| s.ai.paused = paused)?;
    crate::tray::refresh(&app);
    Ok(())
}

#[tauri::command]
pub async fn set_claude_key(st: State<'_, AppState>, key: String) -> R<()> {
    let key = key.trim();
    if !key.is_empty() && !key.starts_with("sk-ant-") {
        return Err("A chave do Claude começa com sk-ant-.".into());
    }
    st.secrets.set_claude_key(key)
}

#[tauri::command]
pub fn diagnostics(st: State<'_, AppState>) -> Report {
    st.health.report()
}

#[tauri::command]
pub async fn claude_status(app: AppHandle) -> crate::ai::claude_code::Status {
    crate::refresh_claude(&app).await
}

/// "Conectar ao Claude": começa o `claude auth login` e abre a página no navegador.
#[tauri::command]
pub async fn claude_login_start(app: AppHandle) -> R<String> {
    use tauri_plugin_opener::OpenerExt;
    let st = app.state::<AppState>();
    let mut slot = st.claude_login.lock().await;
    *slot = None; // um login novo substitui o anterior
    let (login, url) = crate::ai::claude_code::Login::start().await?;
    *slot = Some(login);
    drop(slot);
    let _ = app.opener().open_url(&url, None::<&str>);
    // Quando o login terminar (com ou sem código), confere o status e avisa a tela.
    let app2 = app.clone();
    tauri::async_runtime::spawn(async move {
        loop {
            tokio::time::sleep(std::time::Duration::from_secs(2)).await;
            let st = app2.state::<AppState>();
            let mut slot = st.claude_login.lock().await;
            let Some(login) = slot.as_mut() else { break };
            if login.finished() {
                *slot = None;
                drop(slot);
                crate::refresh_claude(&app2).await;
                break;
            }
        }
    });
    Ok(url)
}

/// Se a página do Claude mostrar um código, ele vem por aqui.
#[tauri::command]
pub async fn claude_login_code(app: AppHandle, code: String) -> R<()> {
    let st = app.state::<AppState>();
    let mut slot = st.claude_login.lock().await;
    slot.as_mut().ok_or("Clique em \"Conectar ao Claude\" de novo.")?.send_code(&code).await
}
