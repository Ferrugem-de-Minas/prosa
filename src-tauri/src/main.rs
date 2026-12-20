// Evita abrir um console extra no Windows em release (inofensivo no Linux).
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use prosa_lib::Launch;

fn main() {
    match prosa_lib::launch(std::env::args().skip(1)) {
        // `prosa mcp`: o servidor MCP do terminal, no lugar da janela.
        Launch::Mcp => prosa_lib::mcp::stdio(),
        Launch::App => prosa_lib::run(),
        Launch::Unknown(cmd) => {
            eprintln!("prosa: unknown command '{cmd}'. Update Prosa, or run it without arguments to open the app.");
            std::process::exit(2);
        }
    }
}
