use reqwest::{blocking::Client, redirect::Policy, StatusCode};
use serde::{de::DeserializeOwned, Deserialize};
use sha2::{Digest, Sha256};
use std::{
    collections::HashMap,
    fs::{self, File},
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::LazyLock,
    time::Duration,
};
use tauri::Url;

const OPEN_VSX: &str = "https://open-vsx.org/";
const ARCHIVE: &str = "support.vsix";
const CHECKSUM: &str = "support.sha256";
const MAX_VSIX: u64 = 160 * 1024 * 1024;

static CLIENT: LazyLock<Result<Client, reqwest::Error>> = LazyLock::new(|| {
    Client::builder()
        .user_agent("OpenCrafter")
        .https_only(true)
        .connect_timeout(Duration::from_secs(8))
        .redirect(Policy::custom(|attempt| {
            if attempt.previous().len() < 4 && allowed_url(attempt.url()) {
                attempt.follow()
            } else {
                attempt.error("Unsupported VSIX download redirect")
            }
        }))
        .build()
});

fn allowed_url(url: &Url) -> bool {
    url.scheme() == "https"
        && url.username().is_empty()
        && url.password().is_none()
        && url.port().is_none()
        && matches!(
            url.host_str(),
            Some(
                "open-vsx.org"
                    | "openvsx.eclipsecontent.org"
                    | "api.github.com"
                    | "github.com"
                    | "release-assets.githubusercontent.com"
                    | "objects.githubusercontent.com"
            )
        )
}

fn get(url: &Url) -> Result<Option<reqwest::blocking::Response>, String> {
    if !allowed_url(url) {
        return Err("Unsupported VSIX download URL.".into());
    }
    let client = CLIENT.as_ref().map_err(|error| error.to_string())?;
    let response = client
        .get(url.clone())
        .timeout(Duration::from_secs(180))
        .send()
        .map_err(|error| error.to_string())?;
    match response.status() {
        StatusCode::OK => Ok(Some(response)),
        StatusCode::NOT_FOUND => Ok(None),
        status => Err(format!(
            "HTTP {} from {}.",
            status.as_u16(),
            url.host_str().unwrap_or_default()
        )),
    }
}

fn small_download(url: &Url, limit: u64) -> Result<Option<Vec<u8>>, String> {
    let Some(response) = get(url)? else {
        return Ok(None);
    };
    let mut bytes = Vec::new();
    response
        .take(limit + 1)
        .read_to_end(&mut bytes)
        .map_err(|error| error.to_string())?;
    if bytes.len() as u64 > limit {
        return Err("Extension metadata exceeded the size limit.".into());
    }
    Ok(Some(bytes))
}

fn metadata<T: DeserializeOwned>(url: &Url) -> Result<Option<T>, String> {
    small_download(url, 2 * 1024 * 1024)?
        .map(|bytes| serde_json::from_slice(&bytes).map_err(|error| error.to_string()))
        .transpose()
}

struct Asset {
    url: Url,
    sha256: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct OpenVsxRelease {
    namespace: String,
    name: String,
    target_platform: String,
    #[serde(default)]
    verified: bool,
    files: HashMap<String, Url>,
}

fn platform() -> &'static str {
    match (std::env::consts::OS, std::env::consts::ARCH) {
        ("macos", "aarch64") => "darwin-arm64",
        ("macos", "x86_64") => "darwin-x64",
        ("linux", "aarch64") => "linux-arm64",
        ("linux", "x86_64") => "linux-x64",
        ("windows", "aarch64") => "win32-arm64",
        ("windows", "x86_64") => "win32-x64",
        _ => "universal",
    }
}

fn checksum(text: &str) -> Result<String, String> {
    let text = text.trim();
    if text.len() == 64 && text.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        Ok(text.to_ascii_lowercase())
    } else {
        Err("Invalid VSIX SHA-256 checksum.".into())
    }
}

fn open_vsx(extension: &str) -> Result<Asset, String> {
    let (namespace, name) = extension.split_once('.').ok_or("Invalid extension ID.")?;
    let base = Url::parse(OPEN_VSX).expect("valid Open VSX registry URL");
    let target = platform();
    let platforms: &[_] = if target == "universal" {
        &["universal"]
    } else {
        &[target, "universal"]
    };
    for target in platforms {
        let url = base
            .join(&format!("api/{namespace}/{name}/{target}/latest"))
            .map_err(|error| error.to_string())?;
        let Some(release) = metadata::<OpenVsxRelease>(&url)? else {
            continue;
        };
        if !release.verified
            || !release.namespace.eq_ignore_ascii_case(namespace)
            || !release.name.eq_ignore_ascii_case(name)
            || release.target_platform != *target
        {
            return Err(format!(
                "Open VSX returned an unverified or mismatched release for {extension}."
            ));
        }
        let url = release
            .files
            .get("download")
            .ok_or("Open VSX did not provide a VSIX package.")?;
        let hash_url = release
            .files
            .get("sha256")
            .ok_or("Open VSX did not provide a checksum.")?;
        if [url, hash_url]
            .iter()
            .any(|url| url.host_str() != Some("open-vsx.org"))
        {
            return Err("Unexpected Open VSX asset origin.".into());
        }
        let hash = small_download(hash_url, 256)?.ok_or("Missing Open VSX checksum.")?;
        return Ok(Asset {
            url: url.clone(),
            sha256: checksum(&String::from_utf8_lossy(&hash))?,
        });
    }
    Err(format!("No compatible Open VSX release for {extension}."))
}

#[derive(Deserialize)]
struct GitHubRelease {
    assets: Vec<GitHubAsset>,
}

