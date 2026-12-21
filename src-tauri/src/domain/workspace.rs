//! O estado do workspace em memória: conversas, pessoas, mensagens recentes e não lidas.

use crate::slack::types::*;
use serde::Serialize;
use std::collections::{HashMap, HashSet};

/// O que a interface mostra na lista de conversas.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct ConversationView {
    pub id: String,
    pub name: String,
    pub kind: ConversationKind,
    pub is_private: bool,
    pub topic: String,
    /// Em diretas, a outra pessoa (para foto e nome).
    pub user: String,
    pub unread: u32,
    pub mentions: u32,
    pub last_ts: String,
    pub auto: bool,
    /// Huddle em andamento na conversa.
    pub huddle: Option<HuddleView>,
}

/// Huddle em andamento: quem está, desde quando e o link que abre no Slack.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct HuddleView {
    pub participants: Vec<String>,
    pub started: f64,
    pub link: String,
}

/// O que mudou numa huddle, para decidir se avisa.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum HuddleChange {
    Nothing,
    /// Começou agora (ou o app soube dela agora).
    Started,
    Changed,
    Ended,
}

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct UserView {
    pub id: String,
    pub name: String,
    pub title: String,
    pub avatar: String,
    pub is_bot: bool,
    pub real_name: String,
    /// O @usuário do Slack.
    pub handle: String,
    pub email: String,
    /// Saiu da empresa: o nome ainda aparece nas mensagens antigas.
    pub deleted: bool,
}

#[derive(Default)]
pub struct Workspace {
    pub me: String,
    users: HashMap<String, User>,
    groups: HashMap<String, Group>,
    conversations: HashMap<String, Conversation>,
    /// Mensagens recentes por conversa (sem respostas de thread), da mais antiga para a mais nova.
    messages: HashMap<String, Vec<Message>>,
    unread: HashMap<String, (u32, u32)>,
    last_ts: HashMap<String, String>,
    /// Conversa aberta na tela: chega mensagem nela e não conta como não lida.
    pub open: Option<String>,
    /// Quem está ativo (online) agora, pelo que o tempo real contou.
    active: HashMap<String, bool>,
    /// Huddles em andamento, por conversa.
    huddles: HashMap<String, Room>,
    /// Huddles já avisadas, para não avisar duas vezes da mesma.
    announced: HashSet<String>,
    team_id: String,
}

/// O Slack limita quantas pessoas dá para acompanhar por conexão.
pub const PRESENCE_LIMIT: usize = 500;

const KEEP: usize = 300;

impl Workspace {
    pub fn new(me: &str) -> Self {
        Workspace { me: me.into(), ..Default::default() }
    }

    pub fn set_team(&mut self, team_id: &str) {
        self.team_id = team_id.into();
    }

    /// Guarda o estado de uma huddle numa conversa e diz o que mudou.
    pub fn set_huddle(&mut self, channel: &str, room: &Room) -> HuddleChange {
        let known = self.huddles.get(channel);
        // Uma mensagem antiga de huddle não apaga a huddle nova da mesma conversa.
        if let Some(k) = known {
            if !room.id.is_empty() && k.id != room.id && room.date_start > 0.0 && room.date_start < k.date_start {
                return HuddleChange::Nothing;
            }
        }
        let same = known.is_some_and(|k| k.id == room.id || room.id.is_empty() || k.id.is_empty());
        if !room.active() {
            return if same && self.huddles.remove(channel).is_some() { HuddleChange::Ended } else { HuddleChange::Nothing };
        }
        let change = match known {
            Some(k) if same && k == room => HuddleChange::Nothing,
            Some(_) if same => HuddleChange::Changed,
            _ => HuddleChange::Started,
        };
        self.huddles.insert(channel.into(), room.clone());
        change
    }

    pub fn huddle(&self, channel: &str) -> Option<HuddleView> {
        let r = self.huddles.get(channel)?;
        let link = if r.huddle_link.starts_with("https://") {
            r.huddle_link.clone()
        } else {
            format!("https://app.slack.com/huddle/{}/{}", self.team_id, channel)
        };
        Some(HuddleView { participants: r.participants.clone(), started: r.date_start, link })
    }

    /// Avisar desta huddle? Só uma vez por huddle.
    pub fn first_notice(&mut self, room: &Room) -> bool {
        let key = if room.id.is_empty() { format!("{}:{}", room.channels.join(","), room.date_start) } else { room.id.clone() };
        self.announced.insert(key)
    }

