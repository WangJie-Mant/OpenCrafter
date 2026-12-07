#![cfg_attr(
    all(not(debug_assertions), target_os = "windows"),
    windows_subsystem = "windows"
)]

mod download;
mod language_server;
mod llm;
mod platform;
mod storage;
mod toolchains;
mod translations;
mod upstream;

use serde::{Deserialize, Serialize};
use std::{
    fs,
    io::{BufRead, BufReader, Read, Write},
    path::{Path, PathBuf},
    process::Stdio,
    sync::Mutex,
};
use tauri::{ipc::Channel, Manager, State};
use tauri_plugin_dialog::DialogExt;

const CATALOG: &str = include_str!("../../catalog/catalog.json");
const COURSE_TOOLS: &str = include_str!("../../scripts/course-tools.sh");
const SETUP_SCRIPT: &str = include_str!("../../scripts/setup-course.sh");
const RUN_SCRIPT: &str = include_str!("../../scripts/run-course.sh");
const ENVIRONMENT_SCRIPT: &str = include_str!("../../scripts/setup-environment.sh");

struct Workspace {
    root: Mutex<PathBuf>,
    default_root: PathBuf,
    settings: PathBuf,
    courses: Vec<Course>,
    operation: Mutex<()>,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Course {
    id: String,
    title: String,
    short_name: String,
    repository: String,
    revision: String,
    tester: String,
    tester_revision: String,
    port: Option<u16>,
    #[serde(default)]
    aliases: Vec<String>,
    languages: Vec<Language>,
    tracks: Vec<Track>,
    #[serde(default)]
    upstream: bool,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    unavailable: Vec<String>,
}

#[derive(Clone, Deserialize, Serialize)]
struct Language {
    id: String,
    title: String,
    extension: String,
    entry: String,
    runtime: Vec<String>,
}

#[derive(Clone, Deserialize, Serialize)]
struct Track {
    id: String,
    title: String,
    prerequisites: Vec<String>,
    stages: Vec<Stage>,
}

#[derive(Clone, Deserialize, Serialize)]
struct Stage {
    slug: String,
    title: String,
    file: String,
}

struct Profile {
    id: String,
    course: Course,
    language: Language,
}

impl Workspace {
    fn root(&self) -> Result<PathBuf, String> {
        self.root
            .lock()
            .map(|root| root.clone())
            .map_err(|_| "Workspace selection unavailable.".into())
    }

    fn courses(&self, root: &Path) -> Result<Vec<Course>, String> {
        upstream::load_manifests(root, &self.courses)
    }

    fn profile(&self, id: &str) -> Result<Profile, String> {
        self.profile_at(&self.root()?, id)
    }

    fn profile_at(&self, root: &Path, id: &str) -> Result<Profile, String> {
        self.courses(root)?
            .iter()
            .find_map(|course| {
                course.languages.iter().find_map(|language| {
                    (format!("{}-{}", course.id, language.id) == id)
                        .then(|| Profile::new(course, language))
                })
            })
            .ok_or_else(|| "Unknown course or language.".into())
    }

    fn has_workspace(&self, root: &Path, course: &Course) -> bool {
        course.languages.iter().any(|language| {
            let profile = Profile::new(course, language);
            [
                profile.directory(root),
                profile.directory(&root.join(".removed-courses")),
            ]
            .iter()
            .any(|path| fs::symlink_metadata(path).is_ok_and(|metadata| metadata.is_dir()))
        })
    }
}

impl Profile {
    fn new(course: &Course, language: &Language) -> Self {
        Self {
            id: format!("{}-{}", course.id, language.id),
            course: course.clone(),
            language: language.clone(),
        }
    }

    fn upstream_dir(&self, root: &Path) -> PathBuf {
        if self.course.upstream {
            root.join(".autocrafter")
                .join("checkouts")
                .join(&self.course.id)
                .join(format!(
                    "{}-{}",
                    self.course.revision, self.course.tester_revision
                ))
        } else {
            root.join("upstream")
        }
    }

    fn directory(&self, root: &Path) -> PathBuf {
        root.join(&self.id)
    }

    fn downloaded(&self, root: &Path) -> bool {
        let path = self.directory(root);
        fs::symlink_metadata(&path).is_ok_and(|data| data.is_dir())
            && path.join("your_program.sh").is_file()
    }

    fn ready(&self, root: &Path) -> bool {
        self.directory(root).join(&self.language.entry).is_file()
            && self.directory(root).join("your_program.sh").is_file()
            && self
                .upstream_dir(root)
                .join(&self.course.repository)
                .join("course-definition.yml")
                .is_file()
            && self
                .upstream_dir(root)
                .join(&self.course.tester)
                .join("go.mod")
                .is_file()
            && root.join(".tools/go/bin/go").is_file()
    }

