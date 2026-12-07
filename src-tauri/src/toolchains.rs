use crate::{platform, Course, Profile, Workspace};
use serde::Deserialize;
use std::{
    collections::{BTreeSet, HashMap},
    path::{Path, PathBuf},
    process::{Command, Output, Stdio},
    sync::LazyLock,
};
use tauri::Manager;

mod vsix;

const SCOPED_EXTENSION: &str = "extension";
const MANAGED_EXTENSION: &str = "managed-extension";
const PERSONAL_EXTENSION: &str = "personal-extension";

pub(crate) enum ExtensionSetup {
    Scoped,
    Reused,
    Cached,
}

#[derive(Deserialize)]
pub(crate) struct Toolchain {
    pub(crate) server: Vec<String>,
    pub(crate) tools: Vec<String>,
    pub(crate) extension: Option<String>,
    #[serde(default)]
    pub(crate) setup: String,
}

static TOOLCHAINS: LazyLock<HashMap<String, Toolchain>> = LazyLock::new(|| {
    serde_json::from_str(include_str!("../../catalog/toolchains.json"))
        .expect("valid embedded toolchain registry")
});

pub(crate) fn for_language(language: &str) -> Result<&'static Toolchain, String> {
    TOOLCHAINS
        .get(language)
        .ok_or_else(|| format!("No toolchain recipe for {language}."))
}

fn code_cli() -> Option<PathBuf> {
    let name = if cfg!(windows) { "Code.exe" } else { "code" };
    let paths = std::env::var_os("PATH").unwrap_or_default();
    let mut candidates: Vec<_> = std::env::split_paths(&paths)
        .map(|path| {
            if cfg!(windows) && path.file_name().is_some_and(|name| name == "bin") {
                path.join("..").join(name)
            } else {
                path.join(name)
            }
        })
        .collect();
    if cfg!(target_os = "macos") {
        const APP_CLI: &str = "Applications/Visual Studio Code.app/Contents/Resources/app/bin/code";
        candidates.push(Path::new("/").join(APP_CLI));
        if let Some(home) = std::env::var_os("HOME") {
            candidates.push(PathBuf::from(home).join(APP_CLI));
        }
    } else if cfg!(windows) {
        for (key, directory) in [
            ("LOCALAPPDATA", "Programs/Microsoft VS Code"),
            ("ProgramFiles", "Microsoft VS Code"),
        ] {
            if let Some(path) = std::env::var_os(key) {
                candidates.push(PathBuf::from(path).join(directory).join(name));
            }
        }
    } else {
        for directory in ["/usr/bin", "/usr/local/bin", "/snap/bin"] {
            candidates.push(Path::new(directory).join(name));
        }
        candidates.push("/snap/code/current/usr/share/code/bin/code".into());
    }
    candidates.into_iter().find(|path| {
        let Ok(executable) = path.canonicalize() else {
            return false;
        };
        let Some(parent) = executable.parent() else {
            return false;
        };
        let application = if cfg!(windows) {
            Some(parent.join("resources/app"))
        } else if cfg!(target_os = "macos") {
            parent.parent().map(Path::to_owned)
        } else {
            parent.parent().map(|root| root.join("resources/app"))
        };
        application.is_some_and(|directory| directory.join("out/cli.js").is_file())
    })
}

fn shared_directory(root: &Path, extension: &str) -> PathBuf {
    root.join(".tools/vscode/shared")
        .join(extension.to_ascii_lowercase())
}

fn legacy_directories(root: &Path, extension: &str) -> Vec<PathBuf> {
    let Ok(entries) = std::fs::read_dir(root.join(".tools/vscode")) else {
        return Vec::new();
    };
    let mut matches: Vec<_> = entries
        .filter_map(Result::ok)
        .filter(|entry| {
            entry.file_type().is_ok_and(|kind| kind.is_dir()) && entry.file_name() != "shared"
        })
        .map(|entry| entry.path())
        .filter(|path| {
            extension_record(path, SCOPED_EXTENSION, extension)
                || extension_record(path, MANAGED_EXTENSION, extension)
        })
        .collect();
    matches.sort();
    matches
}

