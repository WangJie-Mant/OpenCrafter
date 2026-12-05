use serde::{Deserialize, Serialize};
use std::{
    fs,
    io::{BufRead, BufReader, Write},
    path::{Path, PathBuf},
    process::{Command, Stdio},
    sync::Mutex,
};
use tauri::{ipc::Channel, Manager, State};

const CATALOG: &str = include_str!("../../courses/catalog.json");
const SETUP_SCRIPT: &str = include_str!("../../scripts/setup-course.sh");
const RUN_SCRIPT: &str = include_str!("../../scripts/run-course.sh");

struct Workspace {
    root: PathBuf,
    courses: Vec<Course>,
    operation: Mutex<()>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct Course {
    id: String,
    title: String,
    short_name: String,
    repository: String,
    revision: String,
    tester: String,
    tester_revision: String,
    port: u16,
    languages: Vec<Language>,
    tracks: Vec<Track>,
}

#[derive(Deserialize, Serialize)]
struct Language {
    id: String,
    title: String,
    extension: String,
    entry: String,
}

#[derive(Deserialize, Serialize)]
struct Track {
    id: String,
    title: String,
    prerequisites: Vec<String>,
    stages: Vec<Stage>,
}

#[derive(Deserialize, Serialize)]
struct Stage {
    slug: String,
    title: String,
    file: String,
}

struct Profile<'a> {
    id: String,
    course: &'a Course,
    language: &'a Language,
}

impl Workspace {
    fn profile(&self, id: &str) -> Result<Profile<'_>, String> {
        self.courses
            .iter()
            .find_map(|course| {
                course.languages.iter().find_map(|language| {
                    let key = format!("{}-{}", course.id, language.id);
                    (key == id).then_some(Profile {
                        id: key,
                        course,
                        language,
                    })
                })
            })
            .ok_or_else(|| "Unknown course or language.".into())
    }
}

impl Profile<'_> {
    fn directory(&self, root: &Path) -> PathBuf {
        root.join(&self.id)
    }

    fn ready(&self, root: &Path) -> bool {
        self.directory(root).join(&self.language.entry).is_file()
            && self.directory(root).join("your_program.sh").is_file()
            && root
                .join("upstream")
                .join(&self.course.repository)
                .join("course-definition.yml")
                .is_file()
            && root
                .join("upstream")
                .join(&self.course.tester)
                .join("go.mod")
                .is_file()
            && root.join(".tools/go/bin/go").is_file()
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
}

