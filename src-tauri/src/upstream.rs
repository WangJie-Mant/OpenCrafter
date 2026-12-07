use crate::{write_file, Course, Language, Stage, Track, Workspace};
use regex::Regex;
use serde::{de::DeserializeOwned, Deserialize, Serialize};
use std::{
    collections::{BTreeMap, BTreeSet},
    fs,
    path::{Path, PathBuf},
    sync::LazyLock,
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::Manager;

#[cfg(test)]
use std::process::Command;

const API: &str = "https://api.github.com";
const RAW: &str = "https://raw.githubusercontent.com";
const ORG: &str = "codecrafters-io";
const CACHE_AGE: Duration = Duration::from_secs(6 * 60 * 60);
const LANGUAGES: &str = include_str!("../../catalog/languages.json");

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Listing {
    id: String,
    title: String,
    repository: String,
    tester: Option<String>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Search {
    courses: Vec<Listing>,
    updated_at: u64,
    warning: Option<String>,
}

#[derive(Deserialize)]
struct Repo {
    name: String,
    description: Option<String>,
    archived: bool,
    fork: bool,
}

fn slug(value: &str) -> bool {
    !value.is_empty()
        && value.len() <= 80
        && value.split('-').all(|part| {
            !part.is_empty()
                && part
                    .bytes()
                    .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
        })
}

fn pin(value: &str) -> bool {
    value.len() == 40
        && value
            .bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}

fn safe_path(value: &str) -> bool {
    value.split('/').all(|part| {
        !part.is_empty()
            && part != "."
            && part != ".."
            && part
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || b"._-".contains(&b))
    })
}

fn fetch(url: &str) -> Result<Vec<u8>, String> {
    crate::download::get(url, Duration::from_secs(18), 12_000_000)?
        .ok_or_else(|| format!("GitHub returned HTTP 404 for {url}."))
}

fn api<T: DeserializeOwned>(path: &str) -> Result<T, String> {
    serde_json::from_slice(&fetch(&format!("{API}{path}"))?)
        .map_err(|e| format!("Unexpected GitHub response: {e}"))
}

fn get_file(repo: &str, sha: &str, path: &str) -> Result<Vec<u8>, String> {
    fetch(&format!("{RAW}/{ORG}/{repo}/{sha}/{path}"))
}

fn discover(repos: Vec<Repo>) -> Vec<Listing> {
    let repos: BTreeMap<_, _> = repos
        .into_iter()
        .filter(|repo| !repo.archived && !repo.fork && slug(&repo.name))
        .map(|repo| (repo.name, repo.description))
        .collect();
    repos
        .iter()
        .filter_map(|(repository, description)| {
            let id = repository.strip_prefix("build-your-own-")?;
            if matches!(id, "x" | "dummy" | "writers-stg") || id.starts_with("course-slug-") {
                return None;
            }
            let tester = format!("{id}-tester");
            let title = description
                .as_deref()
                .map(str::trim)
                .filter(|s| s.to_ascii_lowercase().starts_with("build your own "))
                .map(|s| s.trim_matches('"').to_owned())
                .unwrap_or_else(|| format!("Build your own {}", id.replace('-', " ")));
            Some(Listing {
                id: id.into(),
                title,
                repository: repository.clone(),
                tester: repos.contains_key(&tester).then_some(tester),
            })
        })
        .collect()
}

fn latest_index() -> Result<Vec<Listing>, String> {
    let mut repos = Vec::new();
    for page in 1..=20 {
        let chunk: Vec<Repo> = api(&format!(
            "/orgs/{ORG}/repos?type=public&sort=full_name&direction=asc&per_page=100&page={page}"
        ))?;
        let done = chunk.len() < 100;
        repos.extend(chunk);
        if done {
            let courses = discover(repos);
            if courses.is_empty() {
                return Err("GitHub returned an empty course index.".into());
            }
            return Ok(courses);
        }
    }
    Err("GitHub returned more repository pages than OpenCrafter can index.".into())
}

fn cache_path(workspace: &Workspace) -> PathBuf {
    workspace.settings.with_file_name("github-courses.json")
}

fn age(cache: &Search) -> Duration {
    UNIX_EPOCH
        .elapsed()
        .ok()
        .and_then(|now| now.checked_sub(Duration::from_secs(cache.updated_at)))
        .unwrap_or(CACHE_AGE)
}

fn cached_index(path: &Path) -> Option<Search> {
    serde_json::from_slice(&fs::read(path).ok()?).ok()
}

fn search(path: &Path, refresh: bool) -> Result<Search, String> {
    let cached = cached_index(path);
    if let Some(cached) = &cached {
        if !refresh && age(cached) < CACHE_AGE {
            return Ok(Search {
                courses: cached.courses.clone(),
                updated_at: cached.updated_at,
                warning: None,
            });
        }
    }
    match latest_index() {
        Ok(courses) => {
            let mut data = Search {
                courses,
                updated_at: SystemTime::now()
                    .duration_since(UNIX_EPOCH)
                    .map_err(|e| e.to_string())?
                    .as_secs(),
                warning: None,
            };
            let bytes = serde_json::to_vec(&data).map_err(|e| e.to_string())?;
            if let Err(error) = save(path, &bytes) {
                data.warning = Some(format!("Could not cache the GitHub course list: {error}"));
            }
            Ok(data)
        }
        Err(error) => cached
            .map(|mut cached| {
                cached.warning = Some(format!("Showing cached GitHub courses. {error}"));
                cached
            })
            .ok_or(error),
    }
}

fn save(path: &Path, contents: &[u8]) -> Result<(), String> {
    fs::create_dir_all(path.parent().ok_or("Missing metadata directory.")?)
        .map_err(|e| e.to_string())?;
    write_file(path, contents)
}

#[tauri::command]
pub(crate) async fn search_upstream(
    app: tauri::AppHandle,
    refresh: bool,
) -> Result<Search, String> {
    tauri::async_runtime::spawn_blocking(move || {
        search(&cache_path(&app.state::<Workspace>()), refresh)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[derive(Deserialize)]
struct Commit {
    sha: String,
}

#[derive(Deserialize)]
struct GitTree {
    tree: Vec<TreeEntry>,
    truncated: bool,
}

#[derive(Deserialize)]
struct TreeEntry {
    path: String,
    mode: String,
}

fn head(repo: &str) -> Result<String, String> {
    let commit: Commit = api(&format!("/repos/{ORG}/{repo}/commits/HEAD"))?;
    pin(&commit.sha)
        .then_some(commit.sha)
        .ok_or_else(|| format!("GitHub did not return a valid commit for {repo}."))
}

fn tree(repo: &str, revision: &str) -> Result<BTreeMap<String, String>, String> {
    let result: GitTree = api(&format!(
        "/repos/{ORG}/{repo}/git/trees/{revision}?recursive=1"
    ))?;
    if result.truncated {
        return Err(format!(
            "GitHub returned an incomplete file list for {repo}."
        ));
    }
    Ok(result
        .tree
        .into_iter()
        .filter(|entry| matches!(entry.mode.as_str(), "100644" | "100755"))
        .map(|entry| (entry.path, entry.mode))
        .collect())
}

#[derive(Deserialize)]
struct Definition {
    slug: String,
    name: String,
    short_name: String,
    languages: Vec<Named>,
    #[serde(default)]
    extensions: Vec<Named>,
    stages: Vec<DefinedStage>,
}

#[derive(Deserialize)]
struct Named {
    slug: String,
    #[serde(default)]
    name: String,
}

#[derive(Deserialize)]
struct DefinedStage {
    slug: String,
    name: String,
    primary_extension_slug: Option<String>,
}

#[derive(Deserialize)]
#[serde(untagged)]
enum Entry {
    Main(String),
    Variants(BTreeMap<String, String>),
}

#[derive(Deserialize)]
struct LanguageSpec(String, Entry, Vec<String>);

fn starter_languages(
    definition: &Definition,
    files: &BTreeMap<String, String>,
) -> Result<(Vec<Language>, Vec<String>), String> {
    let specs: BTreeMap<String, LanguageSpec> =
        serde_json::from_str(LANGUAGES).map_err(|e| e.to_string())?;
    let mut supported = Vec::new();
    let mut unavailable = Vec::new();
    let mut seen = BTreeSet::new();
    for option in &definition.languages {
        let id = &option.slug;
        if !slug(id) || !seen.insert(id) {
            return Err(format!("Invalid or duplicate starter language: {id}."));
        }
        let prefix = format!("compiled_starters/{id}/");
        let Some(LanguageSpec(title, entry, runtime)) = specs.get(id) else {
            unavailable.push(format!("{id}: unknown toolchain"));
            continue;
        };
        let path = match entry {
            Entry::Main(path) => path,
            Entry::Variants(paths) => paths
                .get(&definition.slug)
                .or_else(|| paths.get("default"))
                .ok_or("Missing default entry point.")?,
        };
        let entry = path.replace("{package}", &definition.slug.replace('-', "_"));
        if files
            .get(&format!("{prefix}your_program.sh"))
            .map(String::as_str)
            != Some("100755")
        {
            unavailable.push(format!("{id}: no executable starter launcher"));
            continue;
        }
        let (directory, filename) = entry.rsplit_once('/').ok_or("Missing starter filename.")?;
        let extension = filename
            .rsplit_once('.')
            .ok_or("Missing file extension.")?
            .1
            .to_owned();
        let entry = if files.contains_key(&format!("{prefix}{entry}")) {
            entry
        } else {
            // Rank known filenames above other files in a language's expected source folder.
            let mut alternatives: BTreeMap<u8, Vec<&str>> = BTreeMap::new();
            for relative in files.keys().filter_map(|file| file.strip_prefix(&prefix)) {
                if !safe_path(relative) || relative.split('/').any(|part| part.starts_with('.')) {
                    continue;
                }
                let (parent, name) = relative.rsplit_once('/').unwrap_or(("", relative));
                if name == filename {
                    alternatives.entry(0).or_default().push(relative);
                } else if parent == directory
                    && name
                        .rsplit_once('.')
                        .is_some_and(|(_, ext)| ext == extension)
                {
                    alternatives.entry(1).or_default().push(relative);
                }
            }
            match alternatives
                .first_key_value()
                .map(|(_, paths)| paths.as_slice())
            {
                Some([path]) => (*path).to_owned(),
                _ => {
                    unavailable.push(format!("{id}: no unambiguous entry point"));
                    continue;
                }
            }
        };
        supported.push(Language {
            id: id.clone(),
            title: title.clone(),
            extension,
            entry,
            runtime: runtime.clone(),
        });
    }
    Ok((supported, unavailable))
}

fn stage_slugs(source: &str) -> BTreeSet<&str> {
    // Match keyed Go fields in both compact and multiline literals. Consume
    // comments and quoted literals so their contents are never read as fields.
    static FIELDS: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(
            r#"(?sx)
            //[^\r\n]* | /\*.*?\*/
            | `[^`]*` | '(?:\\.|[^'\\])*'
            | \bSlug\s*:\s*"([a-z0-9-]+)"\s*[,}]
            | "(?:\\.|[^"\\])*"
            "#,
        )
        .expect("valid Go field pattern")
    });
    FIELDS
        .captures_iter(source)
        .filter_map(|field| field.get(1).map(|value| value.as_str()))
        .collect()
}

fn tracks(
    definition: &Definition,
    source: &str,
    files: &BTreeMap<String, String>,
    previous: Option<&Course>,
) -> Result<Vec<Track>, String> {
    let mut entries = vec![Track {
        id: "base".into(),
        title: "Base stages".into(),
        prerequisites: Vec::new(),
        stages: Vec::new(),
    }];
    for track in &definition.extensions {
        if !slug(&track.slug) || entries.iter().any(|it| it.id == track.slug) {
            return Err(format!("Invalid or duplicate extension: {}.", track.slug));
        }
        entries.push(Track {
            id: track.slug.clone(),
            title: track.name.clone(),
            prerequisites: vec!["base".into()],
            stages: Vec::new(),
        });
    }

    let tested = stage_slugs(source);
    let mut seen = BTreeSet::new();
    for stage in &definition.stages {
        if !slug(&stage.slug) || !seen.insert(&stage.slug) {
            return Err(format!("Invalid or duplicate stage: {}.", stage.slug));
        }
        if !tested.contains(stage.slug.as_str()) {
            continue;
        }
        let track_id = stage.primary_extension_slug.as_deref().unwrap_or("base");
        let track = entries
            .iter_mut()
            .find(|track| track.id == track_id)
            .ok_or_else(|| format!("Unknown extension {track_id} for stage {}.", stage.slug))?;
        let suffix = format!("-{}.md", stage.slug);
        let exact = format!("{}.md", stage.slug);
        let mut descriptions = files.keys().filter_map(|path| {
            let file = path.strip_prefix("stage_descriptions/")?;
            (safe_path(file) && !file.contains('/') && (file == exact || file.ends_with(&suffix)))
                .then_some(file)
        });
        let file = descriptions
            .next()
            .ok_or_else(|| format!("No published instructions for stage {}.", stage.slug))?;
        if descriptions.next().is_some() {
            return Err(format!("Multiple descriptions for stage {}.", stage.slug));
        }
        track.stages.push(Stage {
            slug: stage.slug.clone(),
            title: stage.name.clone(),
            file: file.into(),
        });
    }
    if entries[0].stages.is_empty() {
        return Err("The public tester and course definition have no matching base stages.".into());
    }
    entries.retain(|track| !track.stages.is_empty());
    if let Some(previous) = previous {
        let ids: BTreeSet<_> = entries.iter().map(|track| track.id.clone()).collect();
        for track in &mut entries {
            if let Some(known) = previous.tracks.iter().find(|known| known.id == track.id) {
                if known.prerequisites.iter().any(|id| !ids.contains(id)) {
                    return Err(format!("Missing prerequisite for extension {}.", track.id));
                }
                track.prerequisites.clone_from(&known.prerequisites);
            }
        }
    }
    Ok(entries)
}

fn inspect(id: &str, previous: Option<&Course>) -> Result<Course, String> {
    let repository = format!("build-your-own-{id}");
    let tester = format!("{id}-tester");
    let revision = head(&repository)?;
    let tester_revision = head(&tester)?;
    let metadata = get_file(&repository, &revision, "course-definition.yml")?;
    let definition: Definition = serde_saphyr::from_slice(&metadata)
        .map_err(|e| format!("Unsupported course definition: {e}"))?;
    if definition.slug != id {
        return Err(format!(
            "Course definition uses a different slug: {}.",
            definition.slug
        ));
    }
    let tester_files = tree(&tester, &tester_revision)?;
    if ![
        "go.mod",
        "cmd/tester/main.go",
        "internal/tester_definition.go",
    ]
    .iter()
    .all(|path| tester_files.contains_key(*path))
    {
        return Err(format!(
            "{tester} does not publish the standard Go tester layout."
        ));
    }
    let files = tree(&repository, &revision)?;
    let (languages, unavailable) = starter_languages(&definition, &files)?;
    if languages.is_empty() {
        return Err(format!(
            "No compatible compiled starters. {}",
            unavailable.join("; ")
        ));
    }
    let source = String::from_utf8(get_file(
        &tester,
        &tester_revision,
        "internal/tester_definition.go",
    )?)
    .map_err(|e| e.to_string())?;
    let tracks = tracks(&definition, &source, &files, previous)?;
    Ok(Course {
        id: id.into(),
        title: definition.name,
        short_name: definition.short_name,
        repository,
        revision,
        tester,
        tester_revision,
        port: previous.and_then(|course| course.port),
        aliases: previous
            .map(|course| course.aliases.clone())
            .unwrap_or_default(),
        languages,
        tracks,
        upstream: true,
        unavailable,
    })
}

fn manifests(root: &Path) -> PathBuf {
    root.join(".opencrafter").join("catalog")
}

fn valid_manifest(course: &Course) -> bool {
    course.upstream
        && slug(&course.id)
        && course.repository == format!("build-your-own-{}", course.id)
        && course.tester == format!("{}-tester", course.id)
        && pin(&course.revision)
        && pin(&course.tester_revision)
        && !course.languages.is_empty()
        && course.languages.iter().all(|language| {
            slug(&language.id)
                && safe_path(&language.entry)
                && safe_path(&language.extension)
                && language.runtime.iter().all(|runtime| slug(runtime))
        })
        && !course.tracks.is_empty()
        && course.tracks.iter().all(|track| {
            track.stages.iter().all(|stage| {
                slug(&stage.slug) && safe_path(&stage.file) && !stage.file.contains('/')
            })
        })
}

pub(crate) fn load_manifests(root: &Path, builtins: &[Course]) -> Result<Vec<Course>, String> {
    let mut courses = builtins.to_vec();
    let dir = manifests(root);
    let files = match fs::read_dir(&dir) {
        Ok(files) => files,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(courses),
        Err(e) => return Err(format!("Could not read {}: {e}", dir.display())),
    };
    let mut saved = Vec::new();
    for entry in files {
        let path = entry.map_err(|e| e.to_string())?.path();
        if path.extension().is_none_or(|ext| ext != "json") {
            continue;
        }
        let bytes =
            fs::read(&path).map_err(|e| format!("Could not read {}: {e}", path.display()))?;
        let course: Course = serde_json::from_slice(&bytes)
            .map_err(|e| format!("Invalid manifest {}: {e}", path.display()))?;
        if !valid_manifest(&course) || path.file_stem().is_none_or(|id| id != course.id.as_str()) {
            return Err(format!("Invalid upstream manifest {}.", path.display()));
        }
        saved.push(course);
    }
    saved.sort_by(|a, b| a.id.cmp(&b.id));
    for course in saved {
        if let Some(old) = courses.iter_mut().find(|entry| entry.id == course.id) {
            *old = course;
        } else {
            courses.push(course);
        }
    }
    Ok(courses)
}

#[tauri::command]
pub(crate) async fn inspect_upstream(app: tauri::AppHandle, id: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        if !slug(&id) {
            return Err("Invalid CodeCrafters course ID.".into());
        }
        let workspace = app.state::<Workspace>();
        let _operation = workspace
            .operation
            .try_lock()
            .map_err(|_| "A workspace operation is running.")?;
        let root = workspace.root()?;
        let courses = workspace.courses(&root)?;
        let previous = courses.iter().find(|entry| entry.id == id);
        if previous.is_some_and(|entry| workspace.has_workspace(&root, entry)) {
            return Err(
                "This course has downloaded or removed workspaces. Their revisions are pinned."
                    .into(),
            );
        }
        let course = inspect(&id, previous)?;
        if !valid_manifest(&course) {
            return Err("The official course returned an unsupported manifest.".into());
        }
        let bytes = serde_json::to_vec_pretty(&course).map_err(|e| e.to_string())?;
        save(&manifests(&root).join(format!("{id}.json")), &bytes)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn recognizes_compact_and_multiline_tester_stage_literals() {
        let source = r#"
        TestCases: []tester_definition.TestCase{
            {Slug: "kx8", TestFunc: testUTF8Bytes},
            {
                Slug: "gk8",
                TestFunc: testTopPair,
            },
            {TestFunc: testApplyMerge, Slug: "fk3"},
            // Slug: "ignored-comment",
            /* Slug: "ignored-block-comment", */
            {TestFunc: logStage("Slug: \"ignored-string\",")},
        },
        "#;
        assert_eq!(stage_slugs(source), BTreeSet::from(["fk3", "gk8", "kx8"]));
    }

    #[test]
    fn pairs_public_courses_and_testers_without_a_static_course_list() {
        let repos: Vec<Repo> = serde_json::from_str(
            r#"[
            {"name":"build-your-own-example","description":null,"fork":false,"archived":false},
            {"name":"example-tester","description":null,"fork":false,"archived":false},
            {"name":"build-your-own-other","description":null,"fork":false,"archived":false},
            {"name":"other-tester","description":null,"fork":false,"archived":true},
            {"name":"build-your-own-fork","description":null,"fork":true,"archived":false},
            {"name":"build-your-own-dummy","description":null,"fork":false,"archived":false}
        ]"#,
        )
        .unwrap();
        let courses = discover(repos);
        assert_eq!(courses.len(), 2);
        assert_eq!(courses[0].tester.as_deref(), Some("example-tester"));
        assert_eq!(courses[1].tester, None);
    }

    #[test]
    fn derives_starters_and_stages_from_the_selected_commit() {
        let definition: Definition = serde_saphyr::from_str(
            r#"
slug: example
name: Build your own Example
short_name: Example
languages:
  - slug: go
  - slug: csharp
  - slug: python
  - slug: new-language
extensions:
  - slug: advanced
    name: Advanced
stages:
  - slug: first
    name: First
  - slug: draft
    name: Pending upstream tester
  - slug: extra
    name: Extra
    primary_extension_slug: advanced
"#,
        )
        .unwrap();
        let files = BTreeMap::from([
            (
                "compiled_starters/go/your_program.sh".into(),
                "100755".into(),
            ),
            ("compiled_starters/go/app/main.go".into(), "100644".into()),
            (
                "compiled_starters/csharp/your_program.sh".into(),
                "100755".into(),
            ),
            (
                "compiled_starters/csharp/src/Server.cs".into(),
                "100644".into(),
            ),
            (
                "stage_descriptions/base-01-first.md".into(),
                "100644".into(),
            ),
            (
                "stage_descriptions/advanced-01-extra.md".into(),
                "100644".into(),
            ),
        ]);
        let (supported, unavailable) = starter_languages(&definition, &files).unwrap();
        assert_eq!(supported[0].entry, "app/main.go");
        assert_eq!(supported[1].entry, "src/Server.cs");
        assert_eq!(
            unavailable,
            [
                "python: no executable starter launcher",
                "new-language: unknown toolchain",
            ]
        );
        let tracks = tracks(
            &definition,
            "  Slug: \"first\",\n  Slug: \"extra\",",
            &files,
            None,
        )
        .unwrap();
        assert_eq!(tracks[0].stages[0].file, "base-01-first.md");
        assert_eq!(tracks[0].stages.len(), 1);
        assert_eq!(tracks[1].prerequisites, ["base"]);
        assert_eq!(tracks[1].stages[0].slug, "extra");
    }

    #[test]
    #[ignore = "uses live GitHub metadata and GitHub SSH access"]
    fn discovers_and_runs_public_go_starters() {
        let listings = latest_index().unwrap();
        let temp = tempfile::Builder::new()
            .prefix("opencrafter integration ")
            .tempdir()
            .unwrap();
        let root = temp.path().canonicalize().unwrap();
        for id in ["tokenizer", "sqlite", "interpreter"] {
            assert!(listings
                .iter()
                .any(|course| course.id == id && course.tester.is_some()));
            let course = inspect(id, None).unwrap();
            assert!(valid_manifest(&course));
            let language = course
                .languages
                .iter()
                .find(|language| language.id == "go")
                .unwrap();
            let profile = crate::Profile::new(&course, language);
            let upstream = profile.upstream_dir(&root);
            let manifest = manifests(&root).join(format!("{id}.json"));
            save(&manifest, &serde_json::to_vec(&course).unwrap()).unwrap();
            assert!(load_manifests(&root, &[])
                .unwrap()
                .iter()
                .any(|course| course.id == id));

            let mut setup = Command::new("/bin/sh");
            setup
                .arg("../scripts/setup-course.sh")
                .arg(&root)
                .args([
                    &course.repository,
                    &course.revision,
                    &course.tester,
                    &course.tester_revision,
                    &profile.id,
                    &language.id,
                    &language.entry,
                ])
                .env("OPENCRAFTER_UPSTREAM_DIR", &upstream);
            assert!(setup.status().unwrap().success(), "{id} setup");
            assert!(profile.ready(&root));
            let entry = profile.directory(&root).join(&language.entry);
            let solution = match id {
                "sqlite" => {
                    r#"package main
import ("encoding/binary"; "fmt"; "os")
func main() {
    data, err := os.ReadFile(os.Args[1])
    if err != nil { panic(err) }
    size := int(binary.BigEndian.Uint16(data[16:18]))
    if size == 1 { size = 65536 }
    fmt.Printf("database page size: %d\n", size)
}"#
                }
                "interpreter" => {
                    r#"package main
import "fmt"
func main() { fmt.Println("EOF  null") }
"#
                }
                "tokenizer" => {
                    r#"package main
import ("encoding/json"; "os")
func main() {
    data, err := os.ReadFile(os.Args[2])
    if err != nil { panic(err) }
    values := make([]int, len(data))
    for i, b := range data { values[i] = int(b) }
    if err := json.NewEncoder(os.Stdout).Encode(values); err != nil { panic(err) }
}
"#
                }
                _ => unreachable!(),
            };
            fs::write(&entry, solution).unwrap();
            assert!(setup.status().unwrap().success(), "{id} repeated setup");
            assert_eq!(fs::read_to_string(entry).unwrap(), solution);

            let stage = &course.tracks[0].stages[0];
            let cases = serde_json::json!([{
                "slug": stage.slug, "title": stage.title, "tester_log_prefix": "stage-1"
            }]);
            let output = Command::new("/bin/sh")
                .arg("../scripts/run-course.sh")
                .arg(&root)
                .args([course.tester.as_str(), &profile.id, "", &cases.to_string()])
                .env("OPENCRAFTER_UPSTREAM_DIR", &upstream)
                .env("OPENCRAFTER_TESTER_REVISION", &course.tester_revision)
                .output()
                .unwrap();
            let stdout = String::from_utf8_lossy(&output.stdout);
            let stderr = String::from_utf8_lossy(&output.stderr);
            assert!(
                output.status.success() && stdout.contains("[stage-1] Test passed."),
                "{id}: {stdout}\n{stderr}"
            );
            println!("{id}: {stdout}");
        }
    }
}