    fn stage(&self, slug: &str) -> Result<&Stage, String> {
        self.course
            .tracks
            .iter()
            .flat_map(|track| &track.stages)
            .find(|stage| stage.slug == slug)
            .ok_or_else(|| "Unknown stage.".into())
    }

    fn test_stages(&self, slug: &str) -> Result<Vec<&Stage>, String> {
        let (track, index) = self
            .course
            .tracks
            .iter()
            .find_map(|track| {
                track
                    .stages
                    .iter()
                    .position(|stage| stage.slug == slug)
                    .map(|index| (track, index))
            })
            .ok_or("Unknown stage.")?;

        let mut stages = Vec::new();
        for id in &track.prerequisites {
            let dependency = self
                .course
                .tracks
                .iter()
                .find(|track| track.id == *id)
                .ok_or("Missing prerequisite track.")?;
            stages.extend(&dependency.stages);
        }
        stages.extend(&track.stages[..=index]);
        Ok(stages)
    }
}

#[derive(Serialize)]
struct Catalog<'a> {
    courses: &'a [Course],
    installed: Vec<String>,
    archived: Vec<String>,
    vscode: Vec<String>,
    #[serde(rename = "vscodeCached")]
    vscode_cached: Vec<String>,
    root: String,
}

#[tauri::command]
fn course_catalog(workspace: State<Workspace>) -> Result<serde_json::Value, String> {
    let root = workspace.root()?;
    let mut installed = Vec::new();
    let mut archived = Vec::new();
    let mut vscode = Vec::new();
    let mut vscode_cached = Vec::new();
    let code_available = toolchains::vscode_available();
    let courses = workspace.courses(&root)?;
    for course in &courses {
        for language in &course.languages {
            let profile = Profile::new(course, language);
            if profile.downloaded(&root) {
                installed.push(profile.id.clone());
                let (can_open, cached) = toolchains::vscode_status(&root, &profile, code_available);
                if can_open {
                    vscode.push(profile.id.clone());
                }
                if cached {
                    vscode_cached.push(profile.id.clone());
                }
            }
            if profile.downloaded(&root.join(".removed-courses")) {
                archived.push(profile.id);
            }
        }
    }
    serde_json::to_value(Catalog {
        courses: &courses,
        installed,
        archived,
        vscode,
        vscode_cached,
        root: root.display().to_string(),
    })
    .map_err(|err| err.to_string())
}

#[tauri::command]
async fn choose_workspace(app: tauri::AppHandle, reset: bool) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let workspace = app.state::<Workspace>();
        let _operation = workspace
            .operation
            .try_lock()
            .map_err(|_| "A workspace operation is running.")?;
        let selection = if reset {
            None
        } else {
            let mut dialog = app
                .dialog()
                .file()
                .set_title("Select Course Download Folder");
            let current = workspace.root()?;
            if current.is_dir() {
                dialog = dialog.set_directory(current);
            }
            let Some(path) = dialog.blocking_pick_folder() else {
                return Ok(false);
            };
            let path = path.into_path().map_err(|err| err.to_string())?;
            let path = path.canonicalize().map_err(|err| err.to_string())?;
            if cfg!(debug_assertions)
                && workspace.default_root.parent() == Some(path.as_path())
                && workspace
                    .default_root
                    .file_name()
                    .is_some_and(|name| name == "courses")
            {
                None
            } else {
                Some(path)
            }
        };
        let destination = selection.as_ref().unwrap_or(&workspace.default_root);
        fs::create_dir_all(destination)
            .map_err(|err| format!("Cannot create {}: {err}", destination.display()))?;
        tempfile::NamedTempFile::new_in(destination)
            .map_err(|err| format!("Cannot write to {}: {err}", destination.display()))?;
        let data = serde_json::to_vec(&selection).map_err(|err| err.to_string())?;
        let mut root = workspace
            .root
            .lock()
            .map_err(|_| "Workspace selection unavailable.")?;
        let directory = workspace
            .settings
            .parent()
            .ok_or("Missing settings directory.")?;
        fs::create_dir_all(directory).map_err(|err| err.to_string())?;
        write_file(&workspace.settings, &data)?;
        *root = selection.unwrap_or_else(|| workspace.default_root.clone());
        Ok(true)
    })
    .await
    .map_err(|err| err.to_string())?
}