fn vscode_directory(root: &Path, extension: &str) -> PathBuf {
    let shared = shared_directory(root, extension);
    if extension_record(&shared, SCOPED_EXTENSION, extension)
        || extension_record(&shared, MANAGED_EXTENSION, extension)
        || vsix::cached(&shared)
    {
        return shared;
    }
    // Older versions installed one copy per course. Reuse its existing Code profile.
    legacy_directories(root, extension)
        .into_iter()
        .next()
        .unwrap_or(shared)
}

fn extension_record(directory: &Path, record: &str, extension: &str) -> bool {
    std::fs::read_to_string(directory.join(record))
        .is_ok_and(|id| id.trim().eq_ignore_ascii_case(extension))
}

fn remove_record(directory: &Path, record: &str) -> Result<(), String> {
    match std::fs::remove_file(directory.join(record)) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(error.to_string()),
    }
}

pub(crate) fn vscode_status(root: &Path, profile: &Profile, code_available: bool) -> (bool, bool) {
    let Some(extension) = for_language(&profile.language.id)
        .ok()
        .and_then(|tools| tools.extension.as_deref())
    else {
        return (false, false);
    };
    let directory = vscode_directory(root, extension);
    let installed = extension_record(&directory, SCOPED_EXTENSION, extension)
        || extension_record(
            &shared_directory(root, extension),
            PERSONAL_EXTENSION,
            extension,
        );
    let cached = vsix::cached(&directory);
    (
        code_available && (installed || cached),
        cached && !installed,
    )
}

pub(crate) fn vscode_available() -> bool {
    code_cli().is_some()
}

fn validate_vscode_directory(directory: &Path) -> Result<(), String> {
    for folder in directory
        .ancestors()
        .take(4)
        .map(Path::to_owned)
        .chain([directory.join("user-data"), directory.join("extensions")])
    {
        if std::fs::symlink_metadata(&folder).is_ok_and(|metadata| !metadata.is_dir()) {
            return Err(format!(
                "Expected an isolated VS Code folder at {}.",
                folder.display()
            ));
        }
    }
    Ok(())
}

fn code_command(cli: &Path, directory: &Path) -> Result<Command, String> {
    let executable = cli.canonicalize().unwrap_or_else(|_| cli.to_owned());
    let portable_data = if cfg!(target_os = "macos") {
        executable
            .ancestors()
            .find(|path| path.extension().is_some_and(|extension| extension == "app"))
            .and_then(Path::parent)
            .is_some_and(|folder| folder.join("code-portable-data").is_dir())
    } else {
        executable
            .ancestors()
            .skip(1)
            .take(2)
            .any(|folder| folder.join("data").is_dir() && folder.join("resources/app").is_dir())
    };
    if portable_data || std::env::var_os("VSCODE_PORTABLE").is_some() {
        return Err("Portable VS Code overrides isolated data and extension directories.".into());
    }
    validate_vscode_directory(directory)?;
    let mut command = base_code_command(cli)?;
    command
        .arg("--user-data-dir")
        .arg(directory.join("user-data"))
        .arg("--extensions-dir")
        .arg(directory.join("extensions"));
    Ok(command)
}

fn base_code_command(cli: &Path) -> Result<Command, String> {
    let mut command = Command::new(cli);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        let javascript = cli
            .parent()
            .ok_or("Could not locate the VS Code CLI.")?
            .join("resources/app/out/cli.js");
        if !javascript.is_file() {
            return Err(
                "Could not locate the VS Code CLI. Check your Windows installation.".into(),
            );
        }
        command
            .creation_flags(0x0800_0000)
            .env("ELECTRON_RUN_AS_NODE", "1")
            .arg(javascript);
    }
    command
        .env_remove("VSCODE_IPC_HOOK_CLI")
        .stdin(Stdio::null());
    Ok(command)
}

