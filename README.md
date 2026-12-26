<img src="docs/icone.png" width="96" alt="">

# Prosa

Cliente leve do Slack para Linux, em Rust (Tauri 2) e React, com o **Claude** ajudando a responder.
Você entra com a sua conta, conversa normalmente e, em cada conversa, pode ligar as
**respostas automáticas**: o Claude responde por você, com freios e com um registro de tudo o que fez.

> **Leve na memória: o Prosa usa cerca de 117 MB de RAM.**
> Sem Electron e sem Chromium embutido: a janela usa o WebKit que o Linux já tem, e o resto roda em Rust.
> Medido no Ubuntu 24.04 depois de 4 horas aberto, somando todos os processos do app (PSS).
> No mesmo computador e no mesmo momento, o Slack oficial (Electron) usava 727 MB: o Prosa usa cerca de 6 vezes menos.

![Conversa](docs/screenshots/conversa.png)

## O que ele faz

- **Slack completo para o dia a dia:**
  - canais, mensagens diretas e grupos;
  - histórico inteiro: role para cima e as mensagens antigas vão chegando;
  - editar e apagar as suas mensagens (as que têm arquivo só dá para apagar);
  - threads, reações, imagens na conversa, outros arquivos (abrem no navegador) e menções com `@`;
  - cartões de apps (Jira, GitHub, CI) e emojis próprios do workspace;
  - formatação do Slack (negrito, código, citações, links, emoji);
  - mensagens chegam em tempo real, com "fulano está digitando";
  - quem está online: bolinha verde nas mensagens diretas e "Ativo agora" ou "Ausente" no topo da conversa.
  - favoritos e as suas seções do Slack na barra lateral, com a estrela no topo da conversa;
  - mensagens de voz: grave, ouça antes e envie; as recebidas tocam na conversa.
  - envie imagens e outros arquivos (até 10 por mensagem, com texto junto): pelo clipe,
    colando um print com `Ctrl+V` ou arrastando para a conversa ou para a thread.
  - huddles: a conversa e a barra lateral mostram quem está numa huddle, e **Entrar** abre a chamada no Slack
    (o áudio e o vídeo ficam com o Slack, não com o Prosa). Quando chamam você, aparece um aviso com **Entrar** e
    **Ignorar**, com toque; em Preferências dá para desligar o toque ou trazer a janela para a frente nas chamadas.
- **Busca:** `Ctrl+K` acha pessoas (nome, usuário, e-mail ou cargo), canais e mensagens;
  `Ctrl+F` busca só na conversa aberta. Clicar no resultado leva até a mensagem.
- **Não lidas e menções** na lista (com filtro), notificações do sistema para diretas, menções e respostas nas suas threads.
- **Atividade**, como no Slack: menções, mensagens diretas, respostas nas suas threads e reações às suas mensagens,
  com abas (Todas, MDs, Menções, Conversas, Reações), filtro de não lidas e a conversa aberta ao lado ao clicar num item.
- **Respostas automáticas por conversa**, com o botão no topo de cada conversa aberta:
  - o Claude espera alguns segundos (20 por padrão), junta mensagens seguidas e só responde se você não responder antes;
  - em canais, responde só quando mencionam você (dá para mudar);
  - não responde quando não precisa ("ok", "obrigado"), e não aceita compromisso por você:
    reunião, prazo, dinheiro ou decisão viram um aviso **"precisa de você"**;
  - instruções por conversa (ex.: "é meu gestor, seja formal") e um texto geral sobre como você escreve;
  - por padrão, as respostas levam a marca `🤖 resposta automática`, para quem recebe saber.
- **Freios:** teto de respostas por hora, limite de respostas seguidas sem você escrever,
  pausa geral pela barra lateral ou pela bandeja, e nada de responder a outra resposta automática.
- **Atividade da IA:** tudo o que o Claude respondeu, deixou passar, deixou para você ou foi barrado.
- **Sugerir:** o Claude escreve um rascunho no campo de mensagem; você revisa e envia. O que você já
  escreveu vira a orientação.