fn real_directory(path: &Path) -> Result<bool, String> {
    match fs::symlink_metadata(path) {
        Ok(metadata) if metadata.is_dir() => Ok(true),
        Ok(_) => Err(format!(
            "Expected a regular directory at {}.",
            path.display()
        )),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(false),
        Err(err) => Err(err.to_string()),
    }
}

fn move_downloads(root: &Path, profiles: &[Profile], restore: bool) -> Result<(), String> {
    let archive = root.join(".removed-courses");
    if restore && !real_directory(&archive)? {
        return Err("No removed course to restore.".into());
    }
    let mut moves = Vec::new();
    for profile in profiles {
        let active = profile.directory(root);
        let removed = archive.join(&profile.id);
        let (from, to) = if restore {
            (removed, active)
        } else {
            (active, removed)
        };
        if !real_directory(&from)? || !from.join("your_program.sh").is_file() {
            return Err(format!("No downloaded starter at {}.", from.display()));
        }
        if real_directory(&to)? {
            return Err(format!("A workspace already exists at {}.", to.display()));
        }
        moves.push((from, to));
    }
    if !real_directory(&archive)? {
        fs::create_dir(&archive).map_err(|err| err.to_string())?;
    }
    storage::relocate(&moves)
}

#[tauri::command]
async fn manage_download(
    app: tauri::AppHandle,
    course: Option<String>,
    profile: Option<String>,
    restore: bool,
    remove_vscode: Option<bool>,
) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let workspace = app.state::<Workspace>();
        relocate_downloads(
            &workspace,
            course.as_deref(),
            profile.as_deref(),
            restore,
            remove_vscode.unwrap_or(false),
        )
    })
    .await
    .map_err(|err| err.to_string())?
}

fn relocate_downloads(
    workspace: &Workspace,
    course: Option<&str>,
    profile: Option<&str>,
    restore: bool,
    remove_vscode: bool,
) -> Result<Vec<String>, String> {
    let _operation = workspace
        .operation
        .try_lock()
        .map_err(|_| "A workspace operation is running.")?;
    let root = workspace.root()?;
    let profiles = match (course, profile, restore) {
        (None, Some(id), _) => vec![workspace.profile(id)?],
        (Some(id), None, false) => {
            let courses = workspace.courses(&root)?;
            let course = courses
                .iter()
                .find(|course| course.id == id)
                .ok_or("Unknown course.")?;
            course
                .languages
                .iter()
                .map(|language| Profile::new(course, language))
                .filter(|profile| profile.downloaded(&root))
                .collect()
        }
        _ => return Err("Choose a course or a language workspace.".into()),
    };
    if profiles.is_empty() {
        return Err("This course has no downloaded workspaces.".into());
    }
    let extension_cleanup = if remove_vscode && !restore {
        Some(workspace.courses(&root)?)
    } else {
        None
    };
    let _lock = platform::lock_workspace(&root)?;
    move_downloads(&root, &profiles, restore)?;
    let mut warnings = Vec::new();
    if let Some(courses) = extension_cleanup {
        for extension in toolchains::unused_extensions(&root, &profiles, &courses) {
            if let Err(error) = toolchains::remove_extension(&root, extension) {
                warnings.push(format!("{extension}: {error}"));
            }
        }
    }
    Ok(warnings)
}

#[derive(Serialize)]
struct WorkspaceStatus {
    root: String,
    ready: bool,
    completed: Vec<String>,
    files: Vec<String>,
}

#[derive(Serialize)]
struct TestCase<'a> {
    slug: &'a str,
    title: &'a str,
    tester_log_prefix: String,
}

#[derive(Serialize)]
struct TestResult {
    passed: bool,
    completed: Vec<String>,
}

fn progress_path(root: &Path, profile: &str) -> PathBuf {
    root.join(".build").join(format!("{profile}-progress.json"))
}

fn read_progress(root: &Path, profile: &str) -> Result<Vec<String>, String> {
    let path = progress_path(root, profile);
    match fs::read_to_string(&path) {
        Ok(data) => {
            serde_json::from_str(&data).map_err(|err| format!("Could not read progress: {err}"))
        }
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Ok(Vec::new()),
        Err(err) => Err(format!("Could not read {}: {err}", path.display())),
    }
}

fn write_file(path: &Path, content: &[u8]) -> Result<(), String> {
    let directory = path.parent().ok_or("Missing parent directory.")?;
    let mut temp = tempfile::NamedTempFile::new_in(directory).map_err(|err| err.to_string())?;
    temp.write_all(content).map_err(|err| err.to_string())?;
    temp.persist(path)
        .map_err(|err| format!("Could not save {}: {err}", path.display()))?;
    Ok(())
}

