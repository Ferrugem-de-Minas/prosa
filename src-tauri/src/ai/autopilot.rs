//! O piloto automático: espera a conversa assentar, confere os freios, pergunta ao Claude
//! e responde (ou avisa você). Tudo vai para o registro de atividade.

use crate::domain::rules::{should_consider, Brakes};
use crate::slack::types::{ConversationKind, Message};
use crate::AppState;
use serde::Serialize;
use std::collections::{HashMap, VecDeque};
use std::sync::Mutex;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_notification::NotificationExt;

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "snake_case")]
pub enum ActivityKind {
    Replied,
    Skipped,
    NeedsYou,
    Blocked,
    Error,
}

#[derive(Debug, Clone, Serialize)]
pub struct Activity {
    pub at: u64,
    pub conversation: String,
    pub conversation_name: String,
    pub kind: ActivityKind,
    /// A mensagem que chegou (resumida) e, quando respondeu, a resposta.
    pub incoming: String,
    pub reply: String,
    pub reason: String,
}

#[derive(Default)]
pub struct Autopilot {
    /// Geração por conversa: uma mensagem nova cancela a espera da anterior.
    generation: Mutex<HashMap<String, u64>>,
    pub brakes: Mutex<Brakes>,
    log: Mutex<VecDeque<Activity>>,
}

pub fn now() -> u64 {
    SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

pub fn short_text(s: &str) -> String {
    let s = s.replace('\n', " ");
    if s.chars().count() > 160 {
        format!("{}…", s.chars().take(160).collect::<String>())
    } else {
        s
    }
}

impl Autopilot {
    pub fn activity(&self) -> Vec<Activity> {
        self.log.lock().unwrap().iter().rev().cloned().collect()
    }

    fn record(&self, app: &AppHandle, a: Activity) {
        let mut log = self.log.lock().unwrap();
        log.push_back(a.clone());
        if log.len() > 300 {
            log.pop_front();
        }
        drop(log);
        let _ = app.emit("ai-activity", a);
    }

    /// Você escreveu na conversa: cancela uma resposta pendente e zera os freios dela.
    pub fn human_spoke(&self, conversation: &str) {
        *self.generation.lock().unwrap().entry(conversation.into()).or_default() += 1;
        self.brakes.lock().unwrap().human_spoke(conversation);
    }

    /// Chegou mensagem: se a conversa tem resposta automática, agenda a decisão.
    pub fn consider(&self, app: &AppHandle, channel: &str, message: &Message) {
        let st = app.state::<AppState>();
        let ai = st.settings.get().ai;
        let rule = st.rules.get(channel);
        let (kind, me) = {
            let ws = st.ws.lock().unwrap();
            match ws.conversation(channel) {
                Some(c) => (c.kind(), ws.me.clone()),
                None => return,
            }
        };
        if ai.paused || should_consider(kind, message, &me, rule.as_ref(), &ai).is_some() {
            return;
        }
        let gen = {
            let mut g = self.generation.lock().unwrap();
            let e = g.entry(channel.into()).or_default();
            *e += 1;
            *e
        };
        let app = app.clone();
        let channel = channel.to_string();
        let message = message.clone();
        tauri::async_runtime::spawn(async move {
            tokio::time::sleep(Duration::from_secs(ai.delay_secs)).await;
            let st = app.state::<AppState>();
            if st.pilot.generation.lock().unwrap().get(&channel) != Some(&gen) {
                return; // chegou outra mensagem ou você respondeu
            }
            st.pilot.run(&app, &channel, &message).await;
        });
    }

    async fn run(&self, app: &AppHandle, channel: &str, message: &Message) {
        let st = app.state::<AppState>();
        let ai = st.settings.get().ai;
        let Some(rule) = st.rules.get(channel).filter(|r| r.enabled) else { return };
        if ai.paused {
            return;
        }
        let (name, owner, kind) = {
            let ws = st.ws.lock().unwrap();
            let Some(c) = ws.conversation(channel) else { return };
            (ws.display_name(c), ws.user_label(&ws.me), c.kind())
        };
        let base = Activity {
            at: now(),
            conversation: channel.into(),
            conversation_name: name.clone(),
            kind: ActivityKind::Skipped,
            incoming: short_text(&st.ws.lock().unwrap().readable(&message.text)),
            reply: String::new(),
            reason: String::new(),
        };
        if let Err(reason) = st.pilot.brakes.lock().unwrap().check(channel, now(), &ai) {
            return self.record(app, Activity { kind: ActivityKind::Blocked, reason, ..base });
        }
        let Some(api) = st.api() else { return };
        let thread = message.is_thread_reply().then(|| message.thread_ts.clone());
        let history = match &thread {
            Some(t) => api.replies(channel, t).await,
            None => api.history(channel, 30).await,
        };
        let history = match history {
            Ok(h) => h,
            Err(e) => return self.record(app, Activity { kind: ActivityKind::Error, reason: e.to_string(), ..base }),
        };
        // Se a última mensagem já é sua, você respondeu nesse meio tempo.
        let me = st.ws.lock().unwrap().me.clone();
        if history.iter().rev().find(|m| m.is_plain()).is_some_and(|m| m.user == me) {
            return;
        }
        let transcript = st.ws.lock().unwrap().transcript(&history);
        let kind_label = match kind {
            ConversationKind::Channel => format!("canal #{name}"),
            ConversationKind::Group => format!("grupo com {name}"),
            ConversationKind::Direct => format!("mensagem direta com {name}"),
        };
        let ctx = crate::ai::Context {
            owner: &owner,
            conversation: &kind_label,
            persona: &ai.persona,
            instructions: &rule.instructions,
            transcript: &transcript,
        };
        let brain = match st.brain() {
            Ok(b) => b,
            Err(e) => return self.record(app, Activity { kind: ActivityKind::Error, reason: e, ..base }),
        };
        let decision = match crate::ai::decide(&brain, &ai.model, &ctx).await {
            Ok(d) => d,
            Err(e) => return self.record(app, Activity { kind: ActivityKind::Error, reason: e, ..base }),
        };
        // A decisão demorou: se chegou mensagem nova ou você escreveu, descarta.
        if st.pilot.generation.lock().unwrap().get(channel).is_none() {
            return;
        }
        if !decision.reply {
            let kind = if decision.needs_owner { ActivityKind::NeedsYou } else { ActivityKind::Skipped };
            if decision.needs_owner && st.settings.get().notifications {
                let _ = app
                    .notification()
                    .builder()
                    .title(format!("{name} precisa de você"))
                    .body(base.incoming.as_str())
                    .show();
            }
            return self.record(app, Activity { kind, reason: decision.reason, ..base });
        }
        let text = ai.signed(&decision.text);
        match api.post(channel, &text, thread.as_deref()).await {
            Ok(_) => {
                st.pilot.brakes.lock().unwrap().record(channel, now());
                self.record(app, Activity { kind: ActivityKind::Replied, reply: decision.text, reason: decision.reason, ..base });
            }
            Err(e) => self.record(app, Activity { kind: ActivityKind::Error, reason: e.to_string(), ..base }),
        }
    }
}
