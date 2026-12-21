//! Liga o app ao Slack: entra com a sessão guardada, carrega o workspace, mantém o
//! tempo real e repassa cada evento para a interface, as notificações e o piloto automático.
//!
//! Toda a parte que conhece o Slack fica nesta pasta. Se a API mudar, é aqui que se mexe.

pub mod api;
pub mod login;
pub mod rtm;
pub mod types;

use crate::domain::workspace::Workspace;
use crate::AppState;
use api::{Credentials, SlackApi};
use rtm::RtmEvent;
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_notification::NotificationExt;
use tokio::sync::{mpsc, watch};
use types::{Message, Session};

#[derive(Debug, Clone, Serialize, Default)]
pub struct Connection {
    /// signed_out | connecting | online | reconnecting
    pub state: String,
    pub message: String,
}

#[derive(Clone, Serialize)]
struct MessageEvent<'a> {
    channel: &'a str,
    message: &'a Message,
}

fn set_connection(app: &AppHandle, state: &str, message: &str) {
    let c = Connection { state: state.into(), message: message.into() };
    *app.state::<AppState>().connection.lock().unwrap() = c.clone();
    let _ = app.emit("slack-connection", c);
    crate::tray::refresh(app);
}

/// Entra no workspace ativo com a sessão do cofre. Sem sessão, fica em "signed_out".
pub async fn start(app: AppHandle) -> Result<(), String> {
    stop(&app);
    let st = app.state::<AppState>();
    let Some(session) = st.accounts.get().active().cloned() else {
        set_connection(&app, "signed_out", "");
        return Ok(());
    };
    let Some(creds) = st.secrets.session(&session.team_id) else {
        set_connection(&app, "signed_out", "Entre de novo no Slack.");
        return Ok(());
    };
    set_connection(&app, "connecting", &format!("Entrando em {}…", session.team_name));
    let api = SlackApi::new(&session.team_url, creds);
    let me = match api.auth_test().await {
        Ok(s) => s,
        Err(api::ApiError::SignedOut(c)) => {
            set_connection(&app, "signed_out", &api::ApiError::SignedOut(c).to_string());
            return Ok(());
        }
        Err(e) => {
            set_connection(&app, "reconnecting", &e.to_string());
            return Err(e.to_string());
        }
    };
    let (users, conversations, counts, groups) =
        tokio::join!(api.users(), api.conversations(), api.counts(), api.groups());
    let mut ws = Workspace::new(&me.user_id);
    ws.set_users(users.map_err(String::from)?);
    ws.set_conversations(conversations.map_err(String::from)?);
    // Sem a contagem o app funciona igual, só não mostra as não lidas antigas.
    ws.set_counts(counts.unwrap_or_default());
    // Sem os grupos, a menção aparece como "@grupo".
    ws.set_groups(groups.unwrap_or_default());
    let (people_tx, people_rx) = watch::channel(ws.presence_ids());
    *st.ws.lock().unwrap() = ws;
    *st.presence_people.lock().unwrap() = Some(people_tx);
    st.rules.set_team(&me.team_id);
    *st.session.lock().unwrap() = Some(me.clone());
    *st.api.lock().unwrap() = Some(api.clone());
    let _ = app.emit("conversations-changed", ());

    let (tx, rx) = mpsc::unbounded_channel();
    let (stop_tx, stop_rx) = watch::channel(false);
    *st.stop.lock().unwrap() = Some(stop_tx);
    tauri::async_runtime::spawn(rtm::run(api, tx, stop_rx, people_rx));
    tauri::async_runtime::spawn(pump(app.clone(), rx));
    Ok(())
}

pub fn stop(app: &AppHandle) {
    let st = app.state::<AppState>();
    if let Some(s) = st.stop.lock().unwrap().take() {
        let _ = s.send(true);
    }
    *st.api.lock().unwrap() = None;
}

/// Guarda uma sessão nova (do login ou digitada) e entra com ela.
pub async fn sign_in(app: &AppHandle, base: &str, creds: Credentials) -> Result<Session, String> {
    let api = SlackApi::new(base, creds.clone());
    let session = api.auth_test().await?;
    let st = app.state::<AppState>();
    st.secrets.set_session(&session.team_id, &creds)?;
    st.accounts.update(|a| {
        a.sessions.retain(|s| s.team_id != session.team_id);
        a.sessions.push(session.clone());
        a.active = session.team_id.clone();
    })?;
    Ok(session)
}

