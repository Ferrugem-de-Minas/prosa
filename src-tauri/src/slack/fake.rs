//! Um Slack falso, local, para testar o cliente de ponta a ponta sem conta de verdade:
//! confere que token e cookie vão em toda chamada e que o tempo real entrega os eventos.

use super::api::{ApiError, Credentials, SlackApi, Upload};
use super::rtm::{self, RtmEvent};
use futures_util::{SinkExt, StreamExt};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;
use tokio_tungstenite::tungstenite::Message as Frame;

#[derive(Default)]
struct Seen {
    calls: Vec<(String, String, String)>, // método, corpo, cookie
    ws_cookie: String,
    ws_frames: Vec<String>,
}

async fn serve_http(listener: TcpListener, ws_port: u16, seen: Arc<Mutex<Seen>>) {
    loop {
        let Ok((mut sock, _)) = listener.accept().await else { return };
        let seen = seen.clone();
        tokio::spawn(async move {
            let mut buf = vec![0u8; 16384];
            let mut n = 0;
            // Lê até ter cabeçalho e corpo inteiros.
            loop {
                let r = sock.read(&mut buf[n..]).await.unwrap_or(0);
                if r == 0 {
                    break;
                }
                n += r;
                let text = String::from_utf8_lossy(&buf[..n]).to_string();
                if let Some(h) = text.find("\r\n\r\n") {
                    let len = text
                        .lines()
                        .find_map(|l| l.to_lowercase().strip_prefix("content-length:").map(|v| v.trim().parse::<usize>().unwrap_or(0)))
                        .unwrap_or(0);
                    if n >= h + 4 + len {
                        break;
                    }
                }
            }
            let text = String::from_utf8_lossy(&buf[..n]).to_string();
            let path = text.split_whitespace().nth(1).unwrap_or("").to_string();
            let method = path.trim_start_matches("/api/").to_string();
            let body = text.split("\r\n\r\n").nth(1).unwrap_or("").to_string();
            let host = text.lines().find_map(|l| l.to_lowercase().strip_prefix("host: ").map(str::to_string)).unwrap_or_default();
            let cookie = text.lines().find_map(|l| l.strip_prefix("cookie: ").or(l.strip_prefix("Cookie: "))).unwrap_or("").to_string();
            seen.lock().unwrap().calls.push((method.clone(), body.clone(), cookie.clone()));
            let reply = if method.starts_with("/upload/") {
                "OK".to_string()
            } else if !body.contains("token=xoxc-teste") || cookie != "d=xoxd-teste" {
                r#"{"ok":false,"error":"invalid_auth"}"#.to_string()
            } else {
                match method.as_str() {
                    "auth.test" => r#"{"ok":true,"url":"https://acme.slack.com/","team":"Acme","user":"rafa","team_id":"T1","user_id":"U1"}"#.into(),
                    "conversations.history" => r#"{"ok":true,"messages":[{"ts":"2.0","user":"U2","text":"segunda"},{"ts":"1.0","user":"U1","text":"primeira"}]}"#.into(),
                    "chat.postMessage" => r#"{"ok":true,"channel":"D1","ts":"3.0","message":{"ts":"3.0","user":"U1","text":"enviada"}}"#.into(),
                    "chat.update" if body.contains("ts=9.0") => r#"{"ok":false,"error":"edit_window_closed"}"#.into(),
                    "chat.update" | "chat.delete" => r#"{"ok":true,"channel":"D1","ts":"3.0"}"#.into(),
                    "rtm.connect" => format!(r#"{{"ok":true,"url":"ws://127.0.0.1:{ws_port}/ws"}}"#),
                    "files.getUploadURLExternal" => format!(r#"{{"ok":true,"file_id":"F9","upload_url":"http://{host}/upload/F9"}}"#),
                    "files.completeUploadExternal" => r#"{"ok":true,"files":[{"id":"F9"}]}"#.into(),
                    "usergroups.list" => r#"{"ok":true,"usergroups":[{"id":"S1","name":"Time de Dados","handle":"dados","date_delete":0,"prefs":{"channels":[]}}]}"#.into(),
                    "conversations.mark" => r#"{"ok":true}"#.into(),
                    _ => r#"{"ok":false,"error":"unknown_method"}"#.into(),
                }
            };
            let res = format!("HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{reply}", reply.len());
            let _ = sock.write_all(res.as_bytes()).await;
        });
    }
}

async fn serve_ws(listener: TcpListener, seen: Arc<Mutex<Seen>>) {
    let Ok((sock, _)) = listener.accept().await else { return };
    let seen2 = seen.clone();
    let cb = move |req: &tokio_tungstenite::tungstenite::handshake::server::Request,
                   res: tokio_tungstenite::tungstenite::handshake::server::Response| {
        let c = req.headers().get("cookie").and_then(|v| v.to_str().ok()).unwrap_or("").to_string();
        seen2.lock().unwrap().ws_cookie = c;
        Ok(res)
    };
    let mut ws = tokio_tungstenite::accept_hdr_async(sock, cb).await.unwrap();
    ws.send(Frame::Text(r#"{"type":"hello"}"#.into())).await.unwrap();
    ws.send(Frame::Text(r#"{"type":"message","channel":"D1","user":"U2","text":"oi <@U1>","ts":"4.0"}"#.into())).await.unwrap();
    ws.send(Frame::Text(r#"{"type":"evento_do_futuro","x":1}"#.into())).await.unwrap();
    while let Some(Ok(f)) = ws.next().await {
        match f {
            Frame::Close(_) => break,
            // Responde ao pedido de presença como o Slack: quem está ativo.
            Frame::Text(t) if t.contains(r#""type":"presence_query""#) => {
                seen.lock().unwrap().ws_frames.push(t.to_string());
                ws.send(Frame::Text(r#"{"type":"presence_change","users":["U2"],"presence":"active"}"#.into())).await.unwrap();
            }
            Frame::Text(t) => seen.lock().unwrap().ws_frames.push(t.to_string()),
            _ => {}
        }
    }
}

async fn start() -> (String, Arc<Mutex<Seen>>) {
    let seen = Arc::new(Mutex::new(Seen::default()));
    let http = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let ws = TcpListener::bind("127.0.0.1:0").await.unwrap();
    let base = format!("http://{}/", http.local_addr().unwrap());
    let ws_port = ws.local_addr().unwrap().port();
    tokio::spawn(serve_http(http, ws_port, seen.clone()));
    tokio::spawn(serve_ws(ws, seen.clone()));
    (base, seen)
}

fn creds() -> Credentials {
    Credentials { token: "xoxc-teste".into(), cookie: "xoxd-teste".into() }
}

#[tokio::test]
async fn cliente_de_ponta_a_ponta() {
    let (base, seen) = start().await;
    let api = SlackApi::new(&base, creds());

    let me = api.auth_test().await.unwrap();
    assert_eq!((me.team_id.as_str(), me.user_id.as_str(), me.team_name.as_str()), ("T1", "U1", "Acme"));

    let h = api.history("D1", 10).await.unwrap();
    assert_eq!(h.iter().map(|m| m.text.as_str()).collect::<Vec<_>>(), ["primeira", "segunda"], "da mais antiga para a mais nova");

    let g = api.groups().await.unwrap();
    assert_eq!((g.len(), g[0].id.as_str(), g[0].handle.as_str()), (1, "S1", "dados"));

    let sent = api.post("D1", "enviada & com acento ção", Some("1.0")).await.unwrap();
    assert_eq!(sent.ts, "3.0");
    {
        let s = seen.lock().unwrap();
        let (_, body, cookie) = s.calls.iter().find(|c| c.0 == "chat.postMessage").unwrap();
        assert_eq!(cookie, "d=xoxd-teste");
        assert!(body.contains("thread_ts=1.0") && body.contains("channel=D1") && body.contains("%C3%A7"), "{body}");
    }

    api.update("D1", "3.0", "corrigida & pronta").await.unwrap();
    api.delete("D1", "3.0").await.unwrap();
    {
        let s = seen.lock().unwrap();
        let body = |method: &str| s.calls.iter().find(|c| c.0 == method).unwrap().1.clone();
        let edited = body("chat.update");
        assert!(edited.contains("ts=3.0") && edited.contains("channel=D1") && edited.contains("text=corrigida") && !edited.contains("blocks"), "{edited}");
        assert!(body("chat.delete").contains("ts=3.0"));
    }
    let late = api.update("D1", "9.0", "tarde demais").await.unwrap_err().to_string();
    assert!(late.contains("não deixa mais editar"), "{late}");

    api.upload("D1", Some("1.0"), "voz.wav", "Mensagem de voz", b"RIFFsom".to_vec()).await.unwrap();
    {
        let s = seen.lock().unwrap();
        let (_, body, cookie) = s.calls.iter().find(|c| c.0 == "/upload/F9").unwrap();
        assert_eq!((body.as_str(), cookie.as_str()), ("RIFFsom", ""), "os bytes vão sem a sessão");
        let (_, body, _) = s.calls.iter().find(|c| c.0 == "files.completeUploadExternal").unwrap();
        assert!(body.contains("F9") && body.contains("channel_id=D1") && body.contains("thread_ts=1.0"), "{body}");
    }

    let two = vec![
        Upload { name: "foto.png".into(), title: "foto.png".into(), bytes: b"PNG1".to_vec() },
        Upload { name: "nota.pdf".into(), title: "nota.pdf".into(), bytes: b"PDF2".to_vec() },
    ];
    seen.lock().unwrap().calls.clear();
    api.upload_files("C1", None, "olha só <@U2>", two).await.unwrap();
    {
        let s = seen.lock().unwrap();
        assert_eq!(s.calls.iter().filter(|c| c.0 == "files.getUploadURLExternal").count(), 2, "um endereço por arquivo");
        let (_, body, _) = s.calls.iter().find(|c| c.0 == "files.completeUploadExternal").unwrap();
        assert!(body.contains("channel_id=C1") && body.contains("initial_comment=olha") && !body.contains("thread_ts"), "{body}");
        assert_eq!(s.calls.iter().filter(|c| c.0 == "files.completeUploadExternal").count(), 1, "uma mensagem só");
    }

    let bad = SlackApi::new(&base, Credentials { token: "xoxc-outro".into(), cookie: "xoxd-teste".into() });
    assert!(matches!(bad.auth_test().await, Err(ApiError::SignedOut(_))));

    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
    let (stop_tx, stop_rx) = tokio::sync::watch::channel(false);
    let (_people_tx, people_rx) = tokio::sync::watch::channel(vec!["U2".to_string()]);
    tokio::spawn(rtm::run(api, tx, stop_rx, people_rx));
    assert_eq!(next(&mut rx).await, RtmEvent::Connected);
    match next(&mut rx).await {
        RtmEvent::Message { channel, message } => assert_eq!((channel.as_str(), message.text.as_str()), ("D1", "oi <@U1>")),
        other => panic!("{other:?}"),
    }
    assert_eq!(next(&mut rx).await, RtmEvent::Unknown("evento_do_futuro".into()));
    assert_eq!(next(&mut rx).await, RtmEvent::Presence { users: vec!["U2".into()], active: true }, "pede a presença ao conectar");
    assert!(seen.lock().unwrap().ws_frames.iter().any(|f| f.contains("presence_sub") && f.contains("U2")));
    let _ = stop_tx.send(true);
    assert_eq!(seen.lock().unwrap().ws_cookie, "d=xoxd-teste", "o WebSocket também leva o cookie");
}

async fn next(rx: &mut tokio::sync::mpsc::UnboundedReceiver<RtmEvent>) -> RtmEvent {
    tokio::time::timeout(Duration::from_secs(5), rx.recv()).await.unwrap().unwrap()
}
