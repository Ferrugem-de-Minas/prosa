//! Liga o app ao Slack: entra com a sessão guardada, carrega o workspace, mantém o
//! tempo real e repassa cada evento para a interface, as notificações e o piloto automático.
//!
//! Toda a parte que conhece o Slack fica nesta pasta. Se a API mudar, é aqui que se mexe.

pub mod api;
pub mod login;
pub mod rtm;
pub mod types;

use crate::domain::inbox::{self, Inbox, InboxItem, InboxKind};
use crate::domain::workspace::{HuddleChange, Workspace};
use crate::AppState;
use api::{Credentials, SlackApi};
use rtm::RtmEvent;
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_notification::NotificationExt;
use tokio::sync::{mpsc, watch};
use types::{Message, Room, Session};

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
    ws.set_team(&me.team_id);
    ws.set_users(users.map_err(String::from)?);
    ws.set_conversations(conversations.map_err(String::from)?);
    // Sem a contagem o app funciona igual, só não mostra as não lidas antigas.
    let counts = counts.unwrap_or_default();
    let mut feed = Inbox::default();
    feed.set_last_read(counts.iter().map(|c| (c.id.clone(), c.last_read.clone())));
    *st.inbox.lock().unwrap() = feed;
    let recent_directs = directs_by_latest(&counts);
    ws.set_counts(counts);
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
    tauri::async_runtime::spawn(seed_inbox(app.clone(), api.clone(), recent_directs));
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
                st.inbox.lock().unwrap().change(&channel, &message);
                inbox_changed(&app);
                let _ = app.emit("slack-changed", MessageEvent { channel: &channel, message: &message });
                if let Some(room) = &message.room {
                    on_huddle(&app, &channel, room, None);
                }
            }
            RtmEvent::Huddle(room) => {
                for channel in &room.channels {
                    on_huddle(&app, channel, &room, None);
                }
            }
            RtmEvent::HuddleInvite { room, from } => {
                for channel in &room.channels {
                    on_huddle(&app, channel, &room, Some(&from));
                }
            }
            RtmEvent::HuddleCancel { channel, room } => {
                let _ = app.emit("huddle-ring-stop", serde_json::json!({ "channel": channel, "room": room }));
            }
            RtmEvent::Deleted { channel, ts } => {
                st.ws.lock().unwrap().delete(&channel, &ts);
                st.inbox.lock().unwrap().delete(&channel, &ts);
                inbox_changed(&app);
                let _ = app.emit("slack-deleted", serde_json::json!({ "channel": channel, "ts": ts }));
            }
            RtmEvent::Reaction { channel, ts, user, name, added, owner } => {
                st.ws.lock().unwrap().react(&channel, &ts, &user, &name, added);
                on_reaction(&app, &channel, &ts, &user, &name, added, &owner);
                let _ = app.emit(
                    "slack-reaction",
                    serde_json::json!({ "channel": channel, "ts": ts, "user": user, "name": name, "added": added }),
                );
            }
            RtmEvent::Marked { channel, ts } => {
                st.ws.lock().unwrap().mark_read(&channel);
                st.inbox.lock().unwrap().mark(&channel, &ts);
                inbox_changed(&app);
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
    let (me, name, author, direct, group, is_open) = {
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
        ws.add(channel, message.clone());
        let c = ws.conversation(channel).cloned().unwrap_or_default();
        let author = if message.user.is_empty() { message.username.clone() } else { ws.user_label(&message.user) };
        let open = ws.open.as_deref() == Some(channel);
        (ws.me.clone(), ws.display_name(&c), author, c.is_im || c.is_mpim, c.is_mpim, open)
    };
    let _ = app.emit("slack-message", MessageEvent { channel, message: &message });
    emit_view(app, channel);
    if let Some(room) = &message.room {
        on_huddle(app, channel, room, None);
    }

    if message.user == me {
        st.pilot.human_spoke(channel);
        return;
    }
    if let Some(kind) = inbox::classify(&me, direct, &message) {
        let fresh = st.inbox.lock().unwrap().add(vec![InboxItem::from_message(kind, channel, &message)]);
        if !fresh.is_empty() {
            inbox_changed(app);
        }
        // Na conversa aberta você já está vendo a mensagem; numa thread, talvez não.
        let seen_here = is_open && !message.is_thread_reply();
        let focused = app.get_webview_window("main").and_then(|w| w.is_focused().ok()).unwrap_or(false);
        let personal = kind != InboxKind::Mention || message.text.contains(&format!("<@{me}>"));
        if !fresh.is_empty() && personal && !seen_here && !focused && st.settings.get().notifications {
            let title = notification_title(kind, &author, &name, group);
            let body = st.ws.lock().unwrap().readable(&fresh[0].text);
            let _ = app.notification().builder().title(title).body(crate::ai::autopilot::short_text(&body)).show();
        }
    }
    st.pilot.consider(app, channel, &message);
}

