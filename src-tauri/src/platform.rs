use regex::Regex;
use std::{
    borrow::Cow,
    ffi::OsString,
    fs::{self, File, OpenOptions},
    path::{Path, PathBuf},
    process::Command,
    sync::LazyLock,
};

pub(crate) fn checkout_path(root: &Path, checkout: &Path) -> Result<String, String> {
    let relative = checkout
        .strip_prefix(root)
        .map_err(|_| "The upstream checkout must be inside the course folder.")?;
    relative
        .components()
        .map(|part| match part {
            std::path::Component::Normal(name) => name
                .to_str()
                .ok_or("The upstream checkout path must be valid UTF-8."),
            _ => Err("Invalid upstream checkout path."),
        })
        .collect::<Result<Vec<_>, _>>()
        .map(|parts| parts.join("/"))
        .map_err(str::to_owned)
}

pub(crate) fn lock_workspace(root: &Path) -> Result<File, String> {
    let build = root.join(".build");
    fs::create_dir_all(&build).map_err(|err| err.to_string())?;
    let lock = OpenOptions::new()
        .create(true)
        .truncate(false)
        .read(true)
        .write(true)
        .open(build.join("workspace.lock"))
        .map_err(|err| err.to_string())?;
    lock.try_lock()
        .map_err(|err| format!("Could not lock the workspace for testing: {err}"))?;
    Ok(lock)
}

pub(crate) fn default_installed_courses(data_dir: &Path) -> std::io::Result<PathBuf> {
    if cfg!(target_os = "linux") {
        // System packages and mounted AppImages have a read-only install directory.
        Ok(data_dir.join("courses"))
    } else {
        Ok(crate::storage::install_courses(&std::env::current_exe()?))
    }
}

pub(crate) fn plain_output(line: &str) -> Cow<'_, str> {
    static TERMINAL_CONTROL: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"\x1b\[[0-?]*[ -/]*[@-~]").expect("valid terminal control pattern")
    });
    TERMINAL_CONTROL.replace_all(line, "")
}

pub(crate) fn command_error(bytes: &[u8]) -> String {
    if cfg!(windows) && (bytes.starts_with(&[0xff, 0xfe]) || bytes.get(1) == Some(&0)) {
        let words: Vec<_> = bytes
            .as_chunks::<2>()
            .0
            .iter()
            .copied()
            .map(u16::from_le_bytes)
            .collect();
        String::from_utf16_lossy(&words)
            .trim_start_matches('﻿')
            .to_owned()
    } else {
        String::from_utf8_lossy(bytes).into_owned()
    }
}

#[cfg(not(windows))]
pub(crate) fn shell(root: &Path) -> Result<(Command, OsString), String> {
    Ok((Command::new("/bin/sh"), root.as_os_str().to_owned()))
}

#[cfg(windows)]
fn wsl() -> Command {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;

    let program = std::env::var_os("SystemRoot")
        .map(|root| PathBuf::from(root).join("System32").join("wsl.exe"))
        .unwrap_or_else(|| PathBuf::from("wsl.exe"));
    let mut command = Command::new(program);
    command.creation_flags(CREATE_NO_WINDOW);
    command
}

#[cfg(windows)]
fn wsl_unc(path: &Path) -> Result<Option<(&std::ffi::OsStr, OsString)>, String> {
    use std::path::{Component, Prefix};
    let mut components = path.components();
    let Some(Component::Prefix(prefix)) = components.next() else {
        return Ok(None);
    };
    let (Prefix::UNC(server, distro) | Prefix::VerbatimUNC(server, distro)) = prefix.kind() else {
        return Ok(None);
    };
    let server = server.to_string_lossy();
    if !server.eq_ignore_ascii_case("wsl.localhost") && !server.eq_ignore_ascii_case("wsl$") {
        return Ok(None);
    }
    let mut mapped = OsString::from("/");
    for component in components {
        if let Component::Normal(name) = component {
            mapped.push(name);
            mapped.push("/");
        } else if !matches!(component, Component::RootDir) {
            return Err("Invalid WSL course folder.".into());
        }
    }
    Ok(Some((distro, mapped)))
}

#[cfg(windows)]
pub(crate) fn shell(root: &Path) -> Result<(Command, OsString), String> {
    let path = dunce::simplified(root);
    let mut command = wsl();
    let mapped = if let Some((distro, mapped)) = wsl_unc(path)? {
        command.arg("--distribution").arg(distro);
        mapped
    } else {
        let result = wsl()
            .args(["--exec", "wslpath", "-a", "-u"])
            .arg(path)
            .output()
            .map_err(|err| {
                format!("Could not start WSL. Install WSL and a Linux distribution: {err}")
            })?;
        if !result.status.success() {
            let stderr = command_error(&result.stderr);
            let stdout = command_error(&result.stdout);
            let detail = if stderr.trim().is_empty() {
                stdout.trim()
            } else {
                stderr.trim()
            };
            return Err(format!("WSL could not access the course folder. Start your Linux distribution or choose a mounted drive. {detail}"));
        }
        let text = String::from_utf8(result.stdout)
            .map_err(|_| "WSL returned an invalid course folder.")?;
        let mapped = text.trim_end_matches(['\r', '\n']);
        if !mapped.starts_with('/') {
            return Err("WSL did not return an absolute course folder.".into());
        }
        OsString::from(mapped)
    };
    command.args(["--exec", "/bin/sh"]);
    Ok((command, mapped))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn strips_color_codes_from_tester_progress() {
        let line = "\x1b[33m[stage-1] \x1b[0m\x1b[92mTest passed.\x1b[0m\n";
        assert_eq!(plain_output(line), "[stage-1] Test passed.\n");
    }

    #[test]
    fn passes_checkout_path_as_relative_posix_components() {
        let root = Path::new("Course Folder");
        assert_eq!(
            checkout_path(
                root,
                &root.join(".autocrafter").join("checkouts").join("redis")
            )
            .unwrap(),
            ".autocrafter/checkouts/redis",
        );
        assert!(checkout_path(root, &root.join("../outside")).is_err());
    }

    #[test]
    fn blocks_a_second_workspace_writer_until_the_first_releases_its_lock() {
        let folder = tempfile::tempdir().unwrap();
        let lock = lock_workspace(folder.path()).unwrap();
        assert!(lock_workspace(folder.path()).is_err());
        drop(lock);
        assert!(lock_workspace(folder.path()).is_ok());
    }

    #[cfg(windows)]
    #[test]
    fn keeps_wsl_unc_paths_in_their_own_distribution() {
        let folder = Path::new(r"\\wsl.localhost\Debian\home\My User\课程");
        let (distribution, mapped) = wsl_unc(folder).unwrap().unwrap();
        assert_eq!(distribution, "Debian");
        assert_eq!(mapped, "/home/My User/课程/");
        assert!(wsl_unc(Path::new(r"C:\Users\Courses")).unwrap().is_none());
    }
}
