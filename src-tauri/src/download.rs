use reqwest::{blocking::Client, redirect::Policy, StatusCode};
use serde::Serialize;
use std::{
    io::Read,
    process::Command,
    sync::LazyLock,
    time::{Duration, Instant},
};

const CONNECTIVITY_HTTPS_URL: &str =
    "https://github.com/codecrafters-io/build-your-own-redis.git/info/refs?service=git-upload-pack";
const CONNECTIVITY_SSH_REPO: &str = "git@github.com:codecrafters-io/build-your-own-redis.git";

static CLIENT: LazyLock<Result<Client, reqwest::Error>> = LazyLock::new(|| {
    Client::builder()
        .https_only(true)
        .user_agent("AutoCrafter")
        .connect_timeout(Duration::from_secs(8))
        .redirect(Policy::none())
        .build()
});

pub(crate) fn get(url: &str, timeout: Duration, max_bytes: u64) -> Result<Option<Vec<u8>>, String> {
    let client = CLIENT.as_ref().map_err(|error| error.to_string())?;
    let response = client
        .get(url)
        .timeout(timeout)
        .send()
        .map_err(|error| error.to_string())?;
    match response.status() {
        StatusCode::NOT_FOUND => return Ok(None),
        StatusCode::OK => {}
        status => return Err(format!("HTTP {} from {url}.", status.as_u16())),
    }
    let mut bytes = Vec::new();
    response
        .take(max_bytes + 1)
        .read_to_end(&mut bytes)
        .map_err(|error| format!("Could not download {url}: {error}"))?;
    if bytes.len() as u64 > max_bytes {
        return Err(format!("The download from {url} exceeded the size limit."));
    }
    Ok(Some(bytes))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ConnectivityResult {
    ok: bool,
    method: String,
    latency_ms: u64,
    detail: String,
}

fn first_detail(stderr: &[u8], stdout: &[u8]) -> String {
    let text = String::from_utf8_lossy(if stderr.is_empty() { stdout } else { stderr });
    text.lines()
        .map(str::trim)
        .find(|line| !line.is_empty())
        .unwrap_or("Connection failed.")
        .chars()
        .take(180)
        .collect()
}

fn probe_https() -> ConnectivityResult {
    let started = Instant::now();
    let result = CLIENT
        .as_ref()
        .map_err(|error| error.to_string())
        .and_then(|client| {
            client
                .get(CONNECTIVITY_HTTPS_URL)
                .timeout(Duration::from_secs(8))
                .send()
                .map_err(|error| error.to_string())
        });
    let latency_ms = started.elapsed().as_millis() as u64;
    match result {
        Ok(response) if response.status().is_success() => ConnectivityResult {
            ok: true,
            method: "https".into(),
            latency_ms,
            detail: format!("HTTP {}", response.status().as_u16()),
        },
        Ok(response) => ConnectivityResult {
            ok: false,
            method: "https".into(),
            latency_ms,
            detail: format!("HTTP {}", response.status().as_u16()),
        },
        Err(error) => ConnectivityResult {
            ok: false,
            method: "https".into(),
            latency_ms,
            detail: error,
        },
    }
}

fn probe_ssh() -> ConnectivityResult {
    let started = Instant::now();
    let mut command = Command::new("git");
    command
        .args(["ls-remote", "--exit-code", CONNECTIVITY_SSH_REPO, "HEAD"])
        .env("GIT_TERMINAL_PROMPT", "0");
    if std::env::var_os("GIT_SSH_COMMAND").is_none() {
        command.env(
            "GIT_SSH_COMMAND",
            "ssh -o BatchMode=yes -o ConnectTimeout=8",
        );
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    let output = command.output();
    let latency_ms = started.elapsed().as_millis() as u64;
    match output {
        Ok(output) if output.status.success() => ConnectivityResult {
            ok: true,
            method: "ssh".into(),
            latency_ms,
            detail: "GitHub SSH".into(),
        },
        Ok(output) => ConnectivityResult {
            ok: false,
            method: "ssh".into(),
            latency_ms,
            detail: first_detail(&output.stderr, &output.stdout),
        },
        Err(error) => ConnectivityResult {
            ok: false,
            method: "ssh".into(),
            latency_ms,
            detail: error.to_string(),
        },
    }
}

#[tauri::command]
pub(crate) async fn test_download_connectivity(
    method: String,
) -> Result<ConnectivityResult, String> {
    tauri::async_runtime::spawn_blocking(move || match method.as_str() {
        "ssh" => Ok(probe_ssh()),
        "https" => Ok(probe_https()),
        _ => Err("Unsupported download method.".into()),
    })
    .await
    .map_err(|error| error.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extracts_first_non_empty_error_line() {
        assert_eq!(
            first_detail(
                b"\n  Permission denied (publickey).\nfatal: Could not read from remote repository.\n",
                b""
            ),
            "Permission denied (publickey)."
        );
        assert_eq!(first_detail(b"", b""), "Connection failed.");
    }
}
