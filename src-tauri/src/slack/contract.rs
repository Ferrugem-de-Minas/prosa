//! Teste de contrato contra o Slack de verdade. Roda todo dia no CI (workflow
//! `contrato.yml`) com uma conta de teste; se falhar, a automanutenção entra em ação.
//!
//!   PROSA_URL=https://seu-workspace.slack.com/ PROSA_TOKEN=xoxc-... PROSA_COOKIE=xoxd-... \
//!     cargo test --features ao-vivo contrato -- --nocapture

use super::api::{Credentials, SlackApi};
use super::rtm::{self, RtmEvent};
use std::time::Duration;

fn api() -> SlackApi {
    let var = |k: &str| std::env::var(k).unwrap_or_else(|_| panic!("defina {k}"));
    SlackApi::new(&std::env::var("PROSA_URL").unwrap_or_default(), Credentials { token: var("PROSA_TOKEN"), cookie: var("PROSA_COOKIE") })
}

#[tokio::test]
async fn contrato_web_api() {
    let api = api();
    let me = api.auth_test().await.expect("auth.test");
    assert!(me.user_id.starts_with('U') || me.user_id.starts_with('W'), "user_id estranho: {}", me.user_id);

    let users = api.users().await.expect("users.list");
    assert!(users.iter().any(|u| u.id == me.user_id), "users.list sem o próprio usuário");
    assert!(users.iter().all(|u| !u.id.is_empty()), "usuário sem id");

    let convs = api.conversations().await.expect("users.conversations");
    assert!(!convs.is_empty(), "nenhuma conversa: a conta de teste precisa estar em pelo menos um canal");
    assert!(convs.iter().all(|c| !c.id.is_empty()), "conversa sem id");

    let c = &convs[0];
    let history = api.history(&c.id, 10).await.expect("conversations.history");
    for m in &history {
        assert!(!m.ts.is_empty() && m.seconds() > 0.0, "mensagem sem ts válido: {m:?}");
    }
    println!("ok: {} pessoas, {} conversas, {} mensagens em {}", users.len(), convs.len(), history.len(), c.id);
}

#[tokio::test]
async fn contrato_tempo_real() {
    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel();
    let (stop_tx, stop_rx) = tokio::sync::watch::channel(false);
    tokio::spawn(rtm::run(api(), tx, stop_rx));
    let first = tokio::time::timeout(Duration::from_secs(20), rx.recv()).await.expect("sem resposta do WebSocket em 20s");
    let _ = stop_tx.send(true);
    assert_eq!(first, Some(RtmEvent::Connected), "o primeiro evento devia ser hello");
}
