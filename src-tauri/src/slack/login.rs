//! Login pelo próprio Slack: abre app.slack.com numa janela do app, você entra como
//! sempre (inclusive SSO da empresa) e o Prosa guarda a sessão no cofre.
//!
//! A janela de login não tem acesso a nenhum comando do app. Um script lê a sessão no
//! armazenamento local do Slack e "navega" para um endereço falso; o app intercepta essa
//! navegação, lê o cookie `d` (que o JavaScript não vê) e fecha a janela.

use super::api::{Credentials, USER_AGENT};
use serde::Deserialize;
use tauri::{AppHandle, Emitter, Manager, Url, WebviewUrl, WebviewWindowBuilder};

pub const LABEL: &str = "login";
const CAPTURE_HOST: &str = "prosa.captura";

const SCRIPT: &str = r#"
(function () {
  if (window.top !== window) return;
  if (!/(^|\.)slack\.com$/.test(location.hostname)) return;
  function tick() {
    try {
      var raw = localStorage.getItem('localConfig_v2');
      if (raw) {
        var teams = (JSON.parse(raw).teams) || {};
        var out = Object.keys(teams).map(function (k) {
          var t = teams[k] || {};
          return { id: t.id || k, name: t.name || '', url: t.url || '', token: t.token || '' };
        }).filter(function (t) { return t.token.indexOf('xoxc-') === 0; });
        if (out.length) {
          location.href = 'https://prosa.captura/?d=' + encodeURIComponent(JSON.stringify(out));
          return;
        }
      }
    } catch (e) {}
    setTimeout(tick, 1500);
  }
  tick();
})();
"#;

#[derive(Debug, Deserialize)]
pub struct Captured {
    pub name: String,
    pub url: String,
    pub token: String,
}

pub fn parse_capture(url: &Url) -> Option<Vec<Captured>> {
    if url.host_str() != Some(CAPTURE_HOST) {
        return None;
    }
    let data = url.query_pairs().find(|(k, _)| k == "d")?.1.to_string();
    serde_json::from_str(&data).ok()
}

pub fn open(app: &AppHandle) -> Result<(), String> {
    if let Some(w) = app.get_webview_window(LABEL) {
        let _ = w.set_focus();
        return Ok(());
    }
    let handle = app.clone();
    WebviewWindowBuilder::new(app, LABEL, WebviewUrl::External("https://slack.com/signin".parse().unwrap()))
        .title("Entrar no Slack")
        .inner_size(980.0, 760.0)
        .user_agent(USER_AGENT)
        .initialization_script(SCRIPT)
        .on_navigation(move |url| match parse_capture(url) {
            Some(teams) => {
                let app = handle.clone();
                tauri::async_runtime::spawn(async move { finish(app, teams).await });
                false
            }
            None => true,
        })
        .build()
        .map_err(|e| e.to_string())?;
    Ok(())
}

async fn finish(app: AppHandle, teams: Vec<Captured>) {
    let Some(window) = app.get_webview_window(LABEL) else { return };
    let cookie = window
        .cookies_for_url("https://app.slack.com/".parse().unwrap())
        .ok()
        .and_then(|list| list.into_iter().find(|c| c.name() == "d").map(|c| c.value().to_string()));
    let Some(cookie) = cookie else {
        let _ = app.emit("login-failed", "O Slack não entregou o cookie de sessão. Tente entrar de novo.");
        return;
    };
    let mut first = None;
    for t in teams {
        let creds = Credentials { token: t.token, cookie: cookie.clone() };
        match super::sign_in(&app, &t.url, creds).await {
            Ok(s) => {
                first.get_or_insert(s);
            }
            Err(e) => {
                let _ = app.emit("login-failed", format!("{}: {e}", t.name));
            }
        }
    }
    let _ = window.close();
    if let Some(s) = first {
        let st = app.state::<crate::AppState>();
        let _ = st.accounts.update(|a| a.active = s.team_id.clone());
        let _ = app.emit("signed-in", s);
        let _ = super::start(app.clone()).await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn le_a_captura() {
        let data = r#"[{"id":"T1","name":"Empresa","url":"https://empresa.slack.com/","token":"xoxc-1"}]"#;
        let url = Url::parse(&format!("https://prosa.captura/?d={}", urlencode(data))).unwrap();
        let teams = parse_capture(&url).unwrap();
        assert_eq!((teams[0].name.as_str(), teams[0].token.as_str()), ("Empresa", "xoxc-1"));
        assert!(parse_capture(&Url::parse("https://app.slack.com/client").unwrap()).is_none());
    }

    fn urlencode(s: &str) -> String {
        url::form_urlencoded::byte_serialize(s.as_bytes()).collect()
    }
}
