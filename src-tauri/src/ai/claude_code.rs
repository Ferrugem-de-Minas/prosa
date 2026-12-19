//! O Claude pela sua assinatura, como no Pauta: usa o `claude` (Claude Code) instalado
//! neste computador, com o mesmo login. O botão "Conectar ao Claude" roda `claude auth login`.
//!
//! Cada pedido é um `claude -p` sem ferramentas, sem configurações, sem CLAUDE.md e sem
//! memória, numa pasta vazia: o Claude só vê a conversa e as instruções do Prosa.

use serde::{de::DeserializeOwned, Serialize};
use serde_json::Value;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;
use tokio::io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader};
use tokio::process::{Child, Command};

/// Onde procurar o `claude` quando o app é aberto pelo menu (sem o PATH do terminal).
pub fn find() -> Option<PathBuf> {
    let home = std::env::var("HOME").unwrap_or_default();
    let mut candidates: Vec<PathBuf> = std::env::var("PATH")
        .unwrap_or_default()
        .split(':')
        .filter(|d| !d.is_empty())
        .map(|d| Path::new(d).join("claude"))
        .collect();
    for rel in [".local/bin/claude", ".claude/local/claude", ".npm-global/bin/claude", "bin/claude"] {
        candidates.push(Path::new(&home).join(rel));
    }
    candidates.push("/usr/local/bin/claude".into());
    candidates.push("/usr/bin/claude".into());
    // nvm: qualquer versão do node instalada
    if let Ok(dirs) = std::fs::read_dir(Path::new(&home).join(".nvm/versions/node")) {
        let mut v: Vec<_> = dirs.flatten().map(|d| d.path().join("bin/claude")).collect();
        v.sort();
        v.reverse();
        candidates.extend(v);
    }
    candidates.into_iter().find(|p| p.is_file())
}

fn command(bin: &Path) -> Command {
    let mut c = Command::new(bin);
    // Herda o ambiente (o login fica em ~/.claude), mas sem as instruções e memórias do usuário.
    c.env("CLAUDE_CODE_DISABLE_CLAUDE_MDS", "1")
        .env("CLAUDE_CODE_DISABLE_AUTO_MEMORY", "1")
        .env("CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC", "1")
        .env_remove("CLAUDECODE")
        .env_remove("ANTHROPIC_API_KEY")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    c
}

#[derive(Debug, Clone, Default, Serialize, PartialEq)]
pub struct Status {
    pub installed: bool,
    pub logged_in: bool,
    /// "Assinatura Claude", "Console" ...
    pub method: String,
    pub email: String,
}

pub async fn status() -> Status {
    let Some(bin) = find() else { return Status::default() };
    let mut c = command(&bin);
    c.args(["auth", "status", "--json"]);
    let out = match tokio::time::timeout(Duration::from_secs(20), c.output()).await {
        Ok(Ok(o)) => o,
        _ => return Status { installed: true, ..Default::default() },
    };
    parse_status(&String::from_utf8_lossy(&out.stdout))
}

fn parse_status(json: &str) -> Status {
    let v: Value = serde_json::from_str(json).unwrap_or_default();
    let s = |k: &str| v.get(k).and_then(Value::as_str).unwrap_or_default().to_string();
    let method = match s("authMethod").as_str() {
        "claude.ai" => "Assinatura Claude".to_string(),
        "console" | "api_key" | "apiKey" => "Console da Anthropic".to_string(),
        other => other.to_string(),
    };
    Status { installed: true, logged_in: v.get("loggedIn").and_then(Value::as_bool).unwrap_or(false), method, email: s("email") }
}

/// Pede uma resposta no formato do `schema` e a converte em `T`.
pub async fn ask_json<T: DeserializeOwned>(
    workdir: &Path,
    model: &str,
    system: &str,
    prompt: &str,
    schema: &Value,
) -> Result<T, String> {
    let bin = find().ok_or("O Claude Code não está instalado neste computador.")?;
    std::fs::create_dir_all(workdir).map_err(|e| e.to_string())?;
    let mut c = command(&bin);
    c.current_dir(workdir).args([
        "-p",
        "--output-format",
        "json",
        "--json-schema",
        &schema.to_string(),
        "--tools",
        "",
        "--setting-sources",
        "",
        "--strict-mcp-config",
        "--no-session-persistence",
        "--disable-slash-commands",
        "--model",
        model,
        "--system-prompt",
        system,
    ]);
    let mut child = c.spawn().map_err(|e| format!("Não consegui rodar o Claude Code: {e}"))?;
    let mut stdin = child.stdin.take().unwrap();
    stdin.write_all(prompt.as_bytes()).await.map_err(|e| e.to_string())?;
    drop(stdin);
    let out = tokio::time::timeout(Duration::from_secs(240), child.wait_with_output())
        .await
        .map_err(|_| "O Claude demorou demais para responder.".to_string())?
        .map_err(|e| e.to_string())?;
    parse_result(&String::from_utf8_lossy(&out.stdout), &String::from_utf8_lossy(&out.stderr))
}