#[tauri::command]
fn course_catalog(workspace: State<Workspace>) -> Result<serde_json::Value, String> {
    let mut installed = Vec::new();
    for course in &workspace.courses {
        for language in &course.languages {
            let id = format!("{}-{}", course.id, language.id);
            if workspace.profile(&id)?.ready(&workspace.root) {
                installed.push(id);
            }
        }
    }
    serde_json::to_value(Catalog {
        courses: &workspace.courses,
        installed,
    })
    .map_err(|err| err.to_string())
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
    let relative = Path::new(&profile.id).join("app");
    let directory = root
        .join(&relative)
        .canonicalize()
        .map_err(|err| err.to_string())?;
    if directory == canonical_root.join(&relative) {
        Ok(directory)
    } else {
        Err("The app directory must be inside this workspace.".into())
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
    let root = &workspace.root;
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
fn read_stage(workspace: State<Workspace>, profile: &str, slug: &str) -> Result<String, String> {
    let profile = workspace.profile(profile)?;
    let stage = profile
        .course
        .tracks
        .iter()
        .flat_map(|track| &track.stages)
        .find(|stage| stage.slug == slug)
        .ok_or("Unknown stage.")?;
    let path = workspace
        .root
        .join("upstream")
        .join(&profile.course.repository)
        .join("stage_descriptions")
        .join(&stage.file);
    fs::read_to_string(path)
        .map(|markdown| instructions(&markdown, &profile.language.id))
        .map_err(|err| format!("Could not open stage instructions: {err}"))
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
        &workspace.root,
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
    let path = source_path(&workspace.root, &workspace.profile(profile)?, name)?;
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
    let path = source_path(&workspace.root, &workspace.profile(profile)?, name)?;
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
    Command::new("/usr/bin/open")
        .arg(url.as_str())
        .status()
        .map_err(|err| err.to_string())?
        .success()
        .then_some(())
        .ok_or_else(|| "Could not open the reference in your browser.".into())
}

#[tauri::command]
fn open_workspace(workspace: State<Workspace>, profile: &str) -> Result<(), String> {
    let path = workspace.profile(profile)?.directory(&workspace.root);
    if !path.is_dir() {
        return Err("Download this workspace first.".into());
    }
    Command::new("/usr/bin/open")
        .arg(path)
        .status()
        .map_err(|err| err.to_string())?
        .success()
        .then_some(())
        .ok_or_else(|| "Could not open workspace folder.".into())
}

struct ScriptResult {
    passed: bool,
    completed_stages: Vec<usize>,
}

fn run_script(
    root: &Path,
    script: &str,
    args: &[&str],
    log: Channel<String>,
) -> Result<ScriptResult, String> {
    let build = root.join(".build");
    fs::create_dir_all(&build).map_err(|err| err.to_string())?;
    let mut child = Command::new("/usr/bin/lockf")
        .args(["-k", "-t", "0"])
        .arg(build.join("workspace.lock"))
        .arg("/bin/sh")
        .arg("-c")
        .arg(format!("exec 2>&1\n{script}"))
        .arg("autocrafter")
        .arg(root)
        .args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .spawn()
        .map_err(|err| format!("Could not start the workspace command: {err}"))?;
    let output = child.stdout.take().expect("stdout is piped");
    let mut reader = BufReader::new(output);
    let mut line = Vec::new();
    let mut completed_stages = Vec::new();
    loop {
        match reader.read_until(b'\n', &mut line) {
            Ok(0) => break,
            Ok(_) => {
                let text = String::from_utf8_lossy(&line);
                if let Some(number) = text
                    .trim()
                    .strip_prefix("[stage-")
                    .and_then(|text| text.strip_suffix("] Test passed."))
                    .and_then(|text| text.parse::<usize>().ok())
                {
                    completed_stages.push(number);
                }
                let _ = log.send(text.into_owned());
                line.clear();
            }
            Err(err) => {
                let _ = child.kill();
                let _ = child.wait();
                return Err(format!("Could not read command output: {err}"));
            }
        }
    }
    child
        .wait()
        .map(|status| ScriptResult {
            passed: status.success(),
            completed_stages,
        })
        .map_err(|err| err.to_string())
}

#[tauri::command]
async fn prepare_workspace(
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
        let course = profile.course;
        let args = [
            course.repository.as_str(),
            &course.revision,
            &course.tester,
            &course.tester_revision,
            &profile.id,
            &profile.language.id,
            &profile.language.entry,
        ];
        if run_script(&workspace.root, SETUP_SCRIPT, &args, log)?.passed {
            Ok(())
        } else {
            Err("Setup failed. See the output for details.".into())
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
        let mut completed = read_progress(&workspace.root, &profile.id)?;
        let result = run_script(
            &workspace.root,
            RUN_SCRIPT,
            &[
                &profile.course.tester,
                &profile.id,
                &profile.course.port.to_string(),
                &json,
            ],
            log,
        )?;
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
            write_file(&progress_path(&workspace.root, &profile.id), &progress)?;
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
        .setup(|app| {
            let root = if let Some(path) = std::env::var_os("AUTOCRAFTER_WORKSPACE") {
                std::path::absolute(path)?
            } else {
                app.path().app_data_dir()?.join("workspace")
            };
            app.manage(Workspace {
                root,
                courses: serde_json::from_str(CATALOG)?,
                operation: Mutex::new(()),
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            course_catalog,
            workspace_status,
            open_workspace,
            read_stage,
            read_source,
            save_source,
            create_source,
            open_reference,
            prepare_workspace,
            run_stage
        ])
        .run(tauri::generate_context!())
        .expect("could not start AutoCrafter");
}

#[cfg(test)]
mod tests {
    use super::*;

    fn workspace() -> Workspace {
        Workspace {
            root: PathBuf::new(),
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
}
