import { invoke } from "@tauri-apps/api/core";
import type {
  Activity,
  ClaudeStatus,
  AutoRule,
  ConversationView,
  Diagnostics,
  Message,
  Overview,
  Session,
  Settings,
  SettingsView,
  UserView,
} from "./types";

export function errorText(e: unknown): string {
  if (typeof e === "string") return e;
  if (e instanceof Error) return e.message;
  return String(e);
}

export const api = {
  overview: () => invoke<Overview>("overview"),
  loginOpen: () => invoke<void>("login_open"),
  loginManual: (token: string, cookie: string) => invoke<Session>("login_manual", { token, cookie }),
  switchAccount: (team: string) => invoke<void>("switch_account", { team }),
  reconnect: () => invoke<void>("reconnect"),
  logout: () => invoke<void>("logout"),
  conversations: () => invoke<ConversationView[]>("list_conversations"),
  users: () => invoke<UserView[]>("list_users"),
  open: (id: string) => invoke<Message[]>("open_conversation", { id }),
  close: () => invoke<void>("close_conversation"),
  thread: (id: string, ts: string) => invoke<Message[]>("thread", { id, ts }),
  send: (id: string, text: string, threadTs?: string) => invoke<Message>("send_message", { id, text, threadTs }),
  react: (id: string, ts: string, name: string) => invoke<void>("react", { id, ts, name }),
  getRule: (id: string) => invoke<AutoRule>("get_rule", { id }),
  setRule: (id: string, rule: AutoRule) => invoke<void>("set_rule", { id, rule }),
  suggest: (id: string, hint: string, threadTs?: string) => invoke<string>("suggest_reply", { id, hint, threadTs }),
  activity: () => invoke<Activity[]>("activity"),
  settings: () => invoke<SettingsView>("get_settings"),
  saveSettings: (settings: Settings, launchAtLogin: boolean) => invoke<void>("save_settings", { settings, launchAtLogin }),
  setPaused: (paused: boolean) => invoke<void>("set_paused", { paused }),
  setClaudeKey: (key: string) => invoke<void>("set_claude_key", { key }),
  diagnostics: () => invoke<Diagnostics>("diagnostics"),
  claudeStatus: () => invoke<ClaudeStatus>("claude_status"),
  claudeLoginStart: () => invoke<string>("claude_login_start"),
  claudeLoginCode: (code: string) => invoke<void>("claude_login_code", { code }),
};
