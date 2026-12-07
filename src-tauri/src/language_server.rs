use crate::{platform, source_dir, Workspace, COURSE_TOOLS};
use serde::Serialize;
use std::{
    collections::HashMap,
    io::{self, BufRead, BufReader, BufWriter, Read, Write},
    process::{Child, Stdio},
    sync::{mpsc, Arc, Mutex},
};
use tauri::{ipc::Channel, Manager, Url};
use uuid::Uuid;

const MAX_MESSAGE_BYTES: usize = 16 * 1024 * 1024;
const MAX_HEADER_BYTES: u64 = 8192;

const LAUNCH: &str = r#"
cd -- "$1" || exit 1
course_path "$2"
course_activate "$2" "$3" || exit 1
shift 3
server=$(find_course_server "$1") || exit 127
shift
exec "$server" "$@"
"#;

#[derive(Default)]
pub(crate) struct LanguageServers(Mutex<HashMap<String, Arc<Server>>>);

impl LanguageServers {
    pub(crate) fn stop_all(&self) {
        let servers = self
            .0
            .lock()
            .map(|mut servers| std::mem::take(&mut *servers));
        if let Ok(servers) = servers {
            for server in servers.values() {
                server.stop();
            }
        }
    }
}

struct Server {
    process: Mutex<Child>,
    input: Mutex<Option<mpsc::Sender<Vec<String>>>>,
}

impl Server {
    fn enqueue(&self, messages: Vec<String>) -> Result<(), String> {
        let sender = self
            .input
            .lock()
            .map_err(|_| "Language server input unavailable.")?
            .clone()
            .ok_or("The language server has stopped.")?;
        sender
            .send(messages)
            .map_err(|_| "Could not send a language server message: pipe closed.".into())
    }

    fn stop(&self) {
        if let Ok(mut input) = self.input.lock() {
            input.take();
        }
        if let Ok(mut process) = self.process.lock() {
            let _ = process.kill();
            let _ = process.wait();
        }
    }
}

fn write_framed_messages(writer: &mut impl Write, messages: &[String]) -> io::Result<()> {
    for message in messages {
        write!(writer, "Content-Length: {}\r\n\r\n", message.len())?;
        writer.write_all(message.as_bytes())?;
    }
    Ok(())
}

fn run_writer(mut writer: impl Write, rx: mpsc::Receiver<Vec<String>>) {
    while let Ok(batch) = rx.recv() {
        if write_framed_messages(&mut writer, &batch).is_err() {
            break;
        }
        while let Ok(next_batch) = rx.try_recv() {
            if write_framed_messages(&mut writer, &next_batch).is_err() {
                return;
            }
        }
        if writer.flush().is_err() {
            break;
        }
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase", tag = "type", content = "data")]
pub(crate) enum ServerEvent {
    Message(String),
    Closed,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Connection {
    id: String,
    root_uri: Url,
    source_uri: Url,
}

fn read_message(reader: &mut impl BufRead) -> io::Result<Option<String>> {
    let invalid = || {
        io::Error::new(
            io::ErrorKind::InvalidData,
            "Invalid language server message",
        )
    };
    let mut length = None;
    let mut line = String::new();
    let mut headers = reader.take(MAX_HEADER_BYTES);
    loop {
        line.clear();
        if headers.read_line(&mut line)? == 0 {
            return if headers.limit() == MAX_HEADER_BYTES {
                Ok(None)
            } else {
                Err(invalid())
            };
        }
        if line == "\r\n" {
            break;
        }
        let (name, value) = line.split_once(':').ok_or_else(invalid)?;
        if name.eq_ignore_ascii_case("Content-Length") {
            length = value.trim().parse::<usize>().ok();
        }
    }
    let length = length
        .filter(|len| (1..=MAX_MESSAGE_BYTES).contains(len))
        .ok_or_else(invalid)?;
    let mut bytes = vec![0; length];
    reader.read_exact(&mut bytes)?;
    String::from_utf8(bytes).map(Some).map_err(|_| invalid())
}

fn file_uri(path: &str) -> Result<Url, String> {
    let path = path
        .strip_prefix('/')
        .ok_or("Expected an absolute language server path.")?;
    let mut uri = Url::parse("file:///").expect("valid file URI");
    uri.path_segments_mut()
        .expect("file URI accepts path segments")
        .pop_if_empty()
        .extend(path.trim_end_matches('/').split('/'))
        .push("");
    Ok(uri)
}

#[tauri::command]
pub(crate) async fn start_language_server(
    app: tauri::AppHandle,
    profile: String,
    events: Channel<ServerEvent>,
) -> Result<Connection, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let workspace = app.state::<Workspace>();
        let root = workspace.root()?;
        let profile = workspace.profile_at(&root, &profile)?;
        let toolchain = crate::toolchains::for_language(&profile.language.id)?;
        let directory = profile.directory(&root);
        source_dir(&root, &profile)?;
        let (mut command, shell_root) = platform::shell(&root)?;
        let relative = platform::checkout_path(&root, &directory)?;
        let shell_root = shell_root
            .to_str()
            .ok_or("Language server paths must use UTF-8.")?;
        let shell_path = format!("{}/{}", shell_root.trim_end_matches('/'), relative);
        let root_uri = file_uri(&shell_path)?;
        let source_uri = match profile.language.entry.rsplit_once('/') {
            Some((parent, _)) => file_uri(&format!("{shell_path}/{parent}"))?,
            None => root_uri.clone(),
        };
        let mut process = command
            .args([
                "-c",
                &format!("{COURSE_TOOLS}\n{LAUNCH}"),
                "autocrafter-lsp",
                &shell_path,
                shell_root,
                &profile.language.id,
            ])
            .args(&toolchain.server)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|error| format!("Could not launch {}: {error}", toolchain.server[0]))?;
        let stdout = process.stdout.take().expect("stdout is piped");
        let stdin = process.stdin.take().expect("stdin is piped");
        let (tx, rx) = mpsc::channel::<Vec<String>>();
        std::thread::spawn(move || {
            run_writer(BufWriter::new(stdin), rx);
        });
        let server = Arc::new(Server {
            process: Mutex::new(process),
            input: Mutex::new(Some(tx)),
        });
        let id = Uuid::new_v4().to_string();
        app.state::<LanguageServers>()
            .0
            .lock()
            .map_err(|_| "Language server state unavailable.")?
            .insert(id.clone(), server.clone());
        let reader_id = id.clone();
        std::thread::spawn(move || {
            let mut reader = BufReader::new(stdout);
            while let Ok(Some(message)) = read_message(&mut reader) {
                if events.send(ServerEvent::Message(message)).is_err() {
                    break;
                }
            }
            let _ = events.send(ServerEvent::Closed);
            server.stop();
            if let Ok(mut servers) = app.state::<LanguageServers>().0.lock() {
                servers.remove(&reader_id);
            }
        });
        Ok(Connection {
            id,
            root_uri,
            source_uri,
        })
    })
    .await
    .map_err(|error| error.to_string())?
}