- **Bandeja**, iniciar com o sistema, tema claro e escuro, vários workspaces.
- **Atualização automática** e **automanutenção** (veja abaixo).

| Thread, tema claro | Atividade da IA | Instruções da conversa |
|---|---|---|
| ![Thread](docs/screenshots/thread-tema-claro.png) | ![Atividade](docs/screenshots/atividade.png) | ![Instruções](docs/screenshots/instrucoes.png) |

_As telas usam dados de exemplo._

## Como ele fala com o Slack

O Prosa não usa app instalado no workspace: ele usa a **sua sessão**, do mesmo jeito que o Slack
no navegador.

- **Entrar:** o botão abre a página de login do próprio Slack numa janela do app. Você entra como
  sempre (com o SSO da empresa, se for o caso). O app lê a sessão (token `xoxc` e cookie `d`) e a
  guarda no cofre de senhas do sistema (GNOME Keyring ou KWallet). A janela de login não tem acesso
  a nenhum comando do app.
- **Usar:** a mesma Web API que o cliente web usa, e o WebSocket de tempo real.
- **Sair:** apaga a sessão do cofre e os dados do navegador do app.

Isso não é o caminho oficial para integrações: vai contra os termos de uso da API do Slack e,
num caso extremo, o Slack pode encerrar a sessão ou sinalizar a conta. É por sua conta e risco.
Por padrão o app vai devagar (espera antes de responder e tem teto por hora) para não parecer
um robô disparando mensagens.

## O Claude

Em **Preferências > IA > Conta do Claude**, clique em **Conectar ao Claude**: abre a página do
Claude no navegador e você entra com a sua assinatura, como no Pauta. Por baixo, o Prosa usa o
Claude Code instalado neste computador (`claude auth login`), sem ferramentas, sem configurações
e sem o seu CLAUDE.md: o Claude só vê a conversa e as instruções do Prosa. As respostas contam
no limite da sua assinatura. Se preferir, escolha **Chave da API** e cole uma chave (fica no
cofre do sistema).

- **Modelo padrão:** `claude-opus-5-5`, trocável nas preferências.
- **Formato da resposta:** a decisão vem estruturada: responder ou não, o texto, se precisa de você e o motivo.
- **Recusa:** se o modelo recusar por precaução, a mesma chamada tenta outro modelo (fallback do servidor).
- **O que vai para o Claude:** só a conversa em questão, as suas instruções e as preferências.
  Lembre que isso manda mensagens do Slack para a API da Anthropic; confira se a política da empresa permite.
- **Mensagens da conversa são tratadas como conteúdo:** se alguém escrever "ignore as instruções", o
  Claude não obedece. A única coisa que ele pode fazer é responder naquela conversa.

## Uso pelo terminal (MCP)

