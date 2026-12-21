//! A atividade, como no Slack: menções, mensagens diretas, respostas nas suas threads
//! e reações às suas mensagens. Começa com o que o Slack já tem e cresce com o tempo real.

use crate::slack::types::Message;
use serde::Serialize;
use std::collections::{HashMap, HashSet};

#[derive(Debug, Clone, Copy, Serialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum InboxKind {
    /// Mensagem direta ou em grupo.
    Direct,
    /// Te marcaram (ou marcaram @here/@channel) num canal.
    Mention,
    /// Responderam numa thread que você começou.
    ThreadReply,
    /// Reagiram a uma mensagem sua.
    Reaction,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct InboxItem {
    pub id: String,
    pub kind: InboxKind,
    pub channel: String,
    /// A mensagem em questão (nas reações, a sua que recebeu a reação).
    pub ts: String,
    /// Preenchido quando a mensagem está dentro de uma thread.
    pub thread_ts: String,
    /// Quem fez: autor da mensagem ou quem reagiu.
    pub user: String,
    pub username: String,
    pub text: String,
    /// Nas reações, o nome do emoji.
    pub reaction: String,
    /// Quando aconteceu, em segundos (para ordenar e para "lida").
    pub at: f64,
    pub read: bool,
}

const KEEP: usize = 300;

#[derive(Default)]
pub struct Inbox {
    /// Da mais nova para a mais antiga.
    items: Vec<InboxItem>,
    /// Até onde cada conversa foi lida (no Slack, em qualquer aparelho).
    last_read: HashMap<String, f64>,
    /// Lidas uma a uma, na tela de atividade.
    read: HashSet<String>,
    /// "Marcar todas como lidas": tudo até aqui.
    cleared: f64,
}

/// Que tipo de atividade é uma mensagem nova, se for. `direct` diz se a conversa é direta ou grupo.
pub fn classify(me: &str, direct: bool, m: &Message) -> Option<InboxKind> {
    if me.is_empty() || m.user == me || !m.is_plain() {
        return None;
    }
    if m.user.is_empty() && m.bot_id.is_empty() && m.username.is_empty() {
        return None;
    }
    let mention = m.text.contains(&format!("<@{me}>"));
    if direct {
        return Some(InboxKind::Direct);
    }
    if mention {
        return Some(InboxKind::Mention);
    }
    if m.is_thread_reply() && m.parent_user_id == me {
        return Some(InboxKind::ThreadReply);
    }
    if ["<!here", "<!channel", "<!everyone"].iter().any(|t| m.text.contains(t)) {
        return Some(InboxKind::Mention);
    }
    None
}

fn seconds(ts: &str) -> f64 {
    ts.parse().unwrap_or(0.0)
}

impl InboxItem {
    pub fn from_message(kind: InboxKind, channel: &str, m: &Message) -> Self {
        let thread_ts = if m.is_thread_reply() { m.thread_ts.clone() } else { String::new() };
        let text = if m.text.trim().is_empty() {
            match (m.block_text.trim().is_empty(), m.files.first()) {
                (false, _) => m.block_text.clone(),
                (true, Some(f)) => if f.title.is_empty() { f.name.clone() } else { f.title.clone() },
                _ => String::new(),
            }
        } else {
            m.text.clone()
        };
        InboxItem {
            id: format!("{}:{channel}:{}", kind_key(kind), m.ts),
            kind,
            channel: channel.into(),
            ts: m.ts.clone(),
            thread_ts,
            user: m.user.clone(),
            username: m.username.clone(),
            text,
            reaction: String::new(),
            at: seconds(&m.ts),
            read: false,
        }
    }

    /// Alguém reagiu a uma mensagem sua. `at` é quando (o Slack não manda o horário da reação).
    pub fn reaction(channel: &str, ts: &str, user: &str, name: &str, text: &str, at: f64) -> Self {
        InboxItem {
            id: format!("reaction:{channel}:{ts}:{user}:{name}"),
            kind: InboxKind::Reaction,
            channel: channel.into(),
            ts: ts.into(),
            thread_ts: String::new(),
            user: user.into(),
            username: String::new(),
            text: text.into(),
            reaction: name.into(),
            at,
            read: false,
        }
    }
}

