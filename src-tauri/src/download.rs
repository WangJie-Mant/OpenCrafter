use reqwest::{blocking::Client, redirect::Policy, StatusCode};
use std::{io::Read, sync::LazyLock, time::Duration};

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
