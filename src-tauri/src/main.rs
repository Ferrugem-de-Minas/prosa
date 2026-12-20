// Evita abrir um console extra no Windows em release (inofensivo no Linux).
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    // `prosa mcp`: o servidor MCP do terminal, no lugar da janela.
    if std::env::args().nth(1).as_deref() == Some("mcp") {
        return prosa_lib::mcp::stdio();
    }
    prosa_lib::run()
}