fn run_code(cli: &Path, directory: &Path, args: &[&str]) -> Result<Output, String> {
    let mut command = code_command(cli, directory)?;
    std::fs::create_dir_all(directory).map_err(|error| error.to_string())?;
    code_output(command.args(args))
}

fn code_output(command: &mut Command) -> Result<Output, String> {
    let result = command
        .output()
        .map_err(|error| format!("VS Code CLI unavailable: {error}"))?;
    if !result.status.success() {
        let details = platform::command_error(&result.stderr);
        let details = if details.trim().is_empty() {
            platform::command_error(&result.stdout)
        } else {
            details
        };
        return Err(format!(
            "VS Code CLI failed: {}",
            details.chars().take(1200).collect::<String>().trim()
        ));
    }
    Ok(result)
}

fn installed_extension(cli: &Path, directory: &Path, extension: &str) -> Result<bool, String> {
    let listed = run_code(cli, directory, &["--list-extensions"])?;
    Ok(list_contains(&listed, extension))
}

fn personal_extension_installed(cli: &Path, extension: &str) -> Result<bool, String> {
    let listed = code_output(base_code_command(cli)?.arg("--list-extensions"))?;
    Ok(list_contains(&listed, extension))
}

fn list_contains(listed: &Output, extension: &str) -> bool {
    platform::command_error(&listed.stdout)
        .lines()
        .any(|line| line.trim().eq_ignore_ascii_case(extension))
}

fn install_with_code(cli: &Path, directory: &Path, extension: &str) -> Result<(), String> {
    if !installed_extension(cli, directory, extension)? {
        let archive = vsix::verified_cache(directory);
        let package = match archive.as_ref() {
            Some(path) => path.to_str().ok_or("The VSIX path must use UTF-8.")?,
            None => extension,
        };
        run_code(cli, directory, &["--install-extension", package, "--force"])?;
        crate::write_file(&directory.join(MANAGED_EXTENSION), extension.as_bytes())?;
    }
    crate::write_file(&directory.join(SCOPED_EXTENSION), extension.as_bytes())
}

fn reuse_personal_extension(cli: &Path, shared: &Path, extension: &str) -> Result<bool, String> {
    let Ok(installed) = personal_extension_installed(cli, extension) else {
        return Ok(false);
    };
    let recorded = extension_record(shared, PERSONAL_EXTENSION, extension);
    if installed != recorded {
        validate_vscode_directory(shared)?;
        if installed {
            std::fs::create_dir_all(shared).map_err(|error| error.to_string())?;
            crate::write_file(&shared.join(PERSONAL_EXTENSION), extension.as_bytes())?;
        } else {
            remove_record(shared, PERSONAL_EXTENSION)?;
        }
    }
    Ok(installed)
}

fn prepare_with_code(
    cli: &Path,
    directory: &Path,
    shared: &Path,
    extension: &str,
) -> Result<ExtensionSetup, String> {
    if reuse_personal_extension(cli, shared, extension)? {
        return Ok(ExtensionSetup::Reused);
    }
    install_with_code(cli, directory, extension)?;
    Ok(ExtensionSetup::Scoped)
}

pub(crate) fn prepare_extension(root: &Path, extension: &str) -> Result<ExtensionSetup, String> {
    let _lock = platform::lock_workspace(root)?;
    let shared = shared_directory(root, extension);
    let directory = vscode_directory(root, extension);
    validate_vscode_directory(&directory)?;
    let mut code_error = None;
    if let Some(cli) = code_cli() {
        match prepare_with_code(&cli, &directory, &shared, extension) {
            Ok(setup) => return Ok(setup),
            Err(error) => code_error = Some(error),
        }
    } else if extension_record(&directory, SCOPED_EXTENSION, extension) {
        return Ok(ExtensionSetup::Scoped);
    }
    if vsix::verified_cache(&directory).is_none() {
        vsix::download(&directory, extension).map_err(|error| match &code_error {
            Some(code_error) => format!("{code_error} VSIX fallback: {error}"),
            None => error,
        })?;
    }
    Ok(ExtensionSetup::Cached)
}

