//! Regras de resposta automática: por conversa, e os freios que valem para todas.

use super::settings::AiSettings;
use crate::slack::types::{ConversationKind, Message};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, VecDeque};

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct AutoRule {
    pub enabled: bool,
    /// Instruções só desta conversa (ex.: "é meu irmão, pode ser informal").
    pub instructions: String,
}

/// Por que a IA não vai responder a uma mensagem (ou `None`: pode responder).
pub fn should_consider(
    kind: ConversationKind,
    message: &Message,
    me: &str,
    rule: Option<&AutoRule>,
    ai: &AiSettings,
) -> Option<&'static str> {
    if !rule.is_some_and(|r| r.enabled) {
        return Some("respostas automáticas desligadas nesta conversa");
    }
    if message.user == me {
        return Some("mensagem sua");
    }
    if !message.bot_id.is_empty() || message.user.is_empty() {
        return Some("mensagem de bot");
    }
    if !message.is_plain() {
        return Some("aviso do sistema");
    }
    if kind == ConversationKind::Channel && ai.channels_only_mentions && !message.text.contains(&format!("<@{me}>")) {
        return Some("canal sem menção a você");
    }
    if looks_automatic(&message.text) {
        return Some("parece outra resposta automática");
    }
    None
}

/// Evita duas IAs conversando entre si para sempre.
fn looks_automatic(text: &str) -> bool {
    let t = text.to_lowercase();
    ["resposta automática", "automatic reply", "auto-reply", "autoreply", "respuesta automática"]
        .iter()
        .any(|k| t.contains(k))
}

/// Freios: teto por hora (todas as conversas) e respostas seguidas na mesma conversa.
#[derive(Default)]
pub struct Brakes {
    sent: VecDeque<u64>,
    in_a_row: HashMap<String, u32>,
}

impl Brakes {
    pub fn check(&self, conversation: &str, now: u64, ai: &AiSettings) -> Result<(), String> {
        let last_hour = self.sent.iter().filter(|t| now.saturating_sub(**t) < 3600).count() as u32;
        if last_hour >= ai.max_per_hour {
            return Err(format!("limite de {} respostas por hora atingido", ai.max_per_hour));
        }
        if self.in_a_row.get(conversation).copied().unwrap_or(0) >= ai.max_in_a_row {
            return Err(format!(
                "{} respostas seguidas sem você escrever; pausado até você mandar uma mensagem",
                ai.max_in_a_row
            ));
        }
        Ok(())
    }

    pub fn record(&mut self, conversation: &str, now: u64) {
        self.sent.push_back(now);
        while self.sent.front().is_some_and(|t| now.saturating_sub(*t) >= 3600) {
            self.sent.pop_front();
        }
        *self.in_a_row.entry(conversation.to_string()).or_default() += 1;
    }

    /// Você escreveu na conversa: zera a contagem de respostas seguidas.
    pub fn human_spoke(&mut self, conversation: &str) {
        self.in_a_row.remove(conversation);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn msg(user: &str, text: &str) -> Message {
        Message { user: user.into(), text: text.into(), ts: "1.0".into(), ..Default::default() }
    }

    #[test]
    fn decide_quando_considerar() {
        let ai = AiSettings::default();
        let on = AutoRule { enabled: true, ..Default::default() };
        let dm = ConversationKind::Direct;
        assert_eq!(should_consider(dm, &msg("U2", "oi"), "U1", Some(&on), &ai), None);
        assert!(should_consider(dm, &msg("U2", "oi"), "U1", None, &ai).is_some());
        assert!(should_consider(dm, &msg("U1", "oi"), "U1", Some(&on), &ai).is_some());
        let mut bot = msg("U2", "oi");
        bot.bot_id = "B1".into();
        assert!(should_consider(dm, &bot, "U1", Some(&on), &ai).is_some());
        let mut join = msg("U2", "entrou");
        join.subtype = "channel_join".into();
        assert!(should_consider(dm, &join, "U1", Some(&on), &ai).is_some());
        let ch = ConversationKind::Channel;
        assert!(should_consider(ch, &msg("U2", "bom dia"), "U1", Some(&on), &ai).is_some());
        assert_eq!(should_consider(ch, &msg("U2", "<@U1> pode ver?"), "U1", Some(&on), &ai), None);
        assert!(should_consider(dm, &msg("U2", "ok\n🤖 _resposta automática_"), "U1", Some(&on), &ai).is_some());
    }

    #[test]
    fn freios() {
        let ai = AiSettings { max_per_hour: 3, max_in_a_row: 2, ..AiSettings::default() };
        let mut b = Brakes::default();
        b.record("D1", 100);
        assert!(b.check("D1", 101, &ai).is_ok());
        b.record("D1", 102);
        assert!(b.check("D1", 103, &ai).is_err(), "2 seguidas");
        b.human_spoke("D1");
        assert!(b.check("D1", 104, &ai).is_ok());
        b.record("D2", 105);
        assert!(b.check("D3", 106, &ai).is_err(), "3 na hora");
        assert!(b.check("D3", 100 + 3600, &ai).is_ok(), "a primeira saiu da janela");
    }
}
