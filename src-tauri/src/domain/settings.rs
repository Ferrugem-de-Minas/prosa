use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct Settings {
    pub close_to_tray: bool,
    pub start_minimized: bool,
    pub notifications: bool,
    /// Toca um som enquanto alguém chama você para uma huddle.
    pub ring: bool,
    /// Traz a janela para a frente quando alguém chama você para uma huddle.
    pub raise_on_call: bool,
    pub ai: AiSettings,
}

impl Default for Settings {
    fn default() -> Self {
        Settings {
            close_to_tray: true,
            start_minimized: false,
            notifications: true,
            ring: true,
            raise_on_call: false,
            ai: AiSettings::default(),
        }
    }
}

/// De onde vem o Claude: a sua assinatura (login do Claude Code, como no Pauta) ou uma chave da API.
#[derive(Debug, Clone, Copy, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum Engine {
    #[default]
    Subscription,
    Api,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct AiSettings {
    pub engine: Engine,
    pub model: String,
    /// Botão geral de pausa: nenhuma conversa recebe resposta automática enquanto estiver ligado.
    pub paused: bool,
    /// Como você escreve e o que a IA deve saber sobre você (vale para todas as conversas).
    pub persona: String,
    /// Acrescenta a marca às mensagens que a IA manda sozinha.
    pub signature_on: bool,
    pub signature: String,
    /// Espera antes de responder: junta mensagens seguidas e dá tempo de você responder antes.
    pub delay_secs: u64,
    /// Teto de respostas automáticas por hora, somando todas as conversas.
    pub max_per_hour: u32,
    /// Respostas automáticas seguidas na mesma conversa sem você escrever nada; depois disso pausa.
    pub max_in_a_row: u32,
    /// Em canais, só responde quando mencionam você.
    pub channels_only_mentions: bool,
}

pub const DEFAULT_MODEL: &str = "claude-opus-5-5";

impl Default for AiSettings {
    fn default() -> Self {
        AiSettings {
            engine: Engine::Subscription,
            model: DEFAULT_MODEL.into(),
            paused: false,
            persona: String::new(),
            signature_on: true,
            signature: "🤖 _resposta automática_".into(),
            delay_secs: 20,
            max_per_hour: 20,
            max_in_a_row: 4,
            channels_only_mentions: true,
        }
    }
}

impl AiSettings {
    pub fn normalized(mut self) -> Self {
        self.delay_secs = self.delay_secs.clamp(5, 600);
        self.max_per_hour = self.max_per_hour.clamp(1, 200);
        self.max_in_a_row = self.max_in_a_row.clamp(1, 20);
        if self.model.trim().is_empty() {
            self.model = DEFAULT_MODEL.into();
        }
        self.persona = self.persona.chars().take(4000).collect();
        self.signature = self.signature.chars().take(80).collect();
        self
    }

    /// O texto final: a resposta mais a marca, se ligada.
    pub fn signed(&self, text: &str) -> String {
        let text = text.trim();
        if self.signature_on && !self.signature.trim().is_empty() {
            format!("{text}\n{}", self.signature.trim())
        } else {
            text.to_string()
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn marca_e_limites() {
        let mut ai = AiSettings::default();
        assert!(ai.signed("Oi! ").ends_with("resposta automática_"));
        ai.signature_on = false;
        assert_eq!(ai.signed(" Oi "), "Oi");
        let n = AiSettings { delay_secs: 0, max_per_hour: 0, model: " ".into(), ..AiSettings::default() }.normalized();
        assert_eq!((n.delay_secs, n.max_per_hour, n.model.as_str()), (5, 1, DEFAULT_MODEL));
    }
}