fn source_dir(root: &Path, profile: &Profile) -> Result<PathBuf, String> {
    let canonical_root = root.canonicalize().map_err(|err| err.to_string())?;
    let parent = Path::new(&profile.language.entry)
        .parent()
        .ok_or("Missing source folder.")?;
    let relative = Path::new(&profile.id).join(parent);
    let directory = root
        .join(&relative)
        .canonicalize()
        .map_err(|err| err.to_string())?;
    if directory == canonical_root.join(&relative) {
        Ok(directory)
    } else {
        Err("The source directory must be inside this workspace.".into())
    }
}

fn source_path(root: &Path, profile: &Profile, name: &str) -> Result<PathBuf, String> {
    let (stem, extension) = name.rsplit_once('.').ok_or("Choose a source file.")?;
    if extension != profile.language.extension {
        return Err(format!("Choose a .{} file.", profile.language.extension));
    }
    if stem.is_empty()
        || !stem
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || byte == b'_')
    {
        return Err("Use letters, numbers and underscores in source filenames.".into());
    }
    let file = source_dir(root, profile)?.join(name);
    if file.is_symlink() || (file.exists() && !file.is_file()) {
        return Err("Choose a regular source file.".into());
    }
    Ok(file)
}

fn source_files(root: &Path, profile: &Profile) -> Result<Vec<String>, String> {
    let mut files = Vec::new();
    for entry in fs::read_dir(source_dir(root, profile)?).map_err(|err| err.to_string())? {
        let entry = entry.map_err(|err| err.to_string())?;
        if !entry.file_type().map_err(|err| err.to_string())?.is_file() {
            continue;
        }
        if let Some(name) = entry.file_name().to_str() {
            if source_path(root, profile, name).is_ok() && !name.ends_with("_test.go") {
                files.push(name.to_owned());
            }
        }
    }
    files.sort();
    if let Some(position) = files
        .iter()
        .position(|name| profile.language.entry.ends_with(&format!("/{name}")))
    {
        files.swap(0, position);
    }
    Ok(files)
}

#[tauri::command]
fn workspace_status(workspace: State<Workspace>, profile: &str) -> Result<WorkspaceStatus, String> {
    let root = &workspace.root()?;
    let profile = workspace.profile(profile)?;
    let ready = profile.ready(root);
    Ok(WorkspaceStatus {
        root: profile.directory(root).display().to_string(),
        ready,
        completed: read_progress(root, &profile.id)?,
        files: if ready {
            source_files(root, &profile)?
        } else {
            Vec::new()
        },
    })
}

#[tauri::command]
fn read_stage(
    workspace: State<Workspace>,
    profile: &str,
    slug: &str,
    locale: &str,
) -> Result<translations::StageText, String> {
    let root = workspace.root()?;
    let profile = workspace.profile_at(&root, profile)?;
    translations::read(&root, &profile, profile.stage(slug)?, locale)
}

// The upstream descriptions use standalone template sections for language-specific paragraphs.
fn instructions(markdown: &str, language: &str) -> String {
    let mut visibility = vec![true];
    let mut output = String::new();
    for line in markdown.lines() {
        match line
            .trim()
            .strip_prefix("{{")
            .and_then(|tag| tag.strip_suffix("}}"))
        {
            Some(tag) if tag.starts_with('/') && visibility.len() > 1 => {
                visibility.pop();
            }
            Some(tag) if tag.starts_with('#') || tag.starts_with('^') => {
                let name = &tag[1..];
                let enabled =
                    name == "reader_is_bot" || name.strip_prefix("lang_is_") == Some(language);
                visibility
                    .push(visibility.last() == Some(&true) && (enabled == tag.starts_with('#')));
            }
            _ if visibility.last() == Some(&true) => {
                output.push_str(line);
                output.push('\n');
            }
            _ => {}
        }
    }
    output
}

#[tauri::command]
fn read_source(workspace: State<Workspace>, profile: &str, name: &str) -> Result<String, String> {
    fs::read_to_string(source_path(
        &workspace.root()?,
        &workspace.profile(profile)?,
        name,
    )?)
    .map_err(|err| err.to_string())
}

#[tauri::command]
fn save_source(
    workspace: State<Workspace>,
    profile: &str,
    name: &str,
    content: &str,
    expected: &str,
) -> Result<(), String> {
    let _operation = workspace
        .operation
        .try_lock()
        .map_err(|_| "A workspace operation is running.")?;
    let path = source_path(&workspace.root()?, &workspace.profile(profile)?, name)?;
    let current = fs::read_to_string(&path).map_err(|err| err.to_string())?;
    if current != expected {
        return Err("This file changed on disk. Copy your edits before reopening it.".into());
    }
    write_file(&path, content.as_bytes())
}