pub(crate) fn unused_extensions(
    root: &Path,
    removed: &[Profile],
    courses: &[Course],
) -> BTreeSet<&'static str> {
    let extension_for = |id: &str| {
        for_language(id)
            .ok()
            .and_then(|tools| tools.extension.as_deref())
    };
    let mut candidates: BTreeSet<_> = removed
        .iter()
        .filter_map(|profile| extension_for(&profile.language.id))
        .collect();
    for course in courses {
        for language in &course.languages {
            if let Some(extension) = extension_for(&language.id) {
                if candidates.contains(extension) && Profile::new(course, language).downloaded(root)
                {
                    candidates.remove(extension);
                }
            }
        }
    }
    candidates
}

pub(crate) fn remove_extension(root: &Path, extension: &str) -> Result<(), String> {
    remove_extension_with_code(root, extension, code_cli().as_deref())
}

fn remove_extension_with_code(
    root: &Path,
    extension: &str,
    cli: Option<&Path>,
) -> Result<(), String> {
    let shared = shared_directory(root, extension);
    validate_vscode_directory(&shared)?;
    remove_record(&shared, PERSONAL_EXTENSION)?;
    for directory in std::iter::once(shared).chain(legacy_directories(root, extension)) {
        validate_vscode_directory(&directory)?;
        // Older setup records only confirmed availability, even for preinstalled copies.
        if extension_record(&directory, MANAGED_EXTENSION, extension) {
            let cli = cli.ok_or("VS Code is required to uninstall the installed extension.")?;
            if installed_extension(cli, &directory, extension)? {
                run_code(cli, &directory, &["--uninstall-extension", extension])?;
            }
            remove_record(&directory, SCOPED_EXTENSION)?;
            remove_record(&directory, MANAGED_EXTENSION)?;
        }
        vsix::remove_cache(&directory)?;
    }
    Ok(())
}

#[tauri::command]
pub(crate) async fn open_course_vscode(
    app: tauri::AppHandle,
    profile: String,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let workspace = app.state::<Workspace>();
        let root = workspace.root()?;
        let profile = workspace.profile_at(&root, &profile)?;
        let extension = for_language(&profile.language.id)?
            .extension
            .as_deref()
            .ok_or("This course does not configure a separate VS Code extension.")?;
        let cli = code_cli().ok_or("Install VS Code to open this workspace.")?;
        let _operation = workspace
            .operation
            .try_lock()
            .map_err(|_| "A workspace operation is running.")?;
        let _lock = platform::lock_workspace(&root)?;
        if !profile.downloaded(&root) {
            return Err("Download this course before opening it in VS Code.".into());
        }
        launch_vscode(
            course_code_command(&cli, &root, extension)?,
            &root,
            &profile,
        )
    })
    .await
    .map_err(|error| error.to_string())?
}

fn course_code_command(cli: &Path, root: &Path, extension: &str) -> Result<Command, String> {
    let shared = shared_directory(root, extension);
    let directory = vscode_directory(root, extension);
    let scoped = extension_record(&directory, SCOPED_EXTENSION, extension);
    let cached = vsix::cached(&directory);
    if (scoped || cached || extension_record(&shared, PERSONAL_EXTENSION, extension))
        && reuse_personal_extension(cli, &shared, extension)?
    {
        return base_code_command(cli);
    }
    if !scoped {
        if !cached {
            return Err("Configure the downloaded course's VS Code extension first.".into());
        }
        install_with_code(cli, &directory, extension)?;
    }
    code_command(cli, &directory)
}