    pub fn set_users(&mut self, users: Vec<User>) {
        self.users = users.into_iter().map(|u| (u.id.clone(), u)).collect();
    }

    /// De quem acompanhar a presença: primeiro as pessoas das diretas, depois o resto do workspace.
    pub fn presence_ids(&self) -> Vec<String> {
        let person = |id: &str| id != self.me && self.users.get(id).is_some_and(|u| !u.deleted && !u.is_bot);
        let mut out: Vec<String> =
            self.conversations.values().filter(|c| c.is_im && person(&c.user)).map(|c| c.user.clone()).collect();
        out.sort();
        out.dedup();
        let mut rest: Vec<String> = self.users.keys().filter(|id| person(id) && !out.contains(id)).cloned().collect();
        rest.sort();
        out.extend(rest);
        out.truncate(PRESENCE_LIMIT);
        out
    }

    pub fn set_presence(&mut self, users: &[String], active: bool) {
        for u in users {
            self.active.insert(u.clone(), active);
        }
    }

    /// Pessoa -> ativa agora. Quem não aparece ainda não foi informado.
    pub fn presence(&self) -> HashMap<String, bool> {
        self.active.clone()
    }

    pub fn set_groups(&mut self, groups: Vec<Group>) {
        self.groups = groups.into_iter().map(|g| (g.id.clone(), g)).collect();
    }

    pub fn groups(&self) -> Vec<Group> {
        self.groups.values().cloned().collect()
    }

    pub fn add_users(&mut self, users: Vec<User>) {
        self.users.extend(users.into_iter().filter(|u| !u.id.is_empty()).map(|u| (u.id.clone(), u)));
    }

    /// Autores dessas mensagens que ainda não conhecemos.
    pub fn unknown_users(&self, list: &[Message]) -> Vec<String> {
        let mut out: Vec<String> =
            list.iter().map(|m| m.user.clone()).filter(|u| !u.is_empty() && !self.users.contains_key(u)).collect();
        out.sort();
        out.dedup();
        out
    }

    /// Não lidas e última atividade que já existiam quando o app abriu.
    pub fn set_counts(&mut self, counts: Vec<Count>) {
        for c in counts {
            self.bump(&c.id, &c.latest);
            if c.has_unreads || c.mention_count > 0 {
                self.unread.insert(c.id, (c.mention_count.max(1), c.mention_count));
            }
        }
    }

    /// A lista vem de users.conversations, que só traz conversas de que você participa
    /// (e nem sempre manda `is_member`): aqui só saem as arquivadas.
    pub fn set_conversations(&mut self, list: Vec<Conversation>) {
        self.conversations = list
            .into_iter()
            .filter(|c| !c.is_archived)
            .map(|c| (c.id.clone(), c))
            .collect();
    }

    pub fn add_conversation(&mut self, c: Conversation) {
        self.conversations.entry(c.id.clone()).or_insert(c);
    }

    /// Limita uma busca a uma conversa, do jeito que o Slack escreve (`in:`).
    pub fn scoped(&self, query: &str, id: &str) -> Option<String> {
        let c = self.conversations.get(id)?;
        let place = match c.kind() {
            ConversationKind::Direct => match self.users.get(&c.user) {
                Some(u) if !u.name.is_empty() => format!("@{}", u.name),
                _ => format!("<@{}>", c.user),
            },
            _ => c.name.clone(),
        };
        Some(format!("{query} in:{place}"))
    }

    pub fn conversation(&self, id: &str) -> Option<&Conversation> {
        self.conversations.get(id)
    }

    pub fn user_label(&self, id: &str) -> String {
        self.users.get(id).map(User::label).unwrap_or_else(|| id.to_string())
    }

    pub fn users(&self) -> Vec<UserView> {
        self.users
            .values()
            .map(|u| UserView {
                id: u.id.clone(),
                name: u.label(),
                title: u.profile.title.clone(),
                avatar: u.profile.image_72.clone(),
                is_bot: u.is_bot,
                deleted: u.deleted,
                real_name: if u.profile.real_name.is_empty() { u.real_name.clone() } else { u.profile.real_name.clone() },
                handle: u.name.clone(),
                email: u.profile.email.clone(),
            })
            .collect()
    }