async fn pump(app: AppHandle, mut rx: mpsc::UnboundedReceiver<RtmEvent>) {
    while let Some(ev) = rx.recv().await {
        let st = app.state::<AppState>();
        match ev {
            RtmEvent::Connected => set_connection(&app, "online", ""),
            RtmEvent::Disconnected(why) => set_connection(&app, "reconnecting", &why),
            RtmEvent::SignedOut(code) => {
                set_connection(&app, "signed_out", &api::ApiError::SignedOut(code).to_string());
                return;
            }
            RtmEvent::Message { channel, message } => on_message(&app, &channel, message),
            RtmEvent::Changed { channel, message } => {
                st.ws.lock().unwrap().change(&channel, message.clone());
                let _ = app.emit("slack-changed", MessageEvent { channel: &channel, message: &message });
            }
            RtmEvent::Deleted { channel, ts } => {
                st.ws.lock().unwrap().delete(&channel, &ts);
                let _ = app.emit("slack-deleted", serde_json::json!({ "channel": channel, "ts": ts }));
            }
            RtmEvent::Reaction { channel, ts, user, name, added } => {
                st.ws.lock().unwrap().react(&channel, &ts, &user, &name, added);
                let _ = app.emit(
                    "slack-reaction",
                    serde_json::json!({ "channel": channel, "ts": ts, "user": user, "name": name, "added": added }),
                );
            }
            RtmEvent::Marked { channel, .. } => {
                st.ws.lock().unwrap().mark_read(&channel);
                emit_view(&app, &channel);
            }
            RtmEvent::Presence { users, active } => {
                st.ws.lock().unwrap().set_presence(&users, active);
                let _ = app.emit("slack-presence", serde_json::json!({ "users": users, "active": active }));
            }
            RtmEvent::Typing { channel, user } => {
                let _ = app.emit("slack-typing", serde_json::json!({ "channel": channel, "user": user }));
            }
            RtmEvent::ConversationsChanged => {
                if let Some(api) = st.api() {
                    if let Ok(list) = api.conversations().await {
                        st.ws.lock().unwrap().set_conversations(list);
                        follow_presence(&app);
                        let _ = app.emit("conversations-changed", ());
                    }
                }
            }
            RtmEvent::SectionsChanged => {
                let _ = app.emit("sections-changed", ());
            }
            RtmEvent::Unknown(kind) => st.health.unknown_event(&kind),
        }
    }
}

/// Conversas mudaram: passa a acompanhar a presença de quem entrou nelas.
fn follow_presence(app: &AppHandle) {
    let st = app.state::<AppState>();
    let ids = st.ws.lock().unwrap().presence_ids();
    let people = st.presence_people.lock().unwrap();
    if let Some(tx) = people.as_ref() {
        tx.send_if_modified(|old| {
            let changed = *old != ids;
            *old = ids;
            changed
        });
    }
}

fn emit_view(app: &AppHandle, channel: &str) {
    let st = app.state::<AppState>();
    let rules = &st.rules;
    let view = st.ws.lock().unwrap().view_of(channel, &|id| rules.get(id).is_some_and(|r| r.enabled));
    if let Some(v) = view {
        let _ = app.emit("conversation-updated", v);
    }
}

fn on_message(app: &AppHandle, channel: &str, message: Message) {
    let st = app.state::<AppState>();
    let (counts, me, name, author, is_direct) = {
        let mut ws = st.ws.lock().unwrap();
        if ws.conversation(channel).is_none() {
            // Conversa nova (ex.: alguém abriu uma direta): recarrega a lista.
            let app = app.clone();
            tauri::async_runtime::spawn(async move {
                let st = app.state::<AppState>();
                if let Some(api) = st.api() {
                    if let Ok(list) = api.conversations().await {
                        st.ws.lock().unwrap().set_conversations(list);
                        follow_presence(&app);
                        let _ = app.emit("conversations-changed", ());
                    }
                }
            });
        }
        let counts = ws.add(channel, message.clone());
        let c = ws.conversation(channel).cloned().unwrap_or_default();
        (counts, ws.me.clone(), ws.display_name(&c), ws.user_label(&message.user), c.is_im)
    };
    let _ = app.emit("slack-message", MessageEvent { channel, message: &message });
    emit_view(app, channel);

    if message.user == me {
        st.pilot.human_spoke(channel);
        return;
    }
    let mentioned = is_direct || message.text.contains(&format!("<@{me}>"));
    let focused = app.get_webview_window("main").and_then(|w| w.is_focused().ok()).unwrap_or(false);
    if counts && mentioned && !focused && st.settings.get().notifications && message.is_plain() {
        let title = if is_direct { author } else { format!("{author} em #{name}") };
        let body = st.ws.lock().unwrap().readable(&message.text);
        let _ = app.notification().builder().title(title).body(crate::ai::autopilot::short_text(&body)).show();
    }
    st.pilot.consider(app, channel, &message);
}
#[cfg(all(test, feature = "ao-vivo"))]
mod contract;
#[cfg(test)]
mod fake;
