//! Grava o microfone com o gravador do sistema (PulseAudio/PipeWire ou ALSA) e devolve um WAV.
//! Não passa pelo navegador embutido: no Linux ele não libera o microfone.

use std::process::Stdio;
use std::sync::Mutex;
use tokio::io::AsyncReadExt;
use tokio::process::{Child, Command};
use tokio::sync::oneshot;
use tokio::task::JoinHandle;

const RATE: u32 = 24_000;
/// Cinco minutos: depois disso a gravação para sozinha.
const MAX_BYTES: usize = RATE as usize * 2 * 300;

#[derive(Clone)]
pub struct Clip {
    pub wav: Vec<u8>,
    pub seconds: f32,
    /// Pico de volume, de 0 a 1. Perto de zero, o microfone não captou nada.
    pub peak: f32,
}

struct Active {
    stop: oneshot::Sender<()>,
    task: JoinHandle<Result<Vec<u8>, String>>,
}

#[derive(Default)]
pub struct Recorder {
    active: Mutex<Option<Active>>,
    clip: Mutex<Option<Clip>>,
}

pub enum Progress {
    Level(f32),
    /// Parou sem ninguém pedir: chegou no limite ou o gravador falhou.
    Ended,
}

impl Recorder {
    pub fn start(&self, on: impl Fn(Progress) + Send + 'static) -> Result<(), String> {
        self.cancel();
        let child = spawn_recorder()?;
        self.run(child, on);
        Ok(())
    }

    fn run(&self, child: Child, on: impl Fn(Progress) + Send + 'static) {
        let (stop, stopped) = oneshot::channel();
        let task = tokio::spawn(capture(child, stopped, on));
        *self.active.lock().unwrap() = Some(Active { stop, task });
    }

    /// Encerra e guarda a gravação até ela ser enviada ou descartada.
    pub async fn stop(&self) -> Result<Clip, String> {
        let active = self.active.lock().unwrap().take().ok_or("Nenhuma gravação em andamento.")?;
        let _ = active.stop.send(());
        let mut pcm = active.task.await.map_err(|e| e.to_string())??;
        pcm.truncate(pcm.len() & !1);
        if pcm.len() < RATE as usize / 2 {
            return Err("A gravação ficou curta demais.".into());
        }
        let clip = Clip { seconds: pcm.len() as f32 / (RATE * 2) as f32, peak: peak(&pcm), wav: wav(&pcm) };
        *self.clip.lock().unwrap() = Some(clip.clone());
        Ok(clip)
    }

    pub fn clip(&self) -> Option<Clip> {
        self.clip.lock().unwrap().clone()
    }

    pub fn cancel(&self) {
        // Abortar a tarefa solta o processo, que tem kill_on_drop.
        if let Some(a) = self.active.lock().unwrap().take() {
            a.task.abort();
        }
        *self.clip.lock().unwrap() = None;
    }
}

fn spawn_recorder() -> Result<Child, String> {
    let rate = RATE.to_string();
    let options: [(&str, Vec<&str>); 2] = [
        ("parecord", vec!["--raw", "--format=s16le", "--channels=1", "--rate=24000", "--latency-msec=60"]),
        ("arecord", vec!["-q", "-t", "raw", "-f", "S16_LE", "-c", "1", "-r", &rate]),
    ];
    for (program, args) in options {
        match piped(Command::new(program).args(args)).spawn() {
            Ok(c) => return Ok(c),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => continue,
            Err(e) => return Err(format!("Não consegui gravar: {e}")),
        }
    }
    Err("Falta o gravador de áudio do sistema. Instale com: sudo apt install alsa-utils".into())
}

fn piped(c: &mut Command) -> &mut Command {
    c.stdin(Stdio::null()).stdout(Stdio::piped()).stderr(Stdio::piped()).kill_on_drop(true)
}