    /// Nome para mostrar: #canal, a pessoa da direta, ou os nomes do grupo.
    pub fn display_name(&self, c: &Conversation) -> String {
        match c.kind() {
            ConversationKind::Direct if c.user == self.me => format!("{} (você)", self.user_label(&c.user)),
            ConversationKind::Direct => self.user_label(&c.user),
            ConversationKind::Group => {
                // mpdm-ana--bia--carlos-1 -> ana, bia, carlos
                let raw = c.name.trim_start_matches("mpdm-");
                let raw = raw.rsplit_once('-').map(|(a, _)| a).unwrap_or(raw);
                raw.split("--").filter(|n| !n.is_empty()).collect::<Vec<_>>().join(", ")
            }
            ConversationKind::Channel => c.name.clone(),
        }
    }

    pub fn views(&self, auto: &dyn Fn(&str) -> bool) -> Vec<ConversationView> {
        let mut out: Vec<_> = self.conversations.values().map(|c| self.view(c, auto)).collect();
        out.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
        out
    }

    pub fn view_of(&self, id: &str, auto: &dyn Fn(&str) -> bool) -> Option<ConversationView> {
        self.conversations.get(id).map(|c| self.view(c, auto))
    }

    fn view(&self, c: &Conversation, auto: &dyn Fn(&str) -> bool) -> ConversationView {
        let (unread, mentions) = self.unread.get(&c.id).copied().unwrap_or_default();
        ConversationView {
            id: c.id.clone(),
            name: self.display_name(c),
            kind: c.kind(),
            is_private: c.is_private || c.is_group,
            topic: c.topic.value.clone(),
            user: c.user.clone(),
            unread,
            mentions,
            last_ts: self.last_ts.get(&c.id).cloned().unwrap_or_default(),
            auto: auto(&c.id),
            huddle: self.huddle(&c.id),
        }
    }

    pub fn set_history(&mut self, channel: &str, list: Vec<Message>) {
        if let Some(last) = list.last() {
            self.bump(channel, &last.ts);
        }
        for room in list.iter().filter_map(|m| m.room.as_ref()) {
            self.set_huddle(channel, room);
        }
        self.messages.insert(channel.into(), list);
    }

    pub fn history(&self, channel: &str) -> Vec<Message> {
        self.messages.get(channel).cloned().unwrap_or_default()
    }

    /// Mensagem nova. Devolve se ela conta como não lida.
    pub fn add(&mut self, channel: &str, m: Message) -> bool {
        self.bump(channel, &m.ts);
        let counts = m.user != self.me && self.open.as_deref() != Some(channel) && !m.is_thread_reply();
        if counts {
            let mention = m.text.contains(&format!("<@{}>", self.me))
                || self.conversations.get(channel).is_some_and(|c| c.is_im);
            let e = self.unread.entry(channel.into()).or_default();
            e.0 += 1;
            if mention {
                e.1 += 1;
            }
        }
        if m.user == self.me {
            self.unread.remove(channel);
        }
        if !m.is_thread_reply() {
            if let Some(list) = self.messages.get_mut(channel) {
                if !list.iter().any(|x| x.ts == m.ts) {
                    list.push(m);
                    if list.len() > KEEP {
                        list.drain(..list.len() - KEEP);
                    }
                }
            }
        } else if let Some(parent) =
            self.messages.get_mut(channel).and_then(|l| l.iter_mut().find(|x| x.ts == m.thread_ts))
        {
            parent.reply_count += 1;
        }
        counts
    }

    pub fn change(&mut self, channel: &str, m: Message) {
        if let Some(x) = self.messages.get_mut(channel).and_then(|l| l.iter_mut().find(|x| x.ts == m.ts)) {
            *x = m;
        }
    }

    pub fn delete(&mut self, channel: &str, ts: &str) {
        if let Some(l) = self.messages.get_mut(channel) {
            l.retain(|x| x.ts != ts);
        }
    }

    pub fn react(&mut self, channel: &str, ts: &str, user: &str, name: &str, added: bool) {
        let Some(m) = self.messages.get_mut(channel).and_then(|l| l.iter_mut().find(|x| x.ts == ts)) else {
            return;
        };
        match (m.reactions.iter_mut().find(|r| r.name == name), added) {
            (Some(r), true) if !r.users.iter().any(|u| u == user) => {
                r.count += 1;
                r.users.push(user.into());
            }
            (Some(r), false) => {
                r.users.retain(|u| u != user);
                r.count = r.count.saturating_sub(1);
            }
            (None, true) => m.reactions.push(Reaction { name: name.into(), count: 1, users: vec![user.into()] }),
            _ => {}
        }
        m.reactions.retain(|r| r.count > 0);
    }