/// Alguém chamando você: a interface mostra o aviso com Entrar e Ignorar, e toca.
#[derive(Clone, Serialize)]
struct Ring<'a> {
    channel: &'a str,
    room: &'a str,
    from: &'a str,
    /// Nome da conversa, quando não é direta.
    conversation: String,
}

/// Atualiza a huddle da conversa na tela e avisa quando chamam você: num convite (`inviter`)
/// ou quando alguém começa uma huddle numa conversa direta ou em grupo.
fn on_huddle(app: &AppHandle, channel: &str, room: &Room, inviter: Option<&str>) {
    let st = app.state::<AppState>();
    let me = st.ws.lock().unwrap().me.clone();
    let (change, notice) = {
        let mut ws = st.ws.lock().unwrap();
        let change = ws.set_huddle(channel, room);
        let direct = ws.conversation(channel).is_some_and(|c| c.is_im || c.is_mpim);
        let from = [inviter.unwrap_or_default(), &room.created_by, room.participants.first().map_or("", |p| p.as_str())]
            .into_iter()
            .find(|x| !x.is_empty())
            .unwrap_or_default()
            .to_string();
        let calls_me = inviter.is_some() || (direct && change == HuddleChange::Started);
        let notice = (calls_me && room.active() && from != me && !room.participants.contains(&me) && ws.first_notice(room))
            .then(|| (from.clone(), ws.user_label(&from), ws.conversation(channel).cloned().map(|c| (ws.display_name(&c), c.is_im))));
        (change, notice)
    };
    if change != HuddleChange::Nothing {
        emit_view(app, channel);
    }
    // Acabou, ou você já entrou (por aqui, pelo celular...): para de tocar.
    if change == HuddleChange::Ended || room.participants.contains(&me) {
        let _ = app.emit("huddle-ring-stop", serde_json::json!({ "channel": channel, "room": room.id }));
    }
    let Some((from, author, conversation)) = notice else { return };
    let settings = st.settings.get();
    let group = conversation.as_ref().filter(|(_, direct)| !direct).map(|(n, _)| n.clone()).unwrap_or_default();
    let _ = app.emit("huddle-ringing", Ring { channel, room: &room.id, from: &from, conversation: group });
    if settings.raise_on_call {
        crate::tray::show_main(app);
    }
    let open = st.ws.lock().unwrap().open.as_deref() == Some(channel);
    let focused = app.get_webview_window("main").and_then(|w| w.is_focused().ok()).unwrap_or(false);
    if (focused && open) || !settings.notifications {
        return;
    }
    let title = match conversation {
        Some((name, false)) => format!("{author} chamou você para uma huddle em {name}"),
        _ => format!("{author} chamou você para uma huddle"),
    };
    let _ = app.notification().builder().title(title).body("Abra a conversa no Prosa e clique em Entrar.").show();
}

/// O título do aviso do sistema, como o Slack escreve.
fn notification_title(kind: InboxKind, author: &str, conversation: &str, group: bool) -> String {
    match kind {
        InboxKind::Direct if group => format!("{author} em {conversation}"),
        InboxKind::Direct => author.to_string(),
        InboxKind::Mention => format!("{author} em #{conversation}"),
        InboxKind::ThreadReply => format!("{author} respondeu sua thread em #{conversation}"),
        InboxKind::Reaction => format!("{author} reagiu à sua mensagem"),
    }
}

/// Avisa a interface que a atividade mudou (item novo, lido, editado ou apagado).
pub fn inbox_changed(app: &AppHandle) {
    let unread = app.state::<AppState>().inbox.lock().unwrap().unread();
    let _ = app.emit("inbox-changed", unread);
}