async fn capture(mut child: Child, mut stop: oneshot::Receiver<()>, on: impl Fn(Progress)) -> Result<Vec<u8>, String> {
    let mut out = child.stdout.take().ok_or("gravador sem saída")?;
    let mut err = child.stderr.take().ok_or("gravador sem saída de erro")?;
    let mut pcm = Vec::new();
    let mut buf = vec![0u8; 4800]; // 100 ms
    loop {
        let n = tokio::select! {
            biased;
            _ = &mut stop => {
                let _ = child.kill().await;
                return Ok(pcm);
            }
            n = out.read(&mut buf) => n.unwrap_or(0),
        };
        if n == 0 {
            on(Progress::Ended);
            let mut why = String::new();
            let _ = err.read_to_string(&mut why).await;
            let why = why.trim().lines().last().unwrap_or("o gravador parou sozinho").to_string();
            return Err(format!("O microfone não respondeu: {why}"));
        }
        pcm.extend_from_slice(&buf[..n]);
        on(Progress::Level(peak(&buf[..n])));
        if pcm.len() >= MAX_BYTES {
            let _ = child.kill().await;
            on(Progress::Ended);
            return Ok(pcm);
        }
    }
}

fn peak(pcm: &[u8]) -> f32 {
    let top = pcm.chunks_exact(2).map(|b| i16::from_le_bytes([b[0], b[1]]).unsigned_abs()).max().unwrap_or(0);
    f32::from(top) / 32768.0
}

fn wav(pcm: &[u8]) -> Vec<u8> {
    let len = pcm.len() as u32;
    let mut w = Vec::with_capacity(44 + pcm.len());
    w.extend_from_slice(b"RIFF");
    w.extend_from_slice(&(36 + len).to_le_bytes());
    w.extend_from_slice(b"WAVEfmt ");
    w.extend_from_slice(&16u32.to_le_bytes());
    w.extend_from_slice(&1u16.to_le_bytes()); // PCM
    w.extend_from_slice(&1u16.to_le_bytes()); // mono
    w.extend_from_slice(&RATE.to_le_bytes());
    w.extend_from_slice(&(RATE * 2).to_le_bytes());
    w.extend_from_slice(&2u16.to_le_bytes());
    w.extend_from_slice(&16u16.to_le_bytes());
    w.extend_from_slice(b"data");
    w.extend_from_slice(&len.to_le_bytes());
    w.extend_from_slice(pcm);
    w
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::sync::mpsc;

    fn fake(script: &str) -> Child {
        piped(Command::new("sh").args(["-c", script])).spawn().unwrap()
    }

    #[tokio::test]
    async fn grava_para_e_monta_o_wav() {
        let r = Recorder::default();
        let (tx, mut rx) = mpsc::unbounded_channel();
        // Um segundo de som constante (0x2020) e o "microfone" continua aberto.
        r.run(fake("head -c 48000 /dev/zero | tr '\\0' ' '; exec sleep 30"), move |p| {
            if let Progress::Level(l) = p {
                let _ = tx.send(l);
            }
        });
        tokio::time::sleep(std::time::Duration::from_millis(50)).await;
        while r.active.lock().unwrap().as_ref().is_some_and(|a| !a.task.is_finished()) {
            assert!(rx.recv().await.unwrap() > 0.2);
            if rx.is_empty() {
                tokio::time::sleep(std::time::Duration::from_millis(300)).await;
                if rx.is_empty() {
                    break;
                }
            }
        }
        let c = r.stop().await.unwrap();
        assert_eq!((c.seconds, c.wav.len()), (1.0, 48044));
        assert_eq!((&c.wav[..4], &c.wav[36..40]), (&b"RIFF"[..], &b"data"[..]));
        assert!(r.clip().is_some());
        r.cancel();
        assert!(r.clip().is_none());
    }

    #[tokio::test]
    async fn microfone_com_defeito_explica() {
        let r = Recorder::default();
        let (tx, mut rx) = mpsc::unbounded_channel();
        r.run(fake("echo 'device busy' >&2"), move |p| {
            let _ = tx.send(matches!(p, Progress::Ended));
        });
        assert_eq!(rx.recv().await, Some(true));
        assert!(r.stop().await.err().unwrap().contains("device busy"));
        assert!(r.stop().await.is_err(), "sem gravação, parar é erro");
    }
}
