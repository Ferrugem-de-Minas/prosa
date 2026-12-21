//! Tempo real: o WebSocket do Slack, com ping, reconexão e tradução dos eventos.

use super::api::{ApiError, SlackApi, USER_AGENT};
use super::types::{Message, Room};
use futures_util::{SinkExt, StreamExt};
use serde_json::Value;
use std::time::Duration;
use tokio::sync::{mpsc, watch};
use tokio_tungstenite::tungstenite::{client::IntoClientRequest, Message as Frame};

#[derive(Debug, Clone, PartialEq)]
pub enum RtmEvent {
    Connected,
    Disconnected(String),
    SignedOut(String),
    Message { channel: String, message: Message },
    Changed { channel: String, message: Message },
    Deleted { channel: String, ts: String },
    /// O usuário leu a conversa em outro lugar (celular, web).
    Marked { channel: String, ts: String },
    Typing { channel: String, user: String },
    /// Essas pessoas ficaram ativas (online) ou ausentes.
    Presence { users: Vec<String>, active: bool },
    /// `owner` é o autor da mensagem que recebeu a reação.
    Reaction { channel: String, ts: String, user: String, name: String, added: bool, owner: String },
    /// Entrou ou saiu de conversas: recarregar a lista.
    ConversationsChanged,
    /// Favoritos ou seções da barra lateral mudaram em outro lugar.
    SectionsChanged,
    /// Uma huddle começou, mudou de gente ou acabou.
    Huddle(Room),
    /// Alguém chamou você para uma huddle.
    HuddleInvite { room: Room, from: String },
    /// Quem chamou desistiu. Os dois podem vir vazios: o formato não é documentado.
    HuddleCancel { channel: String, room: String },
    /// Tipo que não tratamos; útil para o diagnóstico da automanutenção.
    Unknown(String),
}