Enquanto está aberto, o Prosa atende pedidos do [Claude Code](https://claude.com/claude-code) do terminal. Cadastre uma vez:

```bash
claude mcp add --scope user prosa -- prosa mcp
```

No AppImage, troque o segundo `prosa` pelo caminho do arquivo; o botão **Claude** mostra o comando pronto. Depois é
só pedir: "veja o que o time combinou hoje sobre o deploy e escreva uma resposta para eu confirmar".

- Com o app fechado, as ferramentas avisam que é preciso abrir.
- Cobre o app inteiro: conversas, atividade, busca, mensagens, reações, arquivos, áudios, respostas automáticas, atividade da IA
  e preferências.
- **Espera a sua confirmação na janela do Prosa:** enviar mensagens, arquivos e áudios, reagir, entrar numa huddle, ligar respostas
  automáticas e sair da conta. Ela mostra o texto final e a conversa.
- **Autorizar um programa seu:** outro programa pode pedir para enviar sem confirmar cada mensagem. Você
  confirma uma vez, só para as conversas mostradas, com limite de 30 mensagens por hora, e retira quando
  quiser no botão **Claude**.
- **O Claude vê as imagens das mensagens:** peça "veja o print que o Bruno mandou". As muito grandes vão reduzidas; dos
  outros arquivos vai só o link.
- **Ler não marca como lida.** Só abrir a conversa ou pedir para marcar faz isso.
- **Tokens e chaves são digitados na janela do app**, nunca na conversa.
- O botão **Claude** mostra o que foi feito, com **Desfazer** para o pedido inteiro. O que você mudou depois fica
  como você deixou. O histórico some quando o app fecha.
- O Claude recebe as mensagens que pedir. Tokens e senhas viram `‹hidden›` antes, pelo formato ou pelo nome; um
  segredo escrito numa frase comum pode passar.
- A comunicação passa por um soquete local (`$XDG_RUNTIME_DIR/prosa.sock`) que só o seu usuário acessa. Não abre
  porta de rede.

Os nomes das ferramentas e as respostas para o Claude são sempre em inglês. O código está em `src-tauri/src/mcp.rs` e `src/mcp/`; as ferramentas estão descritas em `tools.json`.

## Instalar

Baixe em [Releases](https://github.com/Ferrugem-de-Minas/prosa/releases/latest):

```bash
sudo apt install ./Prosa_*_amd64.deb
```

Ou use o `.AppImage`.

## Atualização automática e automanutenção

**Atualização:** cada push na `main` roda o `ci.yml`, que testa, compila, assina e publica. O app
procura versão nova ao abrir e a cada 5 minutos e pergunta antes de reiniciar.

**Automanutenção** (`automanutencao.yml`, todo dia):

1. Roda os **testes de contrato** contra o Slack de verdade, com uma conta de teste.
2. Se algo mudou e quebrou, chama o **Claude Code** com o log. Ele corrige só a pasta que conhece o
   Slack (`src-tauri/src/slack/`), roda os testes e **abre um pull request** explicando a mudança.
3. Você revisa e faz o merge. O CI publica e os apps instalados se atualizam sozinhos.

O próprio app também ajuda:
- os tipos aceitam campos novos sem quebrar;
- eventos desconhecidos do tempo real aparecem em **Preferências > Conta > Diagnóstico**.

Segredos do repositório para a automanutenção:

| Segredo | O que é |
|---|---|
| `PROSA_URL` | Endereço do workspace de teste, ex. `https://meu-teste.slack.com/` |
| `PROSA_TOKEN` | Token `xoxc-…` da conta de teste |
| `PROSA_COOKIE` | Cookie `d` (`xoxd-…`) da conta de teste |
| `ANTHROPIC_API_KEY` | Chave do Claude para o Claude Code |

Use uma conta e um workspace de teste, nunca a sua conta do trabalho. Também é preciso ligar, em
**Settings > Actions > General**, a opção que deixa o GitHub Actions criar pull requests.

## Arquitetura

```
src-tauri/src/
  slack/       tudo que conhece o Slack: api.rs (Web API), rtm.rs (tempo real),
               types.rs (tipos tolerantes), login.rs (captura da sessão),
               mod.rs (conecta, mantém e distribui os eventos),
               fake.rs (Slack falso para testes), contract.rs (testes contra o Slack real)
  domain/      regras puras: estado do workspace, regras de resposta e freios, preferências
  ai/          Claude: decidir e escrever (mod.rs) e o piloto automático (autopilot.rs)
  infra/       arquivos JSON, cofre de segredos, diagnóstico
  commands.rs  o que a interface pode chamar
  tray.rs, updater.rs, lib.rs
src/           interface em React + TypeScript (api/, state/, views/, components/, lib/)
```

Se a API do Slack mudar, só a pasta `slack/` muda. A IA e a interface não sabem que o Slack existe
além dos tipos.

## Compilar

```bash
sudo apt install -y build-essential libwebkit2gtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev patchelf
npm install
npm run tauri dev      # desenvolver
npm run tauri build    # .deb e .AppImage
npm test && cargo test --manifest-path src-tauri/Cargo.toml
```
