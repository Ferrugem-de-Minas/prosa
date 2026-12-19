//! Chamadas à Web API do Slack com a sessão do usuário (token xoxc + cookie d),
//! do mesmo jeito que o cliente web faz.

use super::types::*;
use serde::de::DeserializeOwned;
use serde_json::Value;
use std::collections::HashMap;
use std::time::Duration;

#[derive(Clone)]
pub struct Credentials {
    pub token: String,
    pub cookie: String,
}

#[derive(Debug, Clone, PartialEq)]
pub enum ApiError {
    /// A sessão expirou ou foi encerrada: é preciso entrar de novo.
    SignedOut(String),
    /// Limite de requisições: tentar de novo depois de N segundos.
    RateLimited(u64),
    /// O Slack respondeu ok=false com este código.
    Slack(String),
    /// Rede, TLS ou resposta que não é JSON.
    Transport(String),
    /// A resposta veio num formato que não conhecemos (sinal de mudança na API).
    Shape(String),
}

impl std::fmt::Display for ApiError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            ApiError::SignedOut(c) => write!(f, "A sessão do Slack terminou ({c}). Entre de novo."),
            ApiError::RateLimited(s) => write!(f, "O Slack pediu para esperar {s}s."),
            ApiError::Slack(c) => write!(f, "O Slack recusou: {c}"),
            ApiError::Transport(e) => write!(f, "Sem conexão com o Slack: {e}"),
            ApiError::Shape(e) => write!(f, "Resposta inesperada do Slack: {e}"),
        }
    }
}

impl From<ApiError> for String {
    fn from(e: ApiError) -> String {
        e.to_string()
    }
}

const SIGNED_OUT: &[&str] = &["invalid_auth", "not_authed", "account_inactive", "token_revoked", "token_expired"];

#[derive(Clone)]
pub struct SlackApi {
    http: reqwest::Client,
    base: String,
    creds: Credentials,
}

impl SlackApi {
    /// `base` é o endereço do workspace (https://empresa.slack.com/) ou o de testes.
    pub fn new(base: &str, creds: Credentials) -> Self {
        let http = reqwest::Client::builder()
            .user_agent(USER_AGENT)
            .timeout(Duration::from_secs(30))
            .build()
            .expect("cliente http");
        let base = if base.is_empty() { "https://slack.com/".to_string() } else { base.to_string() };
        let base = if base.ends_with('/') { base } else { format!("{base}/") };
        SlackApi { http, base, creds }
    }

    pub fn credentials(&self) -> &Credentials {
        &self.creds
    }

    /// Chama um método e devolve o JSON inteiro (já conferido ok=true).
    pub async fn call(&self, method: &str, params: &[(&str, String)]) -> Result<Value, ApiError> {
        let mut form: Vec<(&str, String)> = vec![("token", self.creds.token.clone())];
        form.extend(params.iter().cloned());
        let res = self
            .http
            .post(format!("{}api/{method}", self.base))
            .header("Cookie", format!("d={}", self.creds.cookie))
            .form(&form)
            .send()
            .await
            .map_err(|e| ApiError::Transport(e.to_string()))?;
        if res.status().as_u16() == 429 {
            let wait = res
                .headers()
                .get("retry-after")
                .and_then(|v| v.to_str().ok())
                .and_then(|v| v.parse().ok())
                .unwrap_or(5);
            return Err(ApiError::RateLimited(wait));
        }
        let body: Value = res.json().await.map_err(|e| ApiError::Transport(e.to_string()))?;
        check(body)
    }

    /// Chama e converte a resposta, esperando no limite de requisições (até 3 vezes).
    pub async fn get<T: DeserializeOwned>(&self, method: &str, params: &[(&str, String)]) -> Result<T, ApiError> {
        let mut tries = 0;
        loop {
            match self.call(method, params).await {
                Err(ApiError::RateLimited(s)) if tries < 3 => {
                    tries += 1;
                    tokio::time::sleep(Duration::from_secs(s.min(30))).await;
                }
                Err(e) => return Err(e),
                Ok(v) => return serde_json::from_value(v).map_err(|e| ApiError::Shape(format!("{method}: {e}"))),
            }
        }
    }

    pub async fn auth_test(&self) -> Result<Session, ApiError> {
        #[derive(serde::Deserialize, Default)]
        #[serde(default)]
        struct R {
            url: String,
            team: String,
            user: String,
            team_id: String,
            user_id: String,
        }
        let r: R = self.get("auth.test", &[]).await?;
        if r.user_id.is_empty() || r.team_id.is_empty() {
            return Err(ApiError::Shape("auth.test sem user_id/team_id".into()));
        }
        Ok(Session { team_id: r.team_id, team_name: r.team, team_url: r.url, user_id: r.user_id, user_name: r.user })
    }

