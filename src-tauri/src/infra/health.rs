//! Diagnóstico para a automanutenção: eventos que o app não conhece e erros de formato
//! da API. Se o Slack mudar algo, aparece aqui antes de virar problema.

use serde::Serialize;
use std::collections::BTreeMap;
use std::sync::Mutex;

#[derive(Default)]
pub struct Health {
    unknown: Mutex<BTreeMap<String, u32>>,
}

#[derive(Serialize)]
pub struct Report {
    pub unknown_events: BTreeMap<String, u32>,
}

impl Health {
    pub fn unknown_event(&self, kind: &str) {
        *self.unknown.lock().unwrap().entry(kind.chars().take(60).collect()).or_default() += 1;
    }

    pub fn report(&self) -> Report {
        Report { unknown_events: self.unknown.lock().unwrap().clone() }
    }
}