/// Traduz uma mensagem do WebSocket. `None` para o que não interessa (pong, ack...).
pub fn parse(text: &str) -> Option<RtmEvent> {
    let v: Value = serde_json::from_str(text).ok()?;
    let kind = v.get("type")?.as_str()?.to_string();
    let s = |k: &str| v.get(k).and_then(Value::as_str).unwrap_or_default().to_string();
    let item = |k: &str| v.get("item").and_then(|i| i.get(k)).and_then(Value::as_str).unwrap_or_default().to_string();
    Some(match kind.as_str() {
        "hello" => RtmEvent::Connected,
        "goodbye" => RtmEvent::Disconnected("o Slack pediu para reconectar".into()),
        "message" => match s("subtype").as_str() {
            "message_changed" => RtmEvent::Changed {
                channel: s("channel"),
                message: serde_json::from_value::<Message>(v.get("message")?.clone()).ok()?.prepared(),
            },
            "message_deleted" => RtmEvent::Deleted { channel: s("channel"), ts: s("deleted_ts") },
            "message_replied" => return None,
            _ => RtmEvent::Message { channel: s("channel"), message: serde_json::from_value::<Message>(v.clone()).ok()?.prepared() },
        },
        "channel_marked" | "im_marked" | "group_marked" | "mpim_marked" => {
            RtmEvent::Marked { channel: s("channel"), ts: s("ts") }
        }
        "user_typing" => RtmEvent::Typing { channel: s("channel"), user: s("user") },
        "reaction_added" | "reaction_removed" => RtmEvent::Reaction {
            channel: item("channel"),
            ts: item("ts"),
            user: s("user"),
            name: s("reaction"),
            added: kind == "reaction_added",
            owner: s("item_user"),
        },
        "channel_joined" | "channel_left" | "group_joined" | "group_left" | "im_created" | "im_open" | "mpim_open"
        | "mpim_joined" | "channel_archive" | "channel_rename" | "group_rename" => RtmEvent::ConversationsChanged,
        "sh_room_join" | "sh_room_leave" | "sh_room_update" | "sh_room_created" | "ended_huddle_update" => {
            RtmEvent::Huddle(room_of(&v)?)
        }
        "huddle_invite" => {
            let room = room_of(&v)?;
            let from = ["inviter", "inviter_id", "user", "from"]
                .iter()
                .find_map(|k| v.get(*k).and_then(Value::as_str).filter(|x| !x.is_empty()))
                .map(String::from)
                .unwrap_or_else(|| room.created_by.clone());
            RtmEvent::HuddleInvite { room, from }
        }
        "huddle_invite_cancel" => {
            let room = v.get("room").or_else(|| v.get("huddle"));
            let field = |keys: &[&str]| {
                keys.iter()
                    .find_map(|k| v.get(*k).or_else(|| room.and_then(|r| r.get(*k))).and_then(Value::as_str))
                    .unwrap_or_default()
                    .to_string()
            };
            let channel = match field(&["channel", "channel_id"]) {
                c if c.is_empty() => room
                    .and_then(|r| r.get("channels")?.as_array()?.first()?.as_str().map(String::from))
                    .unwrap_or_default(),
                c => c,
            };
            let id = match field(&["room_id", "huddle_id"]) {
                r if r.is_empty() => room.and_then(|r| r.get("id")?.as_str().map(String::from)).unwrap_or_default(),
                r => r,
            };
            RtmEvent::HuddleCancel { channel, room: id }
        }
        "huddle_invite_declined" | "huddle_invite_accepted" => return None,
        "star_added" | "star_removed" => RtmEvent::SectionsChanged,
        k if k.starts_with("channel_section") => RtmEvent::SectionsChanged,
        "presence_change" => {
            let mut users: Vec<String> = v
                .get("users")
                .and_then(Value::as_array)
                .map(|a| a.iter().filter_map(Value::as_str).map(str::to_string).collect())
                .unwrap_or_default();
            if users.is_empty() && !s("user").is_empty() {
                users.push(s("user"));
            }
            if users.is_empty() {
                return None;
            }
            RtmEvent::Presence { users, active: s("presence") == "active" }
        }
        "pong" | "reconnect_url" | "desktop_notification" | "dnd_updated_user" | "user_change"
        | "pref_change" | "emoji_changed" | "thread_marked" | "update_thread_state" | "badge_counts_updated"
        | "hidden_channels_changed" | "member_joined_channel" | "member_left_channel" | "user_huddle_changed"
        | "user_status_changed" | "file_shared" | "file_public" | "file_created" | "file_change" => return None,
        _ if v.get("reply_to").is_some() => return None,
        other => RtmEvent::Unknown(other.to_string()),
    })
}

/// Pede ao Slack a presença dessas pessoas agora e avisos quando ela mudar.
fn presence_frames(id: &mut u64, ids: &[String]) -> Vec<String> {
    if ids.is_empty() {
        return vec![];
    }
    let mut out = vec![];
    *id += 1;
    out.push(serde_json::json!({ "id": *id, "type": "presence_sub", "ids": ids }).to_string());
    *id += 1;
    out.push(serde_json::json!({ "id": *id, "type": "presence_query", "ids": ids }).to_string());
    out
}

/// A huddle de um evento. O formato não é documentado: procura em `room` ou `huddle`, e a
/// conversa também no próprio evento. `None` se não der para saber de qual conversa é.
fn room_of(v: &Value) -> Option<Room> {
    let raw = v.get("room").or_else(|| v.get("huddle")).filter(|r| r.is_object())?;
    let mut room: Room = serde_json::from_value(raw.clone()).ok()?;
    if room.channels.is_empty() {
        let own = ["channel", "channel_id"].iter().find_map(|k| v.get(*k).and_then(Value::as_str));
        room.channels.extend(own.filter(|c| !c.is_empty()).map(String::from));
    }
    (!room.channels.is_empty()).then_some(room)
}