/// Alguém reagiu (ou tirou a reação) a uma mensagem sua.
fn on_reaction(app: &AppHandle, channel: &str, ts: &str, user: &str, name: &str, added: bool, owner: &str) {
    let st = app.state::<AppState>();
    let me = st.ws.lock().unwrap().me.clone();
    if owner != me || user == me || me.is_empty() {
        return;
    }
    if !added {
        st.inbox.lock().unwrap().unreact(channel, ts, user, name);
        inbox_changed(app);
        return;
    }
    let cached = st.ws.lock().unwrap().history(channel).into_iter().find(|m| m.ts == ts);
    let at = crate::ai::autopilot::now() as f64;
    let (app, channel, ts, user, name) = (app.clone(), channel.to_string(), ts.to_string(), user.to_string(), name.to_string());
    tauri::async_runtime::spawn(async move {
        let st = app.state::<AppState>();
        // Fora do que está na memória (ou numa thread), busca o texto; sem ele, o item sai igual.
        let message = match cached {
            Some(m) => Some(m),
            None => match st.api() {
                Some(api) => api.message(&channel, &ts).await.ok().flatten(),
                None => None,
            },
        };
        let text = message.map(|m| InboxItem::from_message(InboxKind::Reaction, &channel, &m).text).unwrap_or_default();
        let fresh = st.inbox.lock().unwrap().add(vec![InboxItem::reaction(&channel, &ts, &user, &name, &text, at)]);
        if !fresh.is_empty() {
            inbox_changed(&app);
        }
    });
}

/// Conversas com mensagem, da mais recente para a mais antiga (as diretas são filtradas depois).
fn directs_by_latest(counts: &[types::Count]) -> Vec<String> {
    let mut list: Vec<&types::Count> =
        counts.iter().filter(|c| !c.latest.is_empty()).collect();
    list.sort_by(|a, b| b.latest.parse::<f64>().unwrap_or(0.0).total_cmp(&a.latest.parse::<f64>().unwrap_or(0.0)));
    list.into_iter().map(|c| c.id.clone()).collect()
}

/// Quantas diretas recentes trazer ao abrir (uma chamada ao Slack por conversa).
const SEED_DIRECTS: usize = 15;

/// Começa a atividade com o que já aconteceu: as menções recentes (pela busca) e a última
/// mensagem das diretas mais recentes. Sem isso a tela só mostraria o que chegar daqui em diante.
async fn seed_inbox(app: AppHandle, api: SlackApi, directs: Vec<String>) {
    let st = app.state::<AppState>();
    let me = st.ws.lock().unwrap().me.clone();
    let mut items = vec![];
    if let Ok(found) = api.search(&format!("<@{me}>"), 1).await {
        for h in found.hits {
            let direct = st.ws.lock().unwrap().conversation(&h.channel).is_some_and(|c| c.is_im || c.is_mpim);
            let m = Message { ts: h.ts, user: h.user, username: h.username, text: h.text, thread_ts: h.thread_ts, ..Default::default() };
            if let Some(kind) = inbox::classify(&me, direct, &m) {
                items.push(InboxItem::from_message(kind, &h.channel, &m));
            }
        }
    }
    let directs: Vec<String> = {
        let ws = st.ws.lock().unwrap();
        directs.into_iter().filter(|id| ws.conversation(id).is_some_and(|c| c.is_im || c.is_mpim)).take(SEED_DIRECTS).collect()
    };
    let pages = futures_util::future::join_all(directs.iter().map(|id| api.history(id, 5))).await;
    for (id, page) in directs.iter().zip(pages) {
        let Ok(list) = page else { continue };
        if let Some(m) = list.iter().rev().find(|m| inbox::classify(&me, true, m).is_some()) {
            items.push(InboxItem::from_message(InboxKind::Direct, id, m));
        }
    }
    // Trocou de conta enquanto buscava: descarta.
    if st.ws.lock().unwrap().me != me {
        return;
    }
    st.inbox.lock().unwrap().add(items);
    inbox_changed(&app);
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn titulo_do_aviso() {
        assert_eq!(notification_title(InboxKind::Direct, "Ana", "Ana", false), "Ana");
        assert_eq!(notification_title(InboxKind::Direct, "Ana", "ana, bia", true), "Ana em ana, bia");
        assert_eq!(notification_title(InboxKind::Mention, "Ana", "geral", false), "Ana em #geral");
        assert_eq!(notification_title(InboxKind::ThreadReply, "Ana", "geral", false), "Ana respondeu sua thread em #geral");
    }

    #[test]
    fn diretas_mais_recentes_primeiro() {
        let c = |id: &str, latest: &str| types::Count { id: id.into(), latest: latest.into(), ..Default::default() };
        assert_eq!(directs_by_latest(&[c("D1", "1.0"), c("D2", "3.0"), c("D3", ""), c("D4", "2.0")]), vec!["D2", "D4", "D1"]);
    }
}

#[cfg(all(test, feature = "ao-vivo"))]
mod contract;
#[cfg(test)]
mod fake;
