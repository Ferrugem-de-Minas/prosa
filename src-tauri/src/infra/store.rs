//! Preferências, regras por conversa e contas em JSON, em ~/.config/app.prosa.slack/.
//! Nada de segredo aqui: token, cookie e chave ficam no cofre.

use crate::domain::rules::AutoRule;
use crate::domain::settings::Settings;
use crate::slack::types::Session;
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

/// Um arquivo JSON lido uma vez e gravado de forma atômica (grava ao lado e renomeia).
pub struct JsonFile<T> {
    path: PathBuf,
    value: Mutex<T>,
}

impl<T: Serialize + DeserializeOwned + Default + Clone> JsonFile<T> {
    pub fn open(path: PathBuf) -> Self {
        let value = fs::read_to_string(&path).ok().and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default();
        JsonFile { path, value: Mutex::new(value) }
    }

    pub fn get(&self) -> T {
        self.value.lock().unwrap().clone()
    }

    pub fn update(&self, f: impl FnOnce(&mut T)) -> Result<T, String> {
        let mut v = self.value.lock().unwrap();
        let mut next = v.clone();
        f(&mut next);
        write_json(&self.path, &next)?;
        *v = next.clone();
        Ok(next)
    }
}

fn write_json<T: Serialize>(path: &Path, value: &T) -> Result<(), String> {
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(|e| format!("não consegui criar {}: {e}", dir.display()))?;
    }
    let tmp = path.with_extension("json.tmp");
    let data = serde_json::to_string_pretty(value).map_err(|e| e.to_string())?;
    fs::write(&tmp, data).map_err(|e| format!("não consegui gravar {}: {e}", tmp.display()))?;
    fs::rename(&tmp, path).map_err(|e| e.to_string())
}

pub type SettingsStore = JsonFile<Settings>;

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Accounts {
    pub active: String,
    pub sessions: Vec<Session>,
}

impl Accounts {
    pub fn active(&self) -> Option<&Session> {
        self.sessions.iter().find(|s| s.team_id == self.active).or(self.sessions.first())
    }
}

pub type AccountStore = JsonFile<Accounts>;

/// Regras por conversa, separadas por workspace: { team_id: { conversa: regra } }.
pub struct RuleStore {
    file: JsonFile<HashMap<String, HashMap<String, AutoRule>>>,
    team: Mutex<String>,
}

impl RuleStore {
    pub fn open(path: PathBuf) -> Self {
        RuleStore { file: JsonFile::open(path), team: Mutex::new(String::new()) }
    }

    pub fn set_team(&self, team: &str) {
        *self.team.lock().unwrap() = team.into();
    }

    pub fn get(&self, conversation: &str) -> Option<AutoRule> {
        let team = self.team.lock().unwrap().clone();
        self.file.get().get(&team).and_then(|m| m.get(conversation)).cloned()
    }

    pub fn enabled(&self) -> Vec<String> {
        let team = self.team.lock().unwrap().clone();
        self.file
            .get()
            .get(&team)
            .map(|m| m.iter().filter(|(_, r)| r.enabled).map(|(k, _)| k.clone()).collect())
            .unwrap_or_default()
    }

    pub fn set(&self, conversation: &str, rule: AutoRule) -> Result<(), String> {
        let team = self.team.lock().unwrap().clone();
        let rule = AutoRule { instructions: rule.instructions.chars().take(2000).collect(), ..rule };
        self.file
            .update(|all| {
                let m = all.entry(team).or_default();
                if !rule.enabled && rule.instructions.trim().is_empty() {
                    m.remove(conversation);
                } else {
                    m.insert(conversation.into(), rule);
                }
            })
            .map(|_| ())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn grava_e_le_de_novo() {
        let dir = tempfile::tempdir().unwrap();
        let s = SettingsStore::open(dir.path().join("settings.json"));
        assert!(s.get().close_to_tray);
        s.update(|v| v.ai.persona = "curto".into()).unwrap();
        assert_eq!(SettingsStore::open(dir.path().join("settings.json")).get().ai.persona, "curto");

        let r = RuleStore::open(dir.path().join("regras.json"));
        r.set_team("T1");
        r.set("D1", AutoRule { enabled: true, instructions: "informal".into() }).unwrap();
        r.set_team("T2");
        assert!(r.get("D1").is_none(), "regras são por workspace");
        r.set_team("T1");
        assert_eq!(r.enabled(), vec!["D1".to_string()]);
        r.set("D1", AutoRule::default()).unwrap();
        assert!(r.get("D1").is_none(), "regra vazia é apagada");
    }
}
