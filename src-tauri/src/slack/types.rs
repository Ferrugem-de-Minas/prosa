//! Tipos do Slack, tolerantes: campos novos são ignorados e campos que somem viram o padrão.
//! Assim uma mudança pequena na API não derruba o app; os testes de contrato avisam se algo
//! importante deixar de vir.

use serde::{Deserialize, Deserializer, Serialize};
use serde_json::Value;

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct Session {
    pub team_id: String,
    pub team_name: String,
    /// Ex.: https://empresa.slack.com/
    pub team_url: String,
    pub user_id: String,
    pub user_name: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct User {
    pub id: String,
    pub name: String,
    pub real_name: String,
    pub deleted: bool,
    pub is_bot: bool,
    pub profile: Profile,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct Profile {
    pub display_name: String,
    pub real_name: String,
    pub title: String,
    pub image_72: String,
    #[serde(deserialize_with = "loose")]
    pub email: String,
}

impl User {
    /// Nome que aparece na conversa: o de exibição, senão o real, senão o usuário.
    pub fn label(&self) -> String {
        [&self.profile.display_name, &self.profile.real_name, &self.real_name, &self.name]
            .into_iter()
            .find(|s| !s.trim().is_empty())
            .cloned()
            .unwrap_or_else(|| self.id.clone())
    }
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct Conversation {
    pub id: String,
    pub name: String,
    pub is_channel: bool,
    pub is_group: bool,
    pub is_im: bool,
    pub is_mpim: bool,
    pub is_private: bool,
    pub is_archived: bool,
    /// Em mensagens diretas, a outra pessoa.
    pub user: String,
    pub topic: Topic,
    pub purpose: Topic,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct Topic {
    pub value: String,
}

impl Conversation {
    pub fn kind(&self) -> ConversationKind {
        if self.is_im {
            ConversationKind::Direct
        } else if self.is_mpim {
            ConversationKind::Group
        } else {
            ConversationKind::Channel
        }
    }
}

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum ConversationKind {
    Channel,
    Direct,
    Group,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct Message {
    pub ts: String,
    pub user: String,
    pub bot_id: String,
    pub username: String,
    pub text: String,
    pub subtype: String,
    pub thread_ts: String,
    /// Em respostas de thread, quem começou a thread.
    #[serde(skip_serializing)]
    pub parent_user_id: String,
    pub reply_count: u32,
    pub edited: Option<Edited>,
    pub files: Vec<File>,
    pub reactions: Vec<Reaction>,
    pub attachments: Vec<Attachment>,
    /// Nas mensagens de huddle ("huddle_thread"): quem está, se acabou e o link.
    pub room: Option<Room>,
    #[serde(skip_serializing)]
    pub blocks: Vec<Value>,
    #[serde(skip_serializing)]
    pub bot_profile: Option<BotProfile>,
    /// Texto tirado dos blocos quando `text` vem vazio (comum em apps). Só para a tela.
    pub block_text: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct BotProfile {
    #[serde(deserialize_with = "loose")]
    pub name: String,
}

/// O cartão que apps (Jira, GitHub, CI...) e prévias de link penduram na mensagem.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct Attachment {
    #[serde(deserialize_with = "loose")]
    pub pretext: String,
    #[serde(deserialize_with = "loose")]
    pub title: String,
    #[serde(deserialize_with = "loose")]
    pub title_link: String,
    #[serde(deserialize_with = "loose")]
    pub text: String,
    #[serde(deserialize_with = "loose")]
    pub fallback: String,
    #[serde(deserialize_with = "loose")]
    pub color: String,
    #[serde(skip_serializing)]
    pub blocks: Vec<Value>,
}

/// Uma huddle (chamada de áudio e vídeo do Slack). Vem nas mensagens de huddle e nos eventos
/// `sh_room_*` do tempo real, que não são documentados: tudo é opcional.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct Room {
    #[serde(deserialize_with = "loose")]
    pub id: String,
    #[serde(deserialize_with = "loose")]
    pub created_by: String,
    #[serde(deserialize_with = "loose_number")]
    pub date_start: f64,
    #[serde(deserialize_with = "loose_number")]
    pub date_end: f64,
    #[serde(deserialize_with = "loose_list")]
    pub participants: Vec<String>,
    /// Conversas onde a huddle está.
    #[serde(deserialize_with = "loose_list")]
    pub channels: Vec<String>,
    pub has_ended: bool,
    #[serde(deserialize_with = "loose")]
    pub huddle_link: String,
}

impl Room {
    /// Tem gente dentro e não acabou.
    pub fn active(&self) -> bool {
        !self.has_ended && self.date_end <= 0.0 && !self.participants.is_empty()
    }
}

fn loose_number<'de, D: Deserializer<'de>>(d: D) -> Result<f64, D::Error> {
    let v = Value::deserialize(d)?;
    Ok(v.as_f64().or_else(|| v.as_str().and_then(|s| s.parse().ok())).unwrap_or_default())
}

fn loose_list<'de, D: Deserializer<'de>>(d: D) -> Result<Vec<String>, D::Error> {
    let v = Value::deserialize(d)?;
    Ok(v.as_array().map(|a| a.iter().filter_map(Value::as_str).map(String::from).collect()).unwrap_or_default())
}

/// Aceita null ou outro tipo no lugar do texto: um cartão estranho não derruba o histórico.
fn loose<'de, D: Deserializer<'de>>(d: D) -> Result<String, D::Error> {
    Ok(Value::deserialize(d)?.as_str().unwrap_or_default().to_string())
}

/// Junta os textos de uma lista de blocos do Slack, um por linha.
fn blocks_text(blocks: &[Value]) -> String {
    fn walk(v: &Value, out: &mut Vec<String>) {
        match v {
            Value::Array(a) => a.iter().for_each(|x| walk(x, out)),
            Value::Object(o) => match o.get("text") {
                Some(Value::String(s)) => out.push(s.clone()),
                _ => ["text", "fields", "elements"].iter().filter_map(|k| o.get(*k)).for_each(|x| walk(x, out)),
            },
            _ => {}
        }
    }
    let mut lines = Vec::new();
    for b in blocks {
        let mut parts = Vec::new();
        walk(b, &mut parts);
        if !parts.is_empty() {
            lines.push(parts.join(" "));
        }
    }
    lines.join("\n")
}

/// Contagem de não lidas e última mensagem de uma conversa.
#[derive(Debug, Clone, Default, Deserialize, PartialEq)]
#[serde(default)]
pub struct Count {
    pub id: String,
    #[serde(deserialize_with = "loose")]
    pub latest: String,
    /// Até onde você já leu.
    #[serde(deserialize_with = "loose")]
    pub last_read: String,
    pub mention_count: u32,
    pub has_unreads: bool,
}

/// Grupo de usuários: o @ que chama várias pessoas de uma vez.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct Group {
    pub id: String,
    pub name: String,
    pub handle: String,
}

/// Uma seção da barra lateral do Slack: os favoritos ou uma criada por você.
#[derive(Debug, Clone, Default, Serialize, PartialEq)]
pub struct Section {
    pub name: String,
    pub stars: bool,
    pub channels: Vec<String>,
}

/// Mensagem achada na busca.
#[derive(Debug, Clone, Default, Serialize, PartialEq)]
pub struct Hit {
    pub channel: String,
    pub channel_name: String,
    pub ts: String,
    /// Preenchido quando a mensagem está dentro de uma thread.
    pub thread_ts: String,
    pub user: String,
    pub username: String,
    pub text: String,
    pub permalink: String,
}

#[derive(Debug, Clone, Default, Serialize, PartialEq)]
pub struct HitPage {
    pub hits: Vec<Hit>,
    pub page: u32,
    pub pages: u32,
}

/// Um pedaço do histórico e se há mensagens mais antigas.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct HistoryPage {
    pub messages: Vec<Message>,
    pub has_more: bool,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct Edited {
    pub ts: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct File {
    pub id: String,
    pub name: String,
    pub title: String,
    pub mimetype: String,
    pub permalink: String,
    pub thumb_360: String,
    pub thumb_360_w: u32,
    pub thumb_360_h: u32,
    /// Só existe quando a imagem original é maior que isso.
    pub thumb_1024: String,
    /// Tamanho do original, em bytes.
    pub size: u64,
    pub url_private: String,
    /// "slack_audio" nas mensagens de voz gravadas no Slack.
    #[serde(deserialize_with = "loose")]
    pub subtype: String,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct Reaction {
    pub name: String,
    pub count: u32,
    pub users: Vec<String>,
}

impl Message {
    /// Completa o que a tela precisa: nome do app e texto que só existe nos blocos.
    pub fn prepared(mut self) -> Self {
        if self.username.is_empty() {
            self.username = self.bot_profile.as_ref().map(|b| b.name.clone()).unwrap_or_default();
        }
        if self.text.trim().is_empty() {
            self.block_text = blocks_text(&self.blocks);
        }
        for a in &mut self.attachments {
            if a.text.is_empty() {
                a.text = blocks_text(&a.blocks);
            }
            if a.text.is_empty() && a.title.is_empty() && a.pretext.is_empty() {
                a.text = a.fallback.clone();
            }
        }
        self
    }

    /// Mensagens que uma pessoa escreveu (não entrada em canal, não edição de tópico...).
    pub fn is_plain(&self) -> bool {
        matches!(self.subtype.as_str(), "" | "thread_broadcast" | "file_share" | "me_message")
    }

    /// É resposta dentro de uma thread (e não a mensagem que abriu a thread).
    pub fn is_thread_reply(&self) -> bool {
        !self.thread_ts.is_empty() && self.thread_ts != self.ts
    }

    pub fn seconds(&self) -> f64 {
        self.ts.parse().unwrap_or(0.0)
    }
}

/// Uma resposta paginada do Slack.
#[derive(Debug, Default, Deserialize)]
#[serde(default)]
pub struct Meta {
    pub next_cursor: String,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn mensagem_de_app_tem_o_que_mostrar() {
        let m: Message = serde_json::from_str(
            r#"{"ts":"1.0","bot_id":"B1","text":"","bot_profile":{"name":"Jenkins"},
            "blocks":[{"type":"header","text":{"type":"plain_text","text":"Build 42"}},
              {"type":"section","fields":[{"type":"mrkdwn","text":"*ok*"},{"type":"mrkdwn","text":"2 min"}]}],
            "attachments":[{"title":null,"color":"36a64f","fallback":"resumo"},
              {"blocks":[{"type":"section","text":{"type":"mrkdwn","text":"dentro"}}]}]}"#,
        )
        .unwrap();
        let m = m.prepared();
        assert_eq!((m.username.as_str(), m.block_text.as_str()), ("Jenkins", "Build 42\n*ok* 2 min"));
        assert_eq!((m.attachments[0].text.as_str(), m.attachments[1].text.as_str()), ("resumo", "dentro"));
    }

    /// Formatos como a API devolve hoje. Se um campo importante mudar, este teste mostra.
    #[test]
    fn le_os_formatos_da_api() {
        let m: Message = serde_json::from_str(
            r#"{"type":"message","user":"U1","text":"oi","ts":"1712345678.000100","thread_ts":"1712345600.000000",
            "reply_count":2,"reactions":[{"name":"tada","users":["U2"],"count":1}],"blocks":[{"type":"rich_text"}],
            "files":[{"id":"F1","name":"a.png","title":"a","mimetype":"image/png","permalink":"https://x"}],"campo_novo":42}"#,
        )
        .unwrap();
        assert!(m.is_thread_reply());
        assert_eq!((m.reply_count, m.reactions[0].count, m.files[0].name.as_str()), (2, 1, "a.png"));
        assert!(m.seconds() > 1.7e9);

        let u: User = serde_json::from_str(
            r#"{"id":"U1","name":"rafa","real_name":"Rafael","deleted":false,"is_bot":false,
            "profile":{"display_name":"","real_name":"Rafael Moura","image_72":"https://a","title":"Dev"}}"#,
        )
        .unwrap();
        assert_eq!(u.label(), "Rafael Moura");

        let c: Conversation = serde_json::from_str(
            r#"{"id":"D1","is_im":true,"user":"U2","is_org_shared":false,"priority":0}"#,
        )
        .unwrap();
        assert_eq!(c.kind(), ConversationKind::Direct);

        let h: Message = serde_json::from_str(
            r#"{"type":"message","subtype":"huddle_thread","user":"U1","ts":"2.0","text":"",
            "room":{"id":"R1","created_by":"U1","date_start":1712345678,"date_end":0,"participants":["U1","U2"],
              "channels":["C1"],"has_ended":false,"huddle_link":"https://app.slack.com/huddle/T1/C1","media_server":"x"}}"#,
        )
        .unwrap();
        let r = h.room.unwrap();
        assert!(r.active());
        assert_eq!((r.participants.len(), r.channels[0].as_str()), (2, "C1"));
        let ended: Room = serde_json::from_str(r#"{"id":"R1","date_end":"1712349999","participants":null}"#).unwrap();
        assert!(!ended.active());
    }
}