#[tauri::command]
fn create_source(workspace: State<Workspace>, profile: &str, name: &str) -> Result<(), String> {
    let _operation = workspace
        .operation
        .try_lock()
        .map_err(|_| "A workspace operation is running.")?;
    if name.ends_with("_test.go") || name.starts_with('_') {
        return Err("Choose a filename for a regular source file.".into());
    }
    let path = source_path(&workspace.root()?, &workspace.profile(profile)?, name)?;
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(path)
        .map_err(|err| err.to_string())?;
    let starter = if name.ends_with(".go") {
        b"package main\n".as_slice()
    } else {
        b"\n".as_slice()
    };
    file.write_all(starter).map_err(|err| err.to_string())
}

#[tauri::command]
fn open_reference(url: &str) -> Result<(), String> {
    let url = tauri::Url::parse(url).map_err(|_| "Invalid reference URL.")?;
    if url.scheme() != "https" || url.host().is_none() {
        return Err("Only HTTPS course references can be opened.".into());
    }
    open::that_detached(url.as_str())
        .map_err(|err| format!("Could not open the reference in your browser: {err}"))
}

#[tauri::command]
fn open_workspace(workspace: State<Workspace>, profile: &str) -> Result<(), String> {
    let path = workspace.profile(profile)?.directory(&workspace.root()?);
    if !path.is_dir() {
        return Err("Download this workspace first.".into());
    }
    open::that_detached(path).map_err(|err| format!("Could not open workspace folder: {err}"))
}

struct ScriptResult {
    passed: bool,
    completed_stages: Vec<usize>,
}

fn run_script(
    root: &Path,
    profile: &Profile,
    script: &str,
    args: &[&str],
    log: Channel<String>,
) -> Result<ScriptResult, String> {
    let _lock = platform::lock_workspace(root)?;
    let checkout = platform::checkout_path(root, &profile.upstream_dir(root))?;
    let (mut command, shell_root) = platform::shell(root)?;
    let bootstrap = r#"exec 2>&1
export AUTOCRAFTER_UPSTREAM_DIR="$1/$2"
export AUTOCRAFTER_TESTER_REVISION="$3"
workspace=$1
shift 3
set -- "$workspace" "$@"
"#;
    let mut child = command
        .arg("-c")
        .arg(format!("{bootstrap}\n{COURSE_TOOLS}\n{script}"))
        .arg("autocrafter")
        .arg(shell_root)
        .arg(checkout)
        .arg(&profile.course.tester_revision)
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|err| format!("Could not start the workspace command: {err}"))?;
    let output = child.stdout.take().expect("stdout is piped");
    let mut errors = child.stderr.take().expect("stderr is piped");
    let errors = std::thread::spawn(move || {
        let mut bytes = Vec::new();
        let _ = errors.read_to_end(&mut bytes);
        bytes
    });
    let mut reader = BufReader::new(output);
    let mut line = Vec::new();
    let mut completed_stages = Vec::new();
    let mut cargo = (script == RUN_SCRIPT && profile.language.id == "rust")
        .then(platform::CargoWarnings::default);
    loop {
        line.clear();
        match reader.read_until(b'\n', &mut line) {
            Ok(0) => break,
            Ok(_) => {
                let raw_text = String::from_utf8_lossy(&line);
                let text = platform::log_line(&raw_text);
                if let Some(cargo) = &mut cargo {
                    if cargo.collects(&text) {
                        continue;
                    }
                    if let Some(summary) = cargo.take_summary() {
                        let _ = log.send(summary);
                        if cargo.collects(&text) {
                            continue;
                        }
                    }
                }
                if let Some(number) = text
                    .trim()
                    .strip_prefix("[stage-")
                    .and_then(|text| text.strip_suffix("] Test passed."))
                    .and_then(|text| text.parse::<usize>().ok())
                {
                    completed_stages.push(number);
                }
                let output_line = if script == RUN_SCRIPT {
                    platform::ansi_log_line(&raw_text)
                } else {
                    text
                };
                let _ = log.send(output_line.into_owned());
            }
            Err(err) => {
                let _ = child.kill();
                let _ = child.wait();
                let _ = errors.join();
                return Err(format!("Could not read command output: {err}"));
            }
        }
    }
    if let Some(summary) = cargo.and_then(|mut warnings| warnings.take_summary()) {
        let _ = log.send(summary);
    }
    let status = child.wait().map_err(|err| err.to_string())?;
    if let Ok(bytes) = errors.join() {
        let message = platform::command_error(&bytes);
        if !message.trim().is_empty() {
            let _ = log.send(message);
        }
    }
    Ok(ScriptResult {
        passed: status.success(),
        completed_stages,
    })
}