fn launch_vscode(mut code: Command, root: &Path, profile: &Profile) -> Result<(), String> {
    code.arg("--new-window").arg(profile.directory(root));
    #[cfg(not(windows))]
    let mut code = {
        use crate::COURSE_TOOLS;
        let launcher = r#"
course_path "$1"
course_activate "$1" "$2" || exit 1
shift 2
exec "$@"
"#;
        let (mut shell, shell_root) = platform::shell(root)?;
        shell
            .arg("-c")
            .arg(format!("{COURSE_TOOLS}\n{launcher}"))
            .arg("opencrafter-vscode")
            .arg(shell_root)
            .arg(&profile.language.id)
            .arg(code.get_program())
            .args(code.get_args());
        shell.env_remove("VSCODE_IPC_HOOK_CLI").stdin(Stdio::null());
        shell
    };
    let mut process = code
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|error| format!("Could not open the course in VS Code: {error}"))?;
    std::thread::spawn(move || {
        let _ = process.wait();
    });
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_catalog_language_has_a_toolchain() {
        let languages: HashMap<String, serde_json::Value> =
            serde_json::from_str(include_str!("../../catalog/languages.json")).unwrap();
        assert_eq!(languages.len(), TOOLCHAINS.len());
        for language in languages.keys() {
            let recipe = for_language(language).unwrap();
            assert!(!recipe.server.is_empty());
            assert!(recipe
                .tools
                .iter()
                .all(|tool| tool.split_once('@').is_some()));
            assert!(!recipe.tools.is_empty() || !recipe.setup.is_empty());
        }
    }

    #[cfg(unix)]
    fn stub_code(root: &Path) -> PathBuf {
        use std::os::unix::fs::PermissionsExt;
        let cli = root.join("code");
        std::fs::write(
            &cli,
            r#"#!/bin/sh
if [ "$#" = 1 ] && [ "$1" = --list-extensions ]; then
  personal="$(dirname "$0")/personal-installed"
  if [ -f "$personal" ]; then cat "$personal"; fi
  exit 0
fi
test "$1" = --user-data-dir && test "$3" = --extensions-dir || exit 2
state="$(dirname "$4")/installed"
case "$5" in
  --list-extensions) if [ -f "$state" ]; then cat "$state"; fi ;;
  --install-extension) printf '%s\n' "$6" > "$state"; printf 'install\n' >> "$state.log" ;;
  --uninstall-extension) rm "$state"; printf 'uninstall\n' >> "$state.log" ;;
  *) exit 3 ;;
