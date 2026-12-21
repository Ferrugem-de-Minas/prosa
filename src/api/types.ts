// Espelho dos tipos que o backend em Rust serializa.

export type Kind = "channel" | "direct" | "group";

export interface Session {
  team_id: string;
  team_name: string;
  team_url: string;
  user_id: string;
  user_name: string;
}

export interface Connection {
  state: "signed_out" | "connecting" | "online" | "reconnecting";
  message: string;
}

export interface Overview {
  connection: Connection;
  session: Session | null;
  accounts: Session[];
  claude_ready: boolean;
  version: string;
}

export interface ConversationView {
  id: string;
  name: string;
  kind: Kind;
  is_private: boolean;
  topic: string;
  user: string;
  unread: number;
  mentions: number;
  last_ts: string;
  auto: boolean;
}

export interface UserView {
  id: string;
  name: string;
  title: string;
  avatar: string;
  is_bot: boolean;
  deleted: boolean;
  real_name: string;
  handle: string;
  email: string;
}

export interface Reaction {
  name: string;
  count: number;
  users: string[];
}

export interface SlackFile {
  id: string;
  name: string;
  title: string;
  mimetype: string;
  permalink: string;
  thumb_360: string;
  thumb_360_w: number;
  thumb_360_h: number;
  url_private: string;
  subtype: string;
}

export interface Attachment {
  pretext: string;
  title: string;
  title_link: string;
  text: string;
  color: string;
}

export interface Message {
  ts: string;
  user: string;
  bot_id: string;
  username: string;
  text: string;
  subtype: string;
  thread_ts: string;
  reply_count: number;
  edited: { ts: string } | null;
  files: SlackFile[];
  reactions: Reaction[];
  attachments: Attachment[];
  block_text: string;
}

export interface HistoryPage {
  messages: Message[];
  has_more: boolean;
}

/** Grupo de usuários: o @ que chama várias pessoas de uma vez. */
export interface Group {
  id: string;
  name: string;
  handle: string;
}

export interface Section {
  name: string;
  stars: boolean;
  channels: string[];
}

export interface Hit {
  channel: string;
  channel_name: string;
  ts: string;
  thread_ts: string;
  user: string;
  username: string;
  text: string;
  permalink: string;
}

export interface HitPage {
  hits: Hit[];
  page: number;
  pages: number;
}

/** Arquivo a enviar: os bytes em base64 (da tela) ou o caminho no disco (do terminal). */
export interface OutgoingFile {
  name?: string;
  data?: string;
  path?: string;
}

export interface Recording {
  url: string;
  seconds: number;
  silent: boolean;
}

export interface AutoRule {
  enabled: boolean;
  instructions: string;
}

export type ActivityKind = "replied" | "skipped" | "needs_you" | "blocked" | "error";

export interface Activity {
  at: number;
  conversation: string;
  conversation_name: string;
  kind: ActivityKind;
  incoming: string;
  reply: string;
  reason: string;
}

export type InboxKind = "direct" | "mention" | "thread_reply" | "reaction";

/** Um item da atividade do Slack: menção, direta, resposta na sua thread ou reação. */
export interface InboxItem {
  id: string;
  kind: InboxKind;
  channel: string;
  ts: string;
  thread_ts: string;
  user: string;
  username: string;
  text: string;
  reaction: string;
  at: number;
  read: boolean;
}

export type Engine = "subscription" | "api";

export interface ClaudeStatus {
  installed: boolean;
  logged_in: boolean;
  method: string;
  email: string;
}

export interface AiSettings {
  engine: Engine;
  model: string;
  paused: boolean;
  persona: string;
  signature_on: boolean;
  signature: string;
  delay_secs: number;
  max_per_hour: number;
  max_in_a_row: number;
  channels_only_mentions: boolean;
}

export interface Settings {
  close_to_tray: boolean;
  start_minimized: boolean;
  notifications: boolean;
  ai: AiSettings;
}

export interface SettingsView extends Settings {
  launch_at_login: boolean;
  has_claude_key: boolean;
}

export interface Diagnostics {
  unknown_events: Record<string, number>;
}