fn validate_messages(messages: &[String]) -> Result<(), String> {
    if messages.is_empty() {
        return Err("Invalid language server message batch.".into());
    }
    let mut total = 0usize;
    for message in messages {
        if message.is_empty() || message.len() > MAX_MESSAGE_BYTES {
            return Err("Invalid language server message size.".into());
        }
        total = total
            .checked_add(message.len())
            .filter(|len| *len <= MAX_MESSAGE_BYTES)
            .ok_or("Invalid language server message size.")?;
    }
    Ok(())
}

fn enqueue_language_messages(
    app: &tauri::AppHandle,
    id: &str,
    messages: Vec<String>,
) -> Result<(), String> {
    validate_messages(&messages)?;
    let server = app
        .state::<LanguageServers>()
        .0
        .lock()
        .map_err(|_| "Language server state unavailable.")?
        .get(id)
        .cloned()
        .ok_or("The language server has stopped.")?;
    server.enqueue(messages)
}

#[tauri::command]
pub(crate) fn send_language_message(
    app: tauri::AppHandle,
    id: String,
    message: String,
) -> Result<(), String> {
    enqueue_language_messages(&app, &id, vec![message])
}

#[tauri::command]
pub(crate) fn send_language_messages(
    app: tauri::AppHandle,
    id: String,
    messages: Vec<String>,
) -> Result<(), String> {
    enqueue_language_messages(&app, &id, messages)
}

#[tauri::command]
pub(crate) async fn stop_language_server(app: tauri::AppHandle, id: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let server = app
            .state::<LanguageServers>()
            .0
            .lock()
            .map_err(|_| "Language server state unavailable.")?
            .remove(&id);
        if let Some(server) = server {
            server.stop();
        }
        Ok(())
    })
    .await
    .map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_adjacent_utf8_lsp_messages_and_rejects_invalid_frames() {
        let body = r#"{"label":"连接"}"#;
        let frame = format!("Content-Length: {}\r\n\r\n{body}", body.len());
        let both = frame.repeat(2);
        let mut stream = both.as_bytes();
        assert_eq!(read_message(&mut stream).unwrap().as_deref(), Some(body));
        assert_eq!(read_message(&mut stream).unwrap().as_deref(), Some(body));
        assert!(read_message(&mut stream).unwrap().is_none());
        assert!(read_message(&mut &b"Content-Length: 50000000\r\n\r\n"[..]).is_err());
    }

    #[test]
    fn encodes_file_uris_based_on_the_server_filesystem() {
        assert_eq!(
            file_uri("/mnt/c/My Workspace/100% ready#")
                .unwrap()
                .as_str(),
            "file:///mnt/c/My%20Workspace/100%25%20ready%23/"
        );
        assert!(file_uri("relative").is_err());
    }

    #[test]
    fn writes_batched_lsp_messages_in_fifo_order() {
        let (tx, rx) = mpsc::channel();
        tx.send(vec![r#"{"id":1}"#.into(), r#"{"id":2,"t":"中文"}"#.into()])
            .unwrap();
        tx.send(vec![r#"{"id":3}"#.into()]).unwrap();
        drop(tx);
        let mut out = Vec::new();
        run_writer(&mut out, rx);
        let mut stream = out.as_slice();
        assert_eq!(
            read_message(&mut stream).unwrap().as_deref(),
            Some(r#"{"id":1}"#)
        );
        assert_eq!(
            read_message(&mut stream).unwrap().as_deref(),
            Some(r#"{"id":2,"t":"中文"}"#)
        );
        assert_eq!(
            read_message(&mut stream).unwrap().as_deref(),
            Some(r#"{"id":3}"#)
        );
        assert!(read_message(&mut stream).unwrap().is_none());
    }

    #[test]
    fn rejects_empty_or_oversized_message_batches() {
        assert!(validate_messages(&[]).is_err());
        assert!(validate_messages(&[String::new()]).is_err());
        assert!(validate_messages(&["{}".into()]).is_ok());
    }
}