    /// Todas as conversas de que o usuário participa (canais, privados, diretas e grupos).
    pub async fn conversations(&self) -> Result<Vec<Conversation>, ApiError> {
        #[derive(serde::Deserialize, Default)]
        #[serde(default)]
        struct R {
            channels: Vec<Conversation>,
            response_metadata: Meta,
        }
        let mut out = Vec::new();
        let mut cursor = String::new();
        for _ in 0..50 {
            let r: R = self
                .get(
                    "users.conversations",
                    &[
                        ("types", "public_channel,private_channel,mpim,im".into()),
                        ("exclude_archived", "true".into()),
                        ("limit", "200".into()),
                        ("cursor", cursor.clone()),
                    ],
                )
                .await?;
            out.extend(r.channels);
            cursor = r.response_metadata.next_cursor;
            if cursor.is_empty() {
                break;
            }
        }
        Ok(out)
    }

    pub async fn users(&self) -> Result<Vec<User>, ApiError> {
        #[derive(serde::Deserialize, Default)]
        #[serde(default)]
        struct R {
            members: Vec<User>,
            response_metadata: Meta,
        }
        let mut out = Vec::new();
        let mut cursor = String::new();
        for _ in 0..100 {
            let r: R = self.get("users.list", &[("limit", "500".into()), ("cursor", cursor.clone())]).await?;
            out.extend(r.members);
            cursor = r.response_metadata.next_cursor;
            if cursor.is_empty() {
                break;
            }
        }
        Ok(out)
    }

    /// As últimas mensagens da conversa, da mais antiga para a mais nova.
    pub async fn history(&self, channel: &str, limit: u32) -> Result<Vec<Message>, ApiError> {
        Ok(self.history_page(channel, limit, None).await?.messages)
    }

    /// Um pedaço do histórico; com `before`, o que veio antes dessa mensagem.
    pub async fn history_page(&self, channel: &str, limit: u32, before: Option<&str>) -> Result<HistoryPage, ApiError> {
        let mut p = vec![("channel", channel.to_string()), ("limit", limit.to_string())];
        if let Some(ts) = before {
            p.push(("latest", ts.to_string()));
            p.push(("inclusive", "false".into()));
        }
        let page: HistoryPage = self.get("conversations.history", &p).await?;
        let messages = page.messages.into_iter().rev().map(Message::prepared).collect();
        Ok(HistoryPage { messages, has_more: page.has_more })
    }

    /// Não lidas e última mensagem de cada conversa, como o cliente web busca ao abrir.
    pub async fn counts(&self) -> Result<Vec<Count>, ApiError> {
        #[derive(serde::Deserialize, Default)]
        #[serde(default)]
        struct R {
            channels: Vec<Count>,
            mpims: Vec<Count>,
            ims: Vec<Count>,
        }
        let r: R = self.get("client.counts", &[]).await?;
        Ok([r.channels, r.mpims, r.ims].concat())
    }

    /// Uma pessoa que não veio em users.list (ex.: de outra empresa, num canal compartilhado).
    pub async fn user(&self, id: &str) -> Result<User, ApiError> {
        #[derive(serde::Deserialize, Default)]
        #[serde(default)]
        struct R {
            user: User,
        }
        let r: R = self.get("users.info", &[("user", id.into())]).await?;
        Ok(r.user)
    }

    /// Emojis próprios do workspace: nome -> endereço da imagem, ou "alias:outro".
    pub async fn emoji(&self) -> Result<HashMap<String, String>, ApiError> {
        #[derive(serde::Deserialize, Default)]
        #[serde(default)]
        struct R {
            emoji: HashMap<String, String>,
        }
        let r: R = self.get("emoji.list", &[]).await?;
        Ok(r.emoji)
    }

    /// Baixa uma imagem do Slack e devolve como data URL. Só aceita o servidor de arquivos
    /// do Slack, porque a sessão vai junto no pedido.
    pub async fn image(&self, url: &str) -> Result<String, ApiError> {
        use base64::Engine;
        const MAX: usize = 10 * 1024 * 1024;
        if !is_slack_file(url) {
            return Err(ApiError::Shape("endereço de imagem fora do Slack".into()));
        }
        let net = |e: reqwest::Error| ApiError::Transport(e.to_string());
        let res = self
            .http
            .get(url)
            .bearer_auth(&self.creds.token)
            .header("Cookie", format!("d={}", self.creds.cookie))
            .send()
            .await
            .and_then(|r| r.error_for_status())
            .map_err(net)?;
        let kind = res.headers().get("content-type").and_then(|v| v.to_str().ok()).unwrap_or("").to_string();
        if !kind.starts_with("image/") || res.content_length().is_some_and(|n| n as usize > MAX) {
            return Err(ApiError::Shape("não é uma imagem que dê para mostrar".into()));
        }
        let bytes = res.bytes().await.map_err(net)?;
        Ok(format!("data:{kind};base64,{}", base64::engine::general_purpose::STANDARD.encode(&bytes)))
    }

