//! Segredos no cofre do sistema (GNOME Keyring, KWallet), nunca no disco do app:
//! a sessão do Slack (token e cookie) e a chave do Claude.

use crate::slack::api::Credentials;
use std::sync::mpsc;
use std::time::Duration;

/// O cofre fala por D-Bus e pode travar (cofre bloqueado, serviço que não sobe). Cada
/// operação roda numa thread própria com tempo limite, para nunca congelar o app.
const TIMEOUT: Duration = Duration::from_secs(8);

fn with_timeout<T: Send + 'static>(f: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
    let (tx, rx) = mpsc::channel();
    std::thread::spawn(move || {
        let _ = tx.send(f());
    });
    rx.recv_timeout(TIMEOUT).unwrap_or_else(|_| {
        Err("O cofre de senhas não respondeu. Confira se o GNOME Keyring (ou KWallet) está rodando e desbloqueado.".into())
    })
}

pub struct SecretStore {
    service: String,
    /// A chave do Claude é lida muitas vezes: fica em memória depois da primeira leitura.
    claude: std::sync::Mutex<Option<Option<String>>>,
}

impl SecretStore {
    pub fn new(service: &str) -> Self {
        SecretStore { service: service.into(), claude: Default::default() }
    }

    fn entry(service: &str, account: &str) -> Result<keyring::Entry, String> {
        keyring::Entry::new(service, account).map_err(friendly)
    }

    fn get(&self, account: &str) -> Option<String> {
        let (svc, acc) = (self.service.clone(), account.to_string());
        with_timeout(move || Self::entry(&svc, &acc)?.get_password().map_err(friendly)).ok()
    }

    fn set(&self, account: &str, secret: &str) -> Result<(), String> {
        let (svc, acc, sec) = (self.service.clone(), account.to_string(), secret.to_string());
        with_timeout(move || Self::entry(&svc, &acc)?.set_password(&sec).map_err(friendly))
    }

    fn forget(&self, account: &str) {
        let (svc, acc) = (self.service.clone(), account.to_string());
        let _ = with_timeout(move || Self::entry(&svc, &acc)?.delete_credential().map_err(friendly));
    }

    pub fn session(&self, team: &str) -> Option<Credentials> {
        let raw = self.get(&format!("sessao:{team}"))?;
        let (token, cookie) = raw.split_once('\n')?;
        Some(Credentials { token: token.into(), cookie: cookie.into() })
    }

    pub fn set_session(&self, team: &str, c: &Credentials) -> Result<(), String> {
        self.set(&format!("sessao:{team}"), &format!("{}\n{}", c.token, c.cookie))
    }

    pub fn forget_session(&self, team: &str) {
        self.forget(&format!("sessao:{team}"));
    }

    pub fn claude_key(&self) -> Option<String> {
        if let Some(cached) = self.claude.lock().unwrap().clone() {
            return cached;
        }
        let key = self.get("claude");
        *self.claude.lock().unwrap() = Some(key.clone());
        key
    }

    pub fn set_claude_key(&self, key: &str) -> Result<(), String> {
        let key = key.trim();
        if key.is_empty() {
            self.forget("claude");
        } else {
            self.set("claude", key)?;
        }
        *self.claude.lock().unwrap() = Some((!key.is_empty()).then(|| key.to_string()));
        Ok(())
    }
}

fn friendly(e: keyring::Error) -> String {
    match e {
        keyring::Error::NoDefaultStore | keyring::Error::NoStorageAccess(_) | keyring::Error::PlatformFailure(_) => {
            format!("Nenhum cofre de senhas disponível ({e}). Ative o GNOME Keyring ou o KWallet.")
        }
        other => other.to_string(),
    }
}