esac
"#,
        )
        .unwrap();
        std::fs::set_permissions(&cli, std::fs::Permissions::from_mode(0o755)).unwrap();
        cli
    }

    #[cfg(unix)]
    #[test]
    fn managed_extensions_install_once_and_can_be_removed() {
        let folder = tempfile::tempdir().unwrap();
        let root = folder.path();
        let cli = stub_code(root);
        let extension = "rust-lang.rust-analyzer";
        let directory = vscode_directory(root, extension);
        assert_eq!(directory, shared_directory(root, extension));
        for _ in 0..2 {
            assert!(matches!(
                prepare_with_code(
                    &cli,
                    &vscode_directory(root, extension),
                    &directory,
                    extension
                ),
                Ok(ExtensionSetup::Scoped)
            ));
        }
        assert!(directory.join(MANAGED_EXTENSION).is_file());
        assert!(course_code_command(&cli, root, extension)
            .unwrap()
            .get_args()
            .any(|arg| arg == "--extensions-dir"));
        let personal = root.join("personal-installed");
        std::fs::write(&personal, extension).unwrap();
        remove_extension_with_code(root, extension, Some(&cli)).unwrap();
        assert_eq!(std::fs::read_to_string(personal).unwrap(), extension);
        assert!(!directory.join("installed").exists());
        assert!(!directory.join(MANAGED_EXTENSION).exists());
        assert!(!directory.join(SCOPED_EXTENSION).exists());
        assert_eq!(
            std::fs::read_to_string(directory.join("installed.log")).unwrap(),
            "install\nuninstall\n"
        );
        assert_ne!(directory, vscode_directory(root, "golang.Go"));
    }

    #[cfg(unix)]
    #[test]
    fn personal_vscode_extensions_are_reused_in_the_original_profile_and_preserved() {
        let folder = tempfile::tempdir().unwrap();
        let root = folder.path();
        let cli = stub_code(root);
        let extension = "rust-lang.rust-analyzer";
        let personal = root.join("personal-installed");
        std::fs::write(&personal, format!("{extension}\n")).unwrap();
        let shared = shared_directory(root, extension);
        assert!(matches!(
            prepare_with_code(&cli, &shared, &shared, extension),
            Ok(ExtensionSetup::Reused)
        ));
        assert!(shared.join(PERSONAL_EXTENSION).is_file());
        assert!(!shared.join(MANAGED_EXTENSION).exists());
        assert_eq!(
            course_code_command(&cli, root, extension)
                .unwrap()
                .get_args()
                .len(),
            0
        );
        remove_extension_with_code(root, extension, Some(&cli)).unwrap();
        assert_eq!(
            std::fs::read_to_string(&personal).unwrap().trim(),
            extension
        );
        assert!(!shared.join("installed.log").exists());

        prepare_with_code(&cli, &shared, &shared, extension).unwrap();
        std::fs::remove_file(personal).unwrap();
        assert!(course_code_command(&cli, root, extension).is_err());
        assert!(!shared.join(PERSONAL_EXTENSION).exists());
    }

    #[cfg(unix)]
    #[test]
    fn preinstalled_extensions_with_unverified_ownership_are_preserved() {
        let folder = tempfile::tempdir().unwrap();
        let root = folder.path();
        let cli = stub_code(root);
        let extension = "golang.Go";
        let shared = shared_directory(root, extension);
        let legacy = root.join(".tools/vscode/example-go");
        std::fs::create_dir_all(&legacy).unwrap();
        std::fs::write(legacy.join(SCOPED_EXTENSION), extension).unwrap();
        std::fs::write(legacy.join("installed"), extension).unwrap();
        assert_eq!(vscode_directory(root, extension), legacy);
        assert!(matches!(
            prepare_with_code(&cli, &legacy, &shared, extension),
            Ok(ExtensionSetup::Scoped)
        ));
        assert!(!legacy.join(MANAGED_EXTENSION).exists());
        remove_extension_with_code(root, extension, Some(&cli)).unwrap();
        assert!(legacy.join("installed").is_file());
        assert!(!legacy.join("installed.log").exists());

        std::fs::create_dir_all(&shared).unwrap();
        std::fs::write(shared.join("installed"), extension).unwrap();
        prepare_with_code(&cli, &shared, &shared, extension).unwrap();
        assert!(shared.join(SCOPED_EXTENSION).is_file());
        assert!(!shared.join(MANAGED_EXTENSION).exists());
        remove_extension_with_code(root, extension, Some(&cli)).unwrap();
        assert!(shared.join("installed").is_file());
        assert!(!shared.join("installed.log").exists());
    }

    #[test]
    fn an_extension_is_unused_only_after_the_last_active_course_is_removed() {
        let temporary = tempfile::tempdir().unwrap();
        let root = temporary.path();
        let courses: Vec<Course> = serde_json::from_str(crate::CATALOG).unwrap();
        let rust = |id: &str| {
            let course = courses.iter().find(|course| course.id == id).unwrap();
            Profile::new(
                course,
                course
                    .languages
                    .iter()
                    .find(|language| language.id == "rust")
                    .unwrap(),
            )
        };
        let first = rust("redis");
        let second = rust("http-server");
        std::fs::create_dir(second.directory(root)).unwrap();
        std::fs::write(second.directory(root).join("your_program.sh"), "").unwrap();
        assert!(unused_extensions(root, &[first], &courses).is_empty());
        std::fs::remove_file(second.directory(root).join("your_program.sh")).unwrap();
        assert_eq!(
            unused_extensions(root, &[second], &courses)
                .into_iter()
                .collect::<Vec<_>>(),
            ["rust-lang.rust-analyzer"]
        );
    }
}