/// Mantém a conexão de pé até `stop` virar true. Reconecta sozinho com espera crescente.
/// `people` diz de quem acompanhar a presença; muda quando a lista de conversas muda.
pub async fn run(
    api: SlackApi,
    tx: mpsc::UnboundedSender<RtmEvent>,
    mut stop: watch::Receiver<bool>,
    mut people: watch::Receiver<Vec<String>>,
) {
    let mut wait = 2u64;
    loop {
        if *stop.borrow() {
            return;
        }
        match session(&api, &tx, &mut stop, &mut people).await {
            Ok(()) => return,
            Err(Fatal::SignedOut(c)) => {
                let _ = tx.send(RtmEvent::SignedOut(c));
                return;
            }
            Err(Fatal::Retry(reason, connected)) => {
                let _ = tx.send(RtmEvent::Disconnected(reason));
                if connected {
                    wait = 2;
                }
            }
        }
        tokio::select! {
            _ = tokio::time::sleep(Duration::from_secs(wait)) => {}
            _ = stop.changed() => {}
        }
        wait = (wait * 2).min(60);
    }
}

enum Fatal {
    SignedOut(String),
    /// Motivo, e se chegou a conectar (para zerar a espera).
    Retry(String, bool),
}

async fn session(
    api: &SlackApi,
    tx: &mpsc::UnboundedSender<RtmEvent>,
    stop: &mut watch::Receiver<bool>,
    people: &mut watch::Receiver<Vec<String>>,
) -> Result<(), Fatal> {
    let url = match api.rtm_url().await {
        Ok(u) => u,
        Err(ApiError::SignedOut(c)) => return Err(Fatal::SignedOut(c)),
        Err(e) => return Err(Fatal::Retry(e.to_string(), false)),
    };
    let mut req = url.into_client_request().map_err(|e| Fatal::Retry(e.to_string(), false))?;
    let h = req.headers_mut();
    h.insert("Cookie", format!("d={}", api.credentials().cookie).parse().map_err(|_| Fatal::Retry("cookie".into(), false))?);
    h.insert("User-Agent", USER_AGENT.parse().unwrap());
    h.insert("Origin", "https://app.slack.com".parse().unwrap());
    let (ws, _) = tokio_tungstenite::connect_async(req).await.map_err(|e| Fatal::Retry(e.to_string(), false))?;
    let (mut sink, mut stream) = ws.split();
    let mut ping = tokio::time::interval(Duration::from_secs(20));
    let mut id = 0u64;
    let mut last_seen = tokio::time::Instant::now();
    loop {
        tokio::select! {
            _ = stop.changed() => {
                let _ = sink.close().await;
                return Ok(());
            }
            Ok(()) = people.changed() => {
                let ids = people.borrow_and_update().clone();
                for f in presence_frames(&mut id, &ids) {
                    if sink.send(Frame::Text(f)).await.is_err() {
                        return Err(Fatal::Retry("conexão caiu".into(), true));
                    }
                }
            }
            _ = ping.tick() => {
                if last_seen.elapsed() > Duration::from_secs(70) {
                    return Err(Fatal::Retry("o Slack parou de responder".into(), true));
                }
                id += 1;
                let frame = format!(r#"{{"id":{id},"type":"ping"}}"#);
                if sink.send(Frame::Text(frame)).await.is_err() {
                    return Err(Fatal::Retry("conexão caiu".into(), true));
                }
            }
            frame = stream.next() => {
                last_seen = tokio::time::Instant::now();
                match frame {
                    Some(Ok(Frame::Text(t))) => {
                        if let Some(ev) = parse(&t) {
                            let reconnect = matches!(ev, RtmEvent::Disconnected(_));
                            // Cada conexão nova precisa pedir a presença de novo.
                            if ev == RtmEvent::Connected {
                                let ids = people.borrow_and_update().clone();
                                for f in presence_frames(&mut id, &ids) {
                                    if sink.send(Frame::Text(f)).await.is_err() {
                                        return Err(Fatal::Retry("conexão caiu".into(), true));
                                    }
                                }
                            }
                            let _ = tx.send(ev);
                            if reconnect {
                                return Err(Fatal::Retry("o Slack pediu para reconectar".into(), true));
                            }
                        }
                    }
                    Some(Ok(Frame::Ping(p))) => { let _ = sink.send(Frame::Pong(p)).await; }
                    Some(Ok(Frame::Close(_))) | None => return Err(Fatal::Retry("conexão fechada".into(), true)),
                    Some(Ok(_)) => {}
                    Some(Err(e)) => return Err(Fatal::Retry(e.to_string(), true)),
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn traduz_eventos() {
        let m = parse(r#"{"type":"message","channel":"D1","user":"U2","text":"oi","ts":"1.2","client_msg_id":"x"}"#);
        match m {
            Some(RtmEvent::Message { channel, message }) => {
                assert_eq!(channel, "D1");
                assert_eq!(message.text, "oi");
                assert!(message.is_plain());
            }
            other => panic!("{other:?}"),
        }
        let c = parse(r#"{"type":"message","subtype":"message_changed","channel":"C1","message":{"ts":"1.2","text":"novo"}}"#);
        assert!(matches!(c, Some(RtmEvent::Changed { .. })));
        let d = parse(r#"{"type":"message","subtype":"message_deleted","channel":"C1","deleted_ts":"1.2"}"#);
        assert_eq!(d, Some(RtmEvent::Deleted { channel: "C1".into(), ts: "1.2".into() }));
        assert_eq!(parse(r#"{"type":"hello"}"#), Some(RtmEvent::Connected));
        assert_eq!(parse(r#"{"type":"pong","reply_to":3}"#), None);
        assert_eq!(parse(r#"{"ok":true,"reply_to":3,"ts":"1"}"#), None);
        assert_eq!(parse(r#"{"type":"coisa_nova"}"#), Some(RtmEvent::Unknown("coisa_nova".into())));
        let r = parse(r#"{"type":"reaction_added","user":"U1","reaction":"tada","item_user":"U2","item":{"channel":"C1","ts":"9.9"}}"#);
        assert!(matches!(r, Some(RtmEvent::Reaction { added: true, ref owner, .. }) if owner == "U2"));
        assert_eq!(
            parse(r#"{"type":"presence_change","users":["U2","U3"],"presence":"active"}"#),
            Some(RtmEvent::Presence { users: vec!["U2".into(), "U3".into()], active: true })
        );
        assert_eq!(
            parse(r#"{"type":"presence_change","user":"U2","presence":"away"}"#),
            Some(RtmEvent::Presence { users: vec!["U2".into()], active: false })
        );
        assert_eq!(parse(r#"{"type":"presence_change","presence":"away"}"#), None);
        assert!(presence_frames(&mut 0, &[]).is_empty());
        let f = presence_frames(&mut 0, &["U2".into()]);
        assert!(f[0].contains(r#""type":"presence_sub""#) && f[0].contains(r#""ids":["U2"]"#), "{f:?}");
        assert!(f[1].contains(r#""type":"presence_query""#), "{f:?}");
    }

    #[test]
    fn traduz_huddles() {
        let j = parse(r#"{"type":"sh_room_join","user":"U2","room":{"id":"R1","participants":["U2"],"channels":["D1"]}}"#);
        match j {
            Some(RtmEvent::Huddle(r)) => assert_eq!((r.id.as_str(), r.channels[0].as_str(), r.active()), ("R1", "D1", true)),
            other => panic!("{other:?}"),
        }
        let l = parse(r#"{"type":"sh_room_leave","channel_id":"C1","huddle":{"id":"R2","participants":[]}}"#);
        assert!(matches!(l, Some(RtmEvent::Huddle(r)) if r.channels == ["C1"] && !r.active()));
        // Sem saber a conversa, não tem o que mostrar.
        assert_eq!(parse(r#"{"type":"sh_room_update","room":{"id":"R3"}}"#), None);
        let i = parse(r#"{"type":"huddle_invite","inviter":"U9","room":{"id":"R4","participants":["U9"],"channels":["D2"]}}"#);
        assert!(matches!(i, Some(RtmEvent::HuddleInvite { from, .. }) if from == "U9"));
        assert_eq!(parse(r#"{"type":"huddle_invite_cancel"}"#), Some(RtmEvent::HuddleCancel { channel: "".into(), room: "".into() }));
        let c = parse(r#"{"type":"huddle_invite_cancel","room":{"id":"R4","channels":["D2"]}}"#);
        assert_eq!(c, Some(RtmEvent::HuddleCancel { channel: "D2".into(), room: "R4".into() }));
    }
}