fn configure_language_toolchain(
    root: &Path,
    profile: &Profile,
    log: Channel<String>,
) -> Vec<String> {
    let mut warnings = Vec::new();
    match toolchains::for_language(&profile.language.id) {
        Ok(toolchain) => {
            let runtime = profile.language.runtime.join(" ");
            let mut args = vec![
                profile.id.as_str(),
                &profile.language.id,
                &toolchain.server[0],
                &toolchain.setup,
                &runtime,
            ];
            args.extend(toolchain.tools.iter().map(String::as_str));
            match run_script(root, profile, ENVIRONMENT_SCRIPT, &args, log.clone()) {
                Ok(result) if result.passed => {}
                Ok(_) => warnings.push(
                    "The environment setup did not finish. See the output log for details."
                        .to_owned(),
                ),
                Err(error) => warnings.push(error),
            }
            if let Some(extension) = &toolchain.extension {
                let _ = log.send(format!(
                    "Preparing VS Code language support: {extension}…\n"
                ));
                match toolchains::prepare_extension(root, extension) {
                    Ok(toolchains::ExtensionSetup::Cached) => {
                        let _ = log.send(format!(
                            "Cached {extension} as a VSIX for installation in VS Code.\n"
                        ));
                    }
                    Ok(toolchains::ExtensionSetup::Reused) => {
                        let _ = log.send(format!(
                            "Reusing {extension} from your VS Code installation.\n"
                        ));
                    }
                    Ok(toolchains::ExtensionSetup::Scoped) => {}
                    Err(error) => {
                        warnings.push(format!("Could not configure {extension}: {error}"))
                    }
                }
            }
        }
        Err(error) => warnings.push(error),
    }
    warnings
}

#[tauri::command]
async fn prepare_workspace(
    app: tauri::AppHandle,
    profile: String,
    log: Channel<String>,
) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let workspace = app.state::<Workspace>();
        let _operation = workspace
            .operation
            .try_lock()
            .map_err(|_| "A workspace operation is running.")?;
        let profile = workspace.profile(&profile)?;
        let course = &profile.course;
        let mut args = vec![
            course.repository.as_str(),
            &course.revision,
            &course.tester,
            &course.tester_revision,
            &profile.id,
            &profile.language.id,
            &profile.language.entry,
        ];
        args.extend(profile.language.runtime.iter().map(String::as_str));
        let root = workspace.root()?;
        if profile.downloaded(&root.join(".removed-courses")) && !profile.downloaded(&root) {
            return Err("Restore this removed workspace from the course library.".into());
        }
        if !run_script(&root, &profile, SETUP_SCRIPT, &args, log.clone())?.passed {
            return Err("Setup failed. See the output for details.".into());
        }
        Ok(configure_language_toolchain(&root, &profile, log))
    })
    .await
    .map_err(|err| err.to_string())?
}

#[tauri::command]
async fn install_language_support(
    app: tauri::AppHandle,
    profile: String,
    log: Channel<String>,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let workspace = app.state::<Workspace>();
        let _operation = workspace
            .operation
            .try_lock()
            .map_err(|_| "A workspace operation is running.")?;
        let profile = workspace.profile(&profile)?;
        let root = workspace.root()?;
        if !profile.downloaded(&root) {
            return Err("Download this workspace first.".into());
        }
        let warnings = configure_language_toolchain(&root, &profile, log);
        if warnings.is_empty() {
            Ok(())
        } else {
            Err(warnings.join("\n"))
        }
    })
    .await
    .map_err(|err| err.to_string())?
}

