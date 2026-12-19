fn main() {
    // Declara os comandos do app para que só a janela principal (via capabilities) possa chamá-los.
    // A janela de login mostra o site do Slack e não recebe nenhum.
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(tauri_build::AppManifest::new().commands(&[
        "overview",
        "login_open",
        "login_manual",
        "switch_account",
        "reconnect",
        "logout",
        "list_conversations",
        "list_users",
        "open_conversation",
        "close_conversation",
        "thread",
        "older_messages",
        "mark_read",
        "list_emoji",
        "file_image",
        "send_message",
        "react",
        "get_rule",
        "set_rule",
        "suggest_reply",
        "activity",
        "get_settings",
        "save_settings",
        "set_paused",
        "set_claude_key",
        "diagnostics",
        "claude_status",
        "claude_login_start",
        "claude_login_code",
    ])))
    .expect("falha no build do Tauri");
}
