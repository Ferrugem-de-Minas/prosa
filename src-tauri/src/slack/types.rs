//! Tipos do Slack, tolerantes: campos novos são ignorados e campos que somem viram o padrão.
//! Assim uma mudança pequena na API não derruba o app; os testes de contrato avisam se algo
//! importante deixar de vir.

use serde::{Deserialize, Serialize};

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
    pub is_member: bool,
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
    pub reply_count: u32,
    pub edited: Option<Edited>,
    pub files: Vec<File>,
    pub reactions: Vec<Reaction>,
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
}

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct Reaction {
    pub name: String,
    pub count: u32,
    pub users: Vec<String>,
}

impl Message {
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
    }
}