#[derive(Deserialize)]
struct GitHubAsset {
    name: String,
    browser_download_url: Url,
    digest: Option<String>,
}

fn rust_analyzer_release() -> Result<Asset, String> {
    let url = Url::parse("https://api.github.com/repos/rust-lang/rust-analyzer/releases/latest")
        .expect("valid Rust Analyzer release URL");
    let release = metadata::<GitHubRelease>(&url)?
        .ok_or("Could not find the official rust-analyzer release.")?;
    let name = format!("rust-analyzer-{}.vsix", platform());
    let asset = release
        .assets
        .into_iter()
        .find(|asset| asset.name == name)
        .ok_or("The official release has no compatible VSIX package.")?;
    if asset.browser_download_url.host_str() != Some("github.com")
        || !asset
            .browser_download_url
            .path()
            .starts_with("/rust-lang/rust-analyzer/releases/download/")
    {
        return Err("Unexpected rust-analyzer release origin.".into());
    }
    let hash = asset
        .digest
        .as_deref()
        .and_then(|digest| digest.strip_prefix("sha256:"))
        .ok_or("The official release has no VSIX checksum.")?;
    Ok(Asset {
        url: asset.browser_download_url,
        sha256: checksum(hash)?,
    })
}

fn hash_copy(mut input: impl Read, mut output: impl Write) -> Result<String, String> {
    let mut hasher = Sha256::new();
    let mut buffer = [0; 64 * 1024];
    let mut total = 0;
    loop {
        let count = input.read(&mut buffer).map_err(|error| error.to_string())?;
        if count == 0 {
            break;
        }
        total += count as u64;
        if total > MAX_VSIX {
            return Err("VSIX exceeded the size limit.".into());
        }
        hasher.update(&buffer[..count]);
        output
            .write_all(&buffer[..count])
            .map_err(|error| error.to_string())?;
    }
    Ok(hasher
        .finalize()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect())
}

pub(super) fn cached(directory: &Path) -> bool {
    directory.join(ARCHIVE).is_file() && directory.join(CHECKSUM).is_file()
}

pub(super) fn verified_cache(directory: &Path) -> Option<PathBuf> {
    let archive = directory.join(ARCHIVE);
    let expected = checksum(&fs::read_to_string(directory.join(CHECKSUM)).ok()?).ok()?;
    let actual = hash_copy(File::open(&archive).ok()?, std::io::sink()).ok()?;
    (expected == actual).then_some(archive)
}

pub(super) fn remove_cache(directory: &Path) -> Result<(), String> {
    for file in [ARCHIVE, CHECKSUM] {
        if let Err(error) = fs::remove_file(directory.join(file)) {
            if error.kind() != std::io::ErrorKind::NotFound {
                return Err(error.to_string());
            }
        }
    }
    Ok(())
}

pub(super) fn download(directory: &Path, extension: &str) -> Result<PathBuf, String> {
    fs::create_dir_all(directory).map_err(|error| error.to_string())?;
    match open_vsx(extension).and_then(|asset| cache_asset(directory, asset)) {
        Err(open_error) if extension.eq_ignore_ascii_case("rust-lang.rust-analyzer") => {
            rust_analyzer_release()
                .and_then(|asset| cache_asset(directory, asset))
                .map_err(|github_error| format!("{open_error} GitHub release: {github_error}"))
        }
        result => result,
    }
}

fn cache_asset(directory: &Path, asset: Asset) -> Result<PathBuf, String> {
    let response = get(&asset.url)?.ok_or("The VSIX package was removed by the publisher.")?;
    let mut file = tempfile::NamedTempFile::new_in(directory).map_err(|error| error.to_string())?;
    if hash_copy(response, file.as_file_mut())? != asset.sha256 {
        return Err("VSIX download failed its SHA-256 verification.".into());
    }
    let target = directory.join(ARCHIVE);
    file.persist(&target).map_err(|error| error.to_string())?;
    crate::write_file(&directory.join(CHECKSUM), asset.sha256.as_bytes())?;
    Ok(target)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cached_assets_are_verified_again_and_redirect_hosts_are_limited() {
        let directory = tempfile::tempdir().unwrap();
        let root = directory.path();
        let archive = root.join(ARCHIVE);
        fs::write(&archive, b"fixture").unwrap();
        fs::write(
            root.join(CHECKSUM),
            hash_copy(&b"fixture"[..], std::io::sink()).unwrap(),
        )
        .unwrap();
        assert_eq!(verified_cache(root), Some(archive.clone()));
        fs::write(archive, b"tampered").unwrap();
        assert!(verified_cache(root).is_none());
        assert!(allowed_url(
            &Url::parse("https://openvsx.eclipsecontent.org/a.vsix").unwrap()
        ));
        assert!(!allowed_url(
            &Url::parse("https://open-vsx.org.example.com/a.vsix").unwrap()
        ));
        assert!(!allowed_url(
            &Url::parse("https://user@open-vsx.org/a.vsix").unwrap()
        ));
        remove_cache(root).unwrap();
        assert!(!cached(root));
    }

    #[test]
    #[ignore = "downloads a public VSIX from Open VSX"]
    fn downloads_and_verifies_a_real_vsix_without_using_code() {
        let folder = tempfile::tempdir().unwrap();
        let path = download(folder.path(), "golang.Go").unwrap();
        assert_eq!(verified_cache(folder.path()), Some(path.clone()));
        let mut magic = [0; 4];
        File::open(path).unwrap().read_exact(&mut magic).unwrap();
        assert_eq!(magic, *b"PK\x03\x04");
    }
}