    pub fn mark_read(&mut self, channel: &str) {
        self.unread.remove(channel);
    }

    fn bump(&mut self, channel: &str, ts: &str) {
        let e = self.last_ts.entry(channel.into()).or_default();
        if ts.parse::<f64>().unwrap_or(0.0) > e.parse::<f64>().unwrap_or(0.0) {
            *e = ts.into();
        }
    }

    /// O texto com as menções a pessoas e grupos trocadas por nomes.
    pub fn readable(&self, text: &str) -> String {
        let mention = regex::Regex::new(r"<(@|!subteam\^)([A-Z0-9]+)(?:\|@?([^>]*))?>").unwrap();
        mention
            .replace_all(text, |c: &regex::Captures| {
                if &c[1] == "@" {
                    return format!("@{}", self.user_label(&c[2]));
                }
                let known = self.groups.get(&c[2]).map(|g| g.handle.as_str());
                let given = c.get(3).map(|m| m.as_str());
                format!("@{}", known.or(given).filter(|h| !h.is_empty()).unwrap_or("grupo"))
            })
            .into_owned()
    }

    /// Transcrição para a IA: "[nome]: texto", com as menções trocadas por nomes.
    pub fn transcript(&self, list: &[Message]) -> String {
        list.iter()
            .filter(|m| m.is_plain() && !m.text.trim().is_empty())
            .map(|m| {
                let who = if m.user == self.me { "VOCÊ".to_string() } else { self.user_label(&m.user) };
                let text = self.readable(&m.text);
                format!("[{who}]: {text}")
            })
            .collect::<Vec<_>>()
            .join("\n")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ws() -> Workspace {
        let mut w = Workspace::new("U1");
        w.set_users(vec![
            User { id: "U1".into(), name: "carlos".into(), ..Default::default() },
            User {
                id: "U2".into(),
                name: "ana".into(),
                profile: Profile { display_name: "Ana".into(), ..Default::default() },
                ..Default::default()
            },
        ]);
        w.set_conversations(vec![
            Conversation { id: "D1".into(), is_im: true, user: "U2".into(), ..Default::default() },
            Conversation { id: "C1".into(), name: "geral".into(), is_channel: true, ..Default::default() },
            Conversation { id: "C2".into(), name: "fora".into(), is_channel: true, is_archived: true, ..Default::default() },
            Conversation { id: "G1".into(), name: "mpdm-ana--bia--carlos-1".into(), is_mpim: true, ..Default::default() },
        ]);
        w
    }

    fn m(user: &str, ts: &str, text: &str) -> Message {
        Message { user: user.into(), ts: ts.into(), text: text.into(), ..Default::default() }
    }

    #[test]
    fn nomes_e_lista() {
        let w = ws();
        let v = w.views(&|id| id == "D1");
        let names: Vec<_> = v.iter().map(|c| c.name.as_str()).collect();
        assert_eq!(names, ["Ana", "ana, bia, carlos", "geral"], "canal entra mesmo sem is_member; arquivado fica de fora");
        assert!(v[0].auto);
    }

    #[test]
    fn busca_dentro_da_conversa() {
        let w = ws();
        assert_eq!(w.scoped("deploy", "C1").unwrap(), "deploy in:geral");
        assert_eq!(w.scoped("deploy", "D1").unwrap(), "deploy in:@ana");
        assert_eq!(w.scoped("deploy", "G1").unwrap(), "deploy in:mpdm-ana--bia--carlos-1");
        assert_eq!(w.scoped("deploy", "C404"), None);
    }

    #[test]
    fn contagem_inicial_e_pessoas_desconhecidas() {
        let mut w = ws();
        w.set_counts(vec![
            Count { id: "C1".into(), latest: "9.0".into(), has_unreads: true, ..Default::default() },
            Count { id: "D1".into(), latest: "8.0".into(), has_unreads: true, mention_count: 4, ..Default::default() },
        ]);
        let c = w.view_of("C1", &|_| false).unwrap();
        assert_eq!((c.unread, c.mentions, c.last_ts.as_str()), (1, 0, "9.0"));
        let d = w.view_of("D1", &|_| false).unwrap();
        assert_eq!((d.unread, d.mentions), (4, 4));
        assert_eq!(w.unknown_users(&[m("U9", "1", "a"), m("U2", "2", "b"), m("U9", "3", "c")]), ["U9"]);
    }

    #[test]
    fn presenca_de_quem_importa() {
        let mut w = ws();
        w.add_users(vec![
            User { id: "U3".into(), name: "bia".into(), ..Default::default() },
            User { id: "B1".into(), name: "robo".into(), is_bot: true, ..Default::default() },
            User { id: "U4".into(), name: "saiu".into(), deleted: true, ..Default::default() },
        ]);
        assert_eq!(w.presence_ids(), ["U2", "U3"], "diretas primeiro; sem você, robôs nem contas apagadas");
        assert!(w.presence().is_empty());
        w.set_presence(&["U2".into()], true);
        w.set_presence(&["U3".into()], false);
        assert_eq!(w.presence().get("U2"), Some(&true));
        assert_eq!(w.presence().get("U3"), Some(&false));
    }

    #[test]
    fn nao_lidas_e_mencoes() {
        let mut w = ws();
        w.set_history("C1", vec![m("U2", "1.0", "a")]);
        assert!(w.add("C1", m("U2", "2.0", "oi")));
        assert!(w.add("C1", m("U2", "3.0", "<@U1> viu?")));
        assert!(w.add("D1", m("U2", "3.5", "oi")));
        let v = w.view_of("C1", &|_| false).unwrap();
        assert_eq!((v.unread, v.mentions, v.last_ts.as_str()), (2, 1, "3.0"));
        assert_eq!(w.view_of("D1", &|_| false).unwrap().mentions, 1, "direta sempre conta como menção");
        assert_eq!(w.history("C1").len(), 3);
        w.open = Some("C1".into());
        assert!(!w.add("C1", m("U2", "4.0", "aberta")));
        assert!(!w.add("C1", m("U1", "5.0", "minha")));
        assert_eq!(w.view_of("C1", &|_| false).unwrap().unread, 0, "escrever marca como lido");
    }

    #[test]
    fn huddles() {
        let mut w = ws();
        w.set_team("T1");
        let room = |id: &str, start: f64, people: &[&str]| Room {
            id: id.into(),
            date_start: start,
            participants: people.iter().map(|p| p.to_string()).collect(),
            ..Default::default()
        };
        assert_eq!(w.set_huddle("D1", &room("R1", 10.0, &["U2"])), HuddleChange::Started);
        assert_eq!(w.set_huddle("D1", &room("R1", 10.0, &["U2"])), HuddleChange::Nothing);
        assert_eq!(w.set_huddle("D1", &room("R1", 10.0, &["U2", "U1"])), HuddleChange::Changed);
        let v = w.view_of("D1", &|_| false).unwrap().huddle.unwrap();
        assert_eq!((v.participants.len(), v.link.as_str()), (2, "https://app.slack.com/huddle/T1/D1"));
        // A mensagem de uma huddle antiga, já encerrada, não derruba a de agora.
        let mut old = room("R0", 5.0, &[]);
        old.has_ended = true;
        assert_eq!(w.set_huddle("D1", &old), HuddleChange::Nothing);
        assert!(w.huddle("D1").is_some());
        assert_eq!(w.set_huddle("D1", &room("R1", 10.0, &[])), HuddleChange::Ended);
        assert!(w.view_of("D1", &|_| false).unwrap().huddle.is_none());
        let r = room("R1", 10.0, &["U2"]);
        assert!(w.first_notice(&r));
        assert!(!w.first_notice(&r));
    }

    #[test]
    fn threads_reacoes_e_transcricao() {
        let mut w = ws();
        w.set_history("C1", vec![m("U2", "1.0", "pergunta")]);
        let mut reply = m("U1", "2.0", "resposta");
        reply.thread_ts = "1.0".into();
        w.add("C1", reply);
        assert_eq!(w.history("C1").len(), 1);
        assert_eq!(w.history("C1")[0].reply_count, 1);
        w.react("C1", "1.0", "U1", "tada", true);
        w.react("C1", "1.0", "U2", "tada", true);
        w.react("C1", "1.0", "U1", "tada", false);
        assert_eq!(w.history("C1")[0].reactions[0].count, 1);
        let t = w.transcript(&[m("U2", "1", "oi <@U1>"), m("U1", "2", "fala")]);
        assert_eq!(t, "[Ana]: oi @carlos\n[VOCÊ]: fala");
        w.set_groups(vec![Group { id: "S1".into(), name: "Time de Dados".into(), handle: "dados".into() }]);
        assert_eq!(
            w.readable("<!subteam^S1> <!subteam^S2|@vendas> <!subteam^S3> <@U2|ana>"),
            "@dados @vendas @grupo @Ana"
        );
    }
}