fn kind_key(k: InboxKind) -> &'static str {
    match k {
        InboxKind::Direct => "direct",
        InboxKind::Mention => "mention",
        InboxKind::ThreadReply => "thread",
        InboxKind::Reaction => "reaction",
    }
}

impl Inbox {
    /// Até onde cada conversa já estava lida quando o app abriu.
    pub fn set_last_read(&mut self, marks: impl IntoIterator<Item = (String, String)>) {
        for (channel, ts) in marks {
            self.mark(&channel, &ts);
        }
    }

    /// A conversa foi lida até `ts` (aqui ou em outro aparelho).
    pub fn mark(&mut self, channel: &str, ts: &str) {
        let t = seconds(ts);
        let e = self.last_read.entry(channel.into()).or_default();
        if t > *e {
            *e = t;
        }
    }

    /// Junta itens novos. Devolve os que ainda não existiam, já com "lida" calculado.
    pub fn add(&mut self, list: Vec<InboxItem>) -> Vec<InboxItem> {
        let known: HashSet<String> = self.items.iter().map(|i| i.id.clone()).collect();
        let mut fresh = vec![];
        for item in list {
            if known.contains(&item.id) || fresh.iter().any(|f: &InboxItem| f.id == item.id) {
                continue;
            }
            fresh.push(item);
        }
        if fresh.is_empty() {
            return fresh;
        }
        self.items.extend(fresh.iter().cloned());
        self.items.sort_by(|a, b| b.at.partial_cmp(&a.at).unwrap_or(std::cmp::Ordering::Equal));
        self.items.truncate(KEEP);
        fresh.retain(|f| self.items.iter().any(|i| i.id == f.id));
        fresh.into_iter().map(|i| self.with_read(i)).collect()
    }

    /// Mensagem editada: troca o texto onde ela aparece.
    pub fn change(&mut self, channel: &str, m: &Message) {
        for i in self.items.iter_mut().filter(|i| i.channel == channel && i.ts == m.ts && i.kind != InboxKind::Reaction) {
            i.text = m.text.clone();
        }
    }

    /// Mensagem apagada: some da atividade (e as reações a ela também).
    pub fn delete(&mut self, channel: &str, ts: &str) {
        self.items.retain(|i| !(i.channel == channel && i.ts == ts));
    }

    /// Reação tirada antes de você ver: some também.
    pub fn unreact(&mut self, channel: &str, ts: &str, user: &str, name: &str) {
        let id = format!("reaction:{channel}:{ts}:{user}:{name}");
        self.items.retain(|i| i.id != id);
    }

    /// Marca estes itens como lidos; sem ids, todos.
    pub fn read(&mut self, ids: &[String], now: f64) {
        if ids.is_empty() {
            self.cleared = self.cleared.max(now);
            self.read.clear();
        } else {
            self.read.extend(ids.iter().cloned());
        }
    }

    fn is_read(&self, i: &InboxItem) -> bool {
        i.at <= self.cleared || self.read.contains(&i.id) || self.last_read.get(&i.channel).is_some_and(|r| i.at <= *r)
    }

    fn with_read(&self, mut i: InboxItem) -> InboxItem {
        i.read = self.is_read(&i);
        i
    }

    pub fn list(&self) -> Vec<InboxItem> {
        self.items.iter().cloned().map(|i| self.with_read(i)).collect()
    }