fn parse_result<T: DeserializeOwned>(stdout: &str, stderr: &str) -> Result<T, String> {
    let v: Value = serde_json::from_str(stdout.trim()).map_err(|_| {
        let msg = if stderr.trim().is_empty() { stdout.trim() } else { stderr.trim() };
        format!("Claude Code: {}", msg.chars().take(300).collect::<String>())
    })?;
    let ok = v.get("subtype").and_then(Value::as_str) == Some("success")
        && !v.get("is_error").and_then(Value::as_bool).unwrap_or(false);
    if !ok {
        let r = v.get("result").and_then(Value::as_str).unwrap_or("erro sem mensagem");
        if r.contains("Not logged in") || r.contains("/login") || r.contains("authentication") {
            return Err("O Claude não está conectado. Use \"Conectar ao Claude\" em Preferências > IA.".into());
        }
        return Err(format!("Claude: {}", r.chars().take(300).collect::<String>()));
    }
    let out = v.get("structured_output").cloned().ok_or("O Claude não devolveu a resposta estruturada.")?;
    serde_json::from_value(out).map_err(|e| format!("O Claude respondeu num formato inesperado: {e}"))
}

/// Login em andamento: o processo `claude auth login`, esperando o código se o navegador pedir.
pub struct Login {
    child: Child,
}

impl Login {
    /// Começa o login e devolve o endereço que o usuário abre no navegador.
    pub async fn start() -> Result<(Login, String), String> {
        let bin = find().ok_or("Instale o Claude Code primeiro: https://claude.com/claude-code")?;
        let mut c = command(&bin);
        // BROWSER=true: o CLI não abre o navegador sozinho; o Prosa abre.
        c.args(["auth", "login", "--claudeai"]).env("BROWSER", "true");
        let mut child = c.spawn().map_err(|e| e.to_string())?;
        let mut out = BufReader::new(child.stdout.take().unwrap()).lines();
        let mut err = child.stderr.take().unwrap();
        let find_url = async {
            while let Ok(Some(line)) = out.next_line().await {
                if let Some(url) = line.split_whitespace().find(|w| w.starts_with("https://")) {
                    return Some(url.to_string());
                }
            }
            None
        };
        match tokio::time::timeout(Duration::from_secs(20), find_url).await {
            Ok(Some(url)) => {
                // Continua lendo a saída para o processo não travar com o cano cheio.
                tokio::spawn(async move { while let Ok(Some(_)) = out.next_line().await {} });
                tokio::spawn(async move {
                    let mut sink = Vec::new();
                    let _ = err.read_to_end(&mut sink).await;
                });
                Ok((Login { child }, url))
            }
            _ => {
                let _ = child.kill().await;
                Err("O login do Claude não respondeu. Rode `claude auth login` no terminal.".into())
            }
        }
    }

    pub async fn send_code(&mut self, code: &str) -> Result<(), String> {
        let stdin = self.child.stdin.as_mut().ok_or("O login já terminou.")?;
        stdin.write_all(format!("{}\n", code.trim()).as_bytes()).await.map_err(|e| e.to_string())
    }

    /// O processo de login já terminou (deu certo ou não)?
    pub fn finished(&mut self) -> bool {
        !matches!(self.child.try_wait(), Ok(None))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde::Deserialize;

    #[derive(Deserialize, Debug, PartialEq)]
    struct R {
        reply: bool,
        text: String,
    }

    #[test]
    fn le_resultado_e_status() {
        let ok = r#"{"type":"result","subtype":"success","is_error":false,"result":"{}","structured_output":{"reply":true,"text":"Oi!"}}"#;
        assert_eq!(parse_result::<R>(ok, "").unwrap(), R { reply: true, text: "Oi!".into() });
        let off = r#"{"type":"result","subtype":"success","is_error":true,"result":"Not logged in · Please run /login"}"#;
        assert!(parse_result::<R>(off, "").unwrap_err().contains("Conectar ao Claude"));
        assert!(parse_result::<R>("lixo", "erro feio").unwrap_err().contains("erro feio"));
        let s = parse_status(r#"{"loggedIn":true,"authMethod":"claude.ai","email":"a@b.c"}"#);
        assert_eq!((s.logged_in, s.method.as_str(), s.email.as_str()), (true, "Assinatura Claude", "a@b.c"));
    }

    /// Roda o `claude auth login` de verdade numa pasta pessoal vazia (sem tocar no seu login)
    /// e confere que o endereço chega e que o processo aceita o código.
    ///   PROSA_HOME_TESTE=/tmp/x cargo test -- --ignored login_mostra_endereco
    #[tokio::test]
    #[ignore]
    async fn login_mostra_endereco() {
        let home = std::env::var("PROSA_HOME_TESTE").expect("PROSA_HOME_TESTE");
        let bin = find().expect("claude instalado");
        std::env::set_var("HOME", &home);
        std::env::set_var("PATH", bin.parent().unwrap());
        let (mut login, url) = Login::start().await.unwrap();
        println!("endereço: {}", url.split('?').next().unwrap());
        assert!(url.starts_with("https://"));
        assert!(!login.finished());
        login.send_code("codigo-invalido").await.unwrap();
        tokio::time::sleep(Duration::from_secs(3)).await;
        let _ = login.child.kill().await;
    }
}
