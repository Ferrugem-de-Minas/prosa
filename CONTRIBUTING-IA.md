# Regras para a IA de automanutenção

Este arquivo orienta o Claude Code quando o workflow `automanutencao` encontra uma quebra.

- Tudo o que conhece o Slack fica em `src-tauri/src/slack/`:
  - `api.rs`: a Web API, chamada com token `xoxc` + cookie `d`;
  - `rtm.rs`: o WebSocket de tempo real e a tradução dos eventos;
  - `types.rs`: os tipos, tolerantes a campos novos;
  - `login.rs`: a captura da sessão.
- Os tipos usam `#[serde(default)]` de propósito: campo novo não quebra, campo que some vira vazio.
  Ao corrigir, mantenha isso.
- Evento novo do tempo real que não importa vai para a lista de ignorados em `rtm::parse`;
  evento que importa vira variante de `RtmEvent` e é tratado em `slack/mod.rs`.
- Nunca grave token, cookie ou chave em arquivo, log ou commit.
- Os testes `slack::fake` simulam o Slack localmente; atualize-os junto quando o formato mudar.
- Commits e PRs em inglês, curtos e claros (veja [CLAUDE.md](CLAUDE.md)).