    pub async fn replies(&self, channel: &str, thread_ts: &str) -> Result<Vec<Message>, ApiError> {
        #[derive(serde::Deserialize, Default)]
        #[serde(default)]
        struct R {
            messages: Vec<Message>,
            response_metadata: Meta,
        }
        let mut out: Vec<Message> = Vec::new();
        let mut cursor = String::new();
        for _ in 0..10 {
            let r: R = self
                .get(
                    "conversations.replies",
                    &[
                        ("channel", channel.into()),
                        ("ts", thread_ts.into()),
                        ("limit", "200".into()),
                        ("cursor", cursor.clone()),
                    ],
                )
                .await?;
            for m in r.messages {
                // A mensagem que abriu a thread pode vir repetida em cada página.
                if !out.iter().any(|x| x.ts == m.ts) {
                    out.push(m.prepared());
                }
            }
            cursor = r.response_metadata.next_cursor;
            if cursor.is_empty() {
                break;
            }
        }
        Ok(out)
    }

    /// Envia uma mensagem como o usuário. Devolve a mensagem criada.
    pub async fn post(&self, channel: &str, text: &str, thread_ts: Option<&str>) -> Result<Message, ApiError> {
        #[derive(serde::Deserialize, Default)]
        #[serde(default)]
        struct R {
            message: Message,
        }
        let mut p = vec![("channel", channel.to_string()), ("text", text.to_string()), ("link_names", "true".into())];
        if let Some(t) = thread_ts.filter(|t| !t.is_empty()) {
            p.push(("thread_ts", t.to_string()));
        }
        let r: R = self.get("chat.postMessage", &p).await?;
        Ok(r.message)
    }

    pub async fn mark(&self, channel: &str, ts: &str) -> Result<(), ApiError> {
        self.call("conversations.mark", &[("channel", channel.into()), ("ts", ts.into())]).await.map(|_| ())
    }

    pub async fn react(&self, channel: &str, ts: &str, emoji: &str, add: bool) -> Result<(), ApiError> {
        let method = if add { "reactions.add" } else { "reactions.remove" };
        self.call(method, &[("channel", channel.into()), ("timestamp", ts.into()), ("name", emoji.into())])
            .await
            .map(|_| ())
    }

    /// Endereço do WebSocket de tempo real.
    pub async fn rtm_url(&self) -> Result<String, ApiError> {
        #[derive(serde::Deserialize, Default)]
        #[serde(default)]
        struct R {
            url: String,
        }
        let r: R = self.get("rtm.connect", &[("batch_presence_aware", "1".into())]).await?;
        if r.url.is_empty() {
            return Err(ApiError::Shape("rtm.connect sem url".into()));
        }
        Ok(r.url)
    }
}

/// Navegador comum: o Slack trata clientes desconhecidos de forma diferente.
pub const USER_AGENT: &str =
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/144.0.0.0 Safari/537.36";

fn is_slack_file(url: &str) -> bool {
    url::Url::parse(url).is_ok_and(|u| u.scheme() == "https" && u.host_str() == Some("files.slack.com") && u.port().is_none())
}

fn check(body: Value) -> Result<Value, ApiError> {
    if body.get("ok").and_then(Value::as_bool) == Some(true) {
        return Ok(body);
    }
    let code = body.get("error").and_then(Value::as_str).unwrap_or("resposta sem 'ok'").to_string();
    if SIGNED_OUT.contains(&code.as_str()) {
        Err(ApiError::SignedOut(code))
    } else if code == "ratelimited" {
        Err(ApiError::RateLimited(5))
    } else {
        Err(ApiError::Slack(code))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn a_sessao_so_vai_para_o_slack() {
        assert!(is_slack_file("https://files.slack.com/files-tmb/T1-F1/a_360.png"));
        for bad in [
            "http://files.slack.com/a.png",
            "https://files.slack.com.evil.com/a.png",
            "https://files.slack.com@evil.com/a.png",
            "https://evil.com/files.slack.com",
            "file:///etc/passwd",
        ] {
            assert!(!is_slack_file(bad), "{bad}");
        }
    }

    #[test]
    fn classifica_erros() {
        assert!(check(json!({"ok": true, "x": 1})).is_ok());
        assert_eq!(check(json!({"ok": false, "error": "invalid_auth"})), Err(ApiError::SignedOut("invalid_auth".into())));
        assert_eq!(check(json!({"ok": false, "error": "channel_not_found"})), Err(ApiError::Slack("channel_not_found".into())));
        assert!(matches!(check(json!({"nada": 1})), Err(ApiError::Slack(_))));
    }
}