#[tauri::command]
async fn run_stage(
    app: tauri::AppHandle,
    profile: String,
    slug: String,
    log: Channel<String>,
) -> Result<TestResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let workspace = app.state::<Workspace>();
        let _operation = workspace
            .operation
            .try_lock()
            .map_err(|_| "A workspace operation is running.")?;
        let profile = workspace.profile(&profile)?;
        let stages = profile.test_stages(&slug)?;
        let cases: Vec<_> = stages
            .iter()
            .enumerate()
            .map(|(index, stage)| TestCase {
                slug: &stage.slug,
                title: &stage.title,
                tester_log_prefix: format!("stage-{}", index + 1),
            })
            .collect();
        let json = serde_json::to_string(&cases).map_err(|err| err.to_string())?;
        let root = workspace.root()?;
        let mut completed = read_progress(&root, &profile.id)?;
        let port = profile
            .course
            .port
            .map(|port| port.to_string())
            .unwrap_or_default();
        let mut args = vec![profile.course.tester.as_str(), &profile.id, &port, &json];
        args.extend(profile.language.runtime.iter().map(String::as_str));
        let result = run_script(&root, &profile, RUN_SCRIPT, &args, log)?;
        let previous = completed.len();
        for (index, stage) in stages.iter().enumerate() {
            if (result.passed || result.completed_stages.contains(&(index + 1)))
                && !completed.contains(&stage.slug)
            {
                completed.push(stage.slug.clone());
            }
        }
        if completed.len() != previous {
            let progress = serde_json::to_vec_pretty(&completed).map_err(|err| err.to_string())?;
            write_file(&progress_path(&root, &profile.id), &progress)?;
        }
        Ok(TestResult {
            passed: result.passed,
            completed,
        })
    })
    .await
    .map_err(|err| err.to_string())?
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .setup(|app| {
            let courses: Vec<Course> = serde_json::from_str(CATALOG)?;
            let project = Path::new(env!("CARGO_MANIFEST_DIR"))
                .parent()
                .expect("project directory");
            let override_root = std::env::var_os("AUTOCRAFTER_WORKSPACE")
                .map(std::path::absolute)
                .transpose()?;
            let uses_dev_default = cfg!(debug_assertions)
                && override_root.as_ref().is_none_or(|path| {
                    path == project
                        || path
                            .canonicalize()
                            .is_ok_and(|canonical| canonical == project)
                });
            let (default_root, legacy_root) = if uses_dev_default {
                (project.join("courses"), Some(project.to_path_buf()))
            } else if let Some(path) = override_root {
                (path, None)
            } else {
                (
                    platform::default_installed_courses(&app.path().app_data_dir()?)?,
                    Some(app.path().app_data_dir()?.join("workspace")),
                )
            };
            let settings = app.path().app_config_dir()?.join("workspace.json");
            let custom = match fs::read_to_string(&settings) {
                Ok(data) => serde_json::from_str::<Option<PathBuf>>(&data)?
                    .filter(|path| path.is_absolute()),
                Err(err) if err.kind() == std::io::ErrorKind::NotFound => None,
                Err(err) => return Err(err.into()),
            };
            let root = if let Some(legacy) = legacy_root.as_ref().filter(|legacy| {
                custom
                    .as_ref()
                    .is_none_or(|path| path == *legacy || path == &default_root)
            }) {
                match storage::migrate(legacy, &default_root, &courses) {
                    Ok(()) => default_root.clone(),
                    Err(err) => {
                        eprintln!("Could not migrate existing courses: {err}");
                        if cfg!(debug_assertions) {
                            default_root.clone()
                        } else {
                            legacy.clone()
                        }
                    }
                }
            } else {
                custom.unwrap_or_else(|| default_root.clone())
            };
            app.manage(llm::Llm::new(settings.with_file_name("llm.json")));
            app.manage(language_server::LanguageServers::default());
            app.manage(Workspace {
                root: Mutex::new(root),
                default_root,
                settings,
                courses,
                operation: Mutex::new(()),
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            course_catalog,
            upstream::search_upstream,
            upstream::inspect_upstream,
            choose_workspace,
            manage_download,
            workspace_status,
            open_workspace,
            toolchains::open_course_vscode,
            read_stage,
            translations::translate_stage,
            llm::llm_settings,
            llm::save_llm_provider,
            llm::remove_llm_provider,
            llm::fetch_llm_models,
            llm::set_document_translation,
            download::test_download_connectivity,
            read_source,
            language_server::start_language_server,
            language_server::send_language_message,
            language_server::send_language_messages,
            language_server::stop_language_server,
            save_source,
            create_source,
            open_reference,
            prepare_workspace,
            install_language_support,
            run_stage
        ])
        .build(tauri::generate_context!())
        .expect("could not start AutoCrafter")
        .run(|app, event| {
            if matches!(event, tauri::RunEvent::Exit) {
                app.state::<language_server::LanguageServers>().stop_all();
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    fn workspace() -> Workspace {
        Workspace {
            root: Mutex::new(PathBuf::new()),
            default_root: PathBuf::new(),
            settings: PathBuf::new(),
            courses: serde_json::from_str(CATALOG).expect("valid embedded catalog"),
            operation: Mutex::new(()),
        }
    }

    #[test]
    fn existing_redis_go_profile_and_first_two_stages_are_compatible() {
        let workspace = workspace();
        let profile = workspace.profile("redis-go").unwrap();
        assert_eq!(profile.language.entry, "app/main.go");
        assert_eq!(
            profile
                .test_stages("rg2")
                .unwrap()
                .iter()
                .map(|stage| stage.slug.as_str())
                .collect::<Vec<_>>(),
            ["jm1", "rg2"]
        );
        assert!(workspace.profile("../redis-go").is_err());
    }

    #[test]
    fn geospatial_requires_base_and_sorted_sets_only() {
        let workspace = workspace();
        let profile = workspace.profile("redis-python").unwrap();
        let plan = profile.test_stages("zt4").unwrap();
        let expected: Vec<&str> = profile
            .course
            .tracks
            .iter()
            .filter(|track| matches!(track.id.as_str(), "base" | "sorted-sets"))
            .flat_map(|track| track.stages.iter().map(|stage| stage.slug.as_str()))
            .chain(["zt4"])
            .collect();
        assert_eq!(
            plan.iter()
                .map(|stage| stage.slug.as_str())
                .collect::<Vec<_>>(),
            expected
        );
        assert!(profile.test_stages("at4").is_err());
    }

    #[test]
    fn renders_only_the_selected_languages_instructions() {
        let markdown = "shared\n{{#lang_is_python}}\npython\n{{/lang_is_python}}\n{{^lang_is_python}}\nother\n{{/lang_is_python}}";
        assert_eq!(instructions(markdown, "python"), "shared\npython\n");
        assert_eq!(instructions(markdown, "go"), "shared\nother\n");
    }

    #[test]
    fn rust_sources_are_read_from_the_starters_actual_directory() {
        let workspace = workspace();
        let root = tempfile::tempdir().unwrap();
        let profile = workspace.profile("redis-rust").unwrap();
        let sources = profile.directory(root.path()).join("src");
        fs::create_dir_all(&sources).unwrap();
        fs::write(sources.join("main.rs"), "fn main() {}").unwrap();
        fs::write(sources.join("redis.rs"), "").unwrap();
        assert_eq!(
            source_files(root.path(), &profile).unwrap(),
            ["main.rs", "redis.rs"]
        );
        assert!(source_path(root.path(), &profile, "../main.rs").is_err());
    }

    #[test]
    fn removing_and_restoring_a_course_keeps_files_and_progress() {
        let workspace = workspace();
        let directory = tempfile::tempdir().unwrap();
        let root = directory.path();
        let profiles = [
            workspace.profile("redis-go").unwrap(),
            workspace.profile("redis-rust").unwrap(),
        ];
        for profile in &profiles {
            let path = profile.directory(root);
            fs::create_dir(&path).unwrap();
            fs::write(path.join("your_program.sh"), "starter").unwrap();
        }
        fs::create_dir(root.join(".build")).unwrap();
        let progress = progress_path(root, &profiles[0].id);
        fs::write(&progress, "[\"jm1\"]").unwrap();

        move_downloads(root, &profiles, false).unwrap();
        assert!(profiles.iter().all(|profile| !profile.downloaded(root)));
        assert!(profiles
            .iter()
            .all(|profile| profile.downloaded(&root.join(".removed-courses"))));
        assert_eq!(read_progress(root, &profiles[0].id).unwrap(), ["jm1"]);

        move_downloads(root, &profiles, true).unwrap();
        assert!(profiles.iter().all(|profile| profile.downloaded(root)));
        assert_eq!(
            fs::read_to_string(profiles[1].directory(root).join("your_program.sh")).unwrap(),
            "starter"
        );
    }

    #[cfg(unix)]
    #[test]
    fn removal_rejects_symlinked_starters_without_moving_other_profiles() {
        let workspace = workspace();
        let directory = tempfile::tempdir().unwrap();
        let root = directory.path();
        let profiles = [
            workspace.profile("redis-go").unwrap(),
            workspace.profile("redis-rust").unwrap(),
        ];
        let starter = profiles[0].directory(root);
        fs::create_dir(&starter).unwrap();
        fs::write(starter.join("your_program.sh"), "starter").unwrap();
        std::os::unix::fs::symlink(&starter, profiles[1].directory(root)).unwrap();

        assert!(move_downloads(root, &profiles, false).is_err());
        assert!(starter.join("your_program.sh").is_file());
        assert!(!root.join(".removed-courses").exists());
    }
}