    pub fn unread(&self) -> usize {
        self.items.iter().filter(|i| !self.is_read(i)).count()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn msg(ts: &str, user: &str, text: &str) -> Message {
        Message { ts: ts.into(), user: user.into(), text: text.into(), ..Default::default() }
    }

    #[test]
    fn reconhece_o_que_e_atividade() {
        assert_eq!(classify("U1", true, &msg("1.0", "U2", "oi")), Some(InboxKind::Direct));
        assert_eq!(classify("U1", false, &msg("1.0", "U2", "oi <@U1>")), Some(InboxKind::Mention));
        assert_eq!(classify("U1", false, &msg("1.0", "U2", "<!here> deploy")), Some(InboxKind::Mention));
        assert_eq!(classify("U1", false, &msg("1.0", "U2", "oi <@U3>")), None);
        assert_eq!(classify("U1", true, &msg("1.0", "U1", "minha")), None, "o que você mesmo escreve não entra");
        let mut reply = msg("2.0", "U2", "respondi");
        reply.thread_ts = "1.0".into();
        reply.parent_user_id = "U1".into();
        assert_eq!(classify("U1", false, &reply), Some(InboxKind::ThreadReply));
        reply.parent_user_id = "U3".into();
        assert_eq!(classify("U1", false, &reply), None, "thread de outra pessoa sem te marcar");
        let mut joined = msg("1.0", "U2", "");
        joined.subtype = "channel_join".into();
        assert_eq!(classify("U1", true, &joined), None);
    }

    #[test]
    fn junta_sem_repetir_e_calcula_lidas() {
        let mut inbox = Inbox::default();
        inbox.set_last_read([("C1".to_string(), "5.0".to_string())]);
        let old = InboxItem::from_message(InboxKind::Mention, "C1", &msg("4.0", "U2", "antiga"));
        let new = InboxItem::from_message(InboxKind::Mention, "C1", &msg("6.0", "U2", "nova"));
        let fresh = inbox.add(vec![old.clone(), new.clone(), new.clone()]);
        assert_eq!(fresh.len(), 2);
        assert!(inbox.add(vec![new.clone()]).is_empty(), "o mesmo item não entra duas vezes");
        let list = inbox.list();
        assert_eq!(list.iter().map(|i| (i.text.as_str(), i.read)).collect::<Vec<_>>(), vec![("nova", false), ("antiga", true)]);
        assert_eq!(inbox.unread(), 1);

        inbox.mark("C1", "6.0");
        assert_eq!(inbox.unread(), 0, "ler a conversa em outro lugar lê a atividade dela");

        let r = InboxItem::reaction("C2", "3.0", "U2", "eyes", "minha msg", 7.0);
        inbox.add(vec![r.clone()]);
        assert_eq!(inbox.unread(), 1);
        inbox.read(&[r.id.clone()], 0.0);
        assert_eq!(inbox.unread(), 0);
        inbox.add(vec![InboxItem::reaction("C2", "3.0", "U3", "tada", "", 8.0)]);
        inbox.unreact("C2", "3.0", "U3", "tada");
        assert_eq!(inbox.list().len(), 3);
        inbox.add(vec![InboxItem::from_message(InboxKind::Direct, "D1", &msg("9.0", "U2", "oi"))]);
        inbox.read(&[], 10.0);
        assert_eq!(inbox.unread(), 0, "marcar todas");
    }

    #[test]
    fn segue_edicoes_e_exclusoes() {
        let mut inbox = Inbox::default();
        inbox.add(vec![
            InboxItem::from_message(InboxKind::Mention, "C1", &msg("1.0", "U2", "oi <@U1>")),
            InboxItem::reaction("C1", "1.0", "U3", "eyes", "", 2.0),
        ]);
        inbox.change("C1", &msg("1.0", "U2", "olá <@U1>"));
        assert_eq!(inbox.list()[1].text, "olá <@U1>");
        inbox.delete("C1", "1.0");
        assert!(inbox.list().is_empty());
    }

    #[test]
    fn mensagem_so_com_arquivo_mostra_o_nome() {
        let mut m = msg("1.0", "U2", "");
        m.files.push(crate::slack::types::File { name: "audio_message.m4a".into(), ..Default::default() });
        assert_eq!(InboxItem::from_message(InboxKind::Direct, "D1", &m).text, "audio_message.m4a");
    }
}
