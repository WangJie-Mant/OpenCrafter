use crate::{llm::Llm, write_file, Course, Profile, Stage, Workspace};
use pulldown_cmark::{Event, Options, Parser, Tag, TagEnd};
use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeMap,
    fs,
    path::{Path, PathBuf},
    time::Duration,
};
use tauri::{Manager, Url};

const MAX_PACK_BYTES: usize = 4_000_000;

#[derive(Clone, Copy, PartialEq, Eq)]
enum Locale {
    English,
    Chinese,
}

impl Locale {
    fn parse(value: &str) -> Result<Self, String> {
        match value {
            "en" => Ok(Self::English),
            "zh-CN" => Ok(Self::Chinese),
            _ => Err("Unsupported course language.".into()),
        }
    }

    fn tag(self) -> &'static str {
        match self {
            Self::English => "en",
            Self::Chinese => "zh-CN",
        }
    }
}

#[derive(Deserialize, Serialize)]
struct Translation {
    title: Option<String>,
    markdown: String,
}

#[derive(Deserialize)]
struct Pack {
    course: String,
    revision: String,
    locale: String,
    stages: BTreeMap<String, Translation>,
}

fn pack_path(root: &Path, course: &Course, locale: Locale) -> PathBuf {
    root.join(".autocrafter")
        .join("translations")
        .join(locale.tag())
        .join(&course.id)
        .join(format!("{}.json", course.revision))
}

fn decode_pack(bytes: &[u8], course: &Course, locale: Locale) -> Result<Pack, String> {
    if bytes.len() > MAX_PACK_BYTES {
        return Err("Course translation package exceeds the size limit.".into());
    }
    let pack: Pack = serde_json::from_slice(bytes)
        .map_err(|err| format!("Invalid course translation package: {err}"))?;
    if pack.locale == locale.tag()
        && pack.course == course.id
        && pack.revision == course.revision
        && !pack.stages.is_empty()
        && pack.stages.iter().all(|(slug, translation)| {
            !translation.markdown.trim().is_empty()
                && stages(course).any(|stage| stage.slug == *slug)
        })
    {
        Ok(pack)
    } else {
        Err("The translation package does not match this course, version, or language.".into())
    }
}

fn stages(course: &Course) -> impl Iterator<Item = &Stage> {
    course.tracks.iter().flat_map(|track| &track.stages)
}

fn cached_pack(root: &Path, course: &Course, locale: Locale) -> Option<Pack> {
    let bytes = fs::read(pack_path(root, course, locale)).ok()?;
    decode_pack(&bytes, course, locale).ok()
}

fn parse_source(value: &str) -> Result<Option<Url>, String> {
    let value = value.trim();
    if value.is_empty() {
        return Ok(None);
    }
    let url = Url::parse(value).map_err(|_| "Enter a valid HTTPS translation source URL.")?;
    if url.scheme() != "https"
        || url.host().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.query().is_some()
        || url.fragment().is_some()
    {
        return Err("Use a public HTTPS directory URL for course translations.".into());
    }
    Ok(Some(url))
}

fn pack_url(source: &Url, course: &Course, locale: Locale) -> Url {
    let mut url = source.clone();
    url.path_segments_mut()
        .expect("HTTPS URL has a path")
        .pop_if_empty()
        .extend([
            locale.tag(),
            &course.id,
            &format!("{}.json", course.revision),
        ]);
    url
}

fn download(url: &Url) -> Result<Option<Vec<u8>>, String> {
    crate::download::get(url.as_str(), Duration::from_secs(12), MAX_PACK_BYTES as u64)
}

fn sync_pack(
    root: &Path,
    course: &Course,
    locale: Locale,
    source: Option<&Url>,
    force: bool,
    download: impl FnOnce(&Url) -> Result<Option<Vec<u8>>, String>,
) -> Result<Option<Pack>, String> {
    let cached = cached_pack(root, course, locale);
    let Some(source) = source.filter(|_| cached.is_none() || force) else {
        return Ok(cached);
    };
    let Some(bytes) = download(&pack_url(source, course, locale))? else {
        return Ok(cached);
    };
    let pack = decode_pack(&bytes, course, locale)?;
    let path = pack_path(root, course, locale);
    fs::create_dir_all(path.parent().ok_or("Missing translation directory.")?)
        .map_err(|err| err.to_string())?;
    write_file(&path, &bytes)?;
    Ok(Some(pack))
}

fn upstream_document(root: &Path, profile: &Profile, stage: &Stage) -> PathBuf {
    profile
        .upstream_dir(root)
        .join(&profile.course.repository)
        .join("stage_descriptions")
        .join(&stage.file)
}

fn upstream_translation(root: &Path, profile: &Profile, stage: &Stage, locale: Locale) -> PathBuf {
    let document = upstream_document(root, profile, stage);
    document.with_file_name(locale.tag()).join(&stage.file)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct StageText {
    markdown: String,
    title: String,
    language: &'static str,
    machine_translated: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    cache_warning: Option<String>,
}

impl Translation {
    fn stage_text(self, stage: &Stage, locale: Locale, cache_warning: Option<String>) -> StageText {
        StageText {
            markdown: self.markdown,
            title: self.title.unwrap_or_else(|| stage.title.clone()),
            language: locale.tag(),
            machine_translated: true,
            cache_warning,
        }
    }
}

pub(crate) fn read(
    root: &Path,
    profile: &Profile,
    stage: &Stage,
    preferred: &str,
) -> Result<StageText, String> {
    let locale = Locale::parse(preferred)?;
    let (markdown, title, language) = if locale == Locale::English {
        (None, None, Locale::English)
    } else if let Ok(markdown) =
        fs::read_to_string(upstream_translation(root, profile, stage, locale))
    {
        (Some(markdown), None, locale)
    } else if let Some(translation) = cached_pack(root, &profile.course, locale)
        .and_then(|mut pack| pack.stages.remove(&stage.slug))
    {
        (Some(translation.markdown), translation.title, locale)
    } else if let Some(translation) = cached_machine_translation(root, profile, stage, locale) {
        return Ok(translation.stage_text(stage, locale, None));
    } else {
        (None, None, Locale::English)
    };

    let markdown = match markdown {
        Some(markdown) => markdown,
        None => fs::read_to_string(upstream_document(root, profile, stage))
            .map_err(|err| format!("Could not open stage instructions: {err}"))?,
    };
    Ok(StageText {
        markdown: crate::instructions(&markdown, &profile.language.id),
        title: title.unwrap_or_else(|| stage.title.clone()),
        language: language.tag(),
        machine_translated: false,
        cache_warning: None,
    })
}

fn machine_translation_path(
    root: &Path,
    profile: &Profile,
    stage: &Stage,
    locale: Locale,
) -> PathBuf {
    root.join(".autocrafter")
        .join("machine-translations")
        .join(locale.tag())
        .join(&profile.id)
        .join(&profile.course.revision)
        .join(format!("{}.json", stage.slug))
}

fn cached_machine_translation(
    root: &Path,
    profile: &Profile,
    stage: &Stage,
    locale: Locale,
) -> Option<Translation> {
    let path = machine_translation_path(root, profile, stage, locale);
    let translation: Translation = serde_json::from_slice(&fs::read(path).ok()?).ok()?;
    (!translation.markdown.trim().is_empty()).then_some(translation)
}

fn translate_markdown(
    title: &str,
    markdown: &str,
    translate: impl FnOnce(&[&str]) -> Result<Vec<String>, String>,
) -> Result<Translation, String> {
    let mut protected = 0;
    let mut segments = vec![title];
    let mut ranges = Vec::new();
    let options = Options::ENABLE_TABLES | Options::ENABLE_STRIKETHROUGH;
    for (event, range) in Parser::new_ext(markdown, options).into_offset_iter() {
        match event {
            Event::Start(Tag::CodeBlock(_) | Tag::Image { .. } | Tag::HtmlBlock) => protected += 1,
            Event::End(TagEnd::CodeBlock | TagEnd::Image | TagEnd::HtmlBlock) => protected -= 1,
            Event::Text(text) if protected == 0 && text.chars().any(|c| c.is_alphabetic()) => {
                let raw = &markdown[range.clone()];
                let start = range.end - raw.trim_start().len();
                let end = range.start + raw.trim_end().len();
                if start < end {
                    ranges.push(start..end);
                    segments.push(&markdown[start..end]);
                }
            }
            _ => {}
        }
    }
    let translated: Vec<_> = translate(&segments)?
        .into_iter()
        .map(|text| {
            text.lines()
                .map(str::trim)
                .filter(|line| !line.is_empty())
                .collect::<Vec<_>>()
                .join(" ")
        })
        .collect();
    if translated.len() != segments.len() || translated.iter().any(String::is_empty) {
        return Err("The provider did not return one translated line per document segment.".into());
    }
    let mut output = String::with_capacity(markdown.len());
    let mut cursor = 0;
    for (range, text) in ranges.into_iter().zip(&translated[1..]) {
        output.push_str(
            markdown
                .get(cursor..range.start)
                .ok_or("Overlapping Markdown content.")?,
        );
        for ch in text.trim().chars() {
            if ch.is_ascii_punctuation() {
                output.push('\\');
            }
            output.push(ch);
        }
        cursor = range.end;
    }
    output.push_str(&markdown[cursor..]);
    Ok(Translation {
        title: Some(translated[0].trim().to_owned()),
        markdown: output,
    })
}

#[tauri::command]
pub(crate) async fn translate_stage(
    app: tauri::AppHandle,
    profile: String,
    slug: String,
    locale: String,
    refresh: Option<bool>,
) -> Result<StageText, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let locale = Locale::parse(&locale)?;
        let workspace = app.state::<Workspace>();
        let root = workspace.root()?;
        let profile = workspace.profile_at(&root, &profile)?;
        let stage = profile.stage(&slug)?;
        let llm = app.state::<Llm>();
        let _translation = llm
            .translation
            .try_lock()
            .map_err(|_| "A document translation is already running.")?;
        let current = read(&root, &profile, stage, locale.tag())?;
        let original = if current.language != locale.tag() {
            current
        } else if current.machine_translated && refresh.unwrap_or_default() {
            read(&root, &profile, stage, Locale::English.tag())?
        } else {
            return Ok(current);
        };
        let translator = llm.document_translator()?;
        let translated = translate_markdown(&original.title, &original.markdown, |segments| {
            translator.translate(segments)
        })?;
        let path = machine_translation_path(&root, &profile, stage, locale);
        let saved = (|| {
            let bytes = serde_json::to_vec(&translated).map_err(|error| error.to_string())?;
            let directory = path
                .parent()
                .ok_or("Missing translation cache directory.")?;
            fs::create_dir_all(directory).map_err(|error| error.to_string())?;
            write_file(&path, &bytes)
        })();
        let warning = saved
            .err()
            .map(|err| format!("Could not save the translated lesson: {err}"));
        Ok(translated.stage_text(stage, locale, warning))
    })
    .await
    .map_err(|error| error.to_string())?
}

#[derive(Default, Serialize)]
pub(crate) struct SyncResult {
    translated: usize,
    fallback: usize,
    failures: Vec<String>,
}

#[tauri::command]
pub(crate) async fn sync_course_language(
    app: tauri::AppHandle,
    locale: String,
    source: String,
    refresh: bool,
) -> Result<SyncResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let locale = Locale::parse(&locale)?;
        let source = parse_source(&source)?;
        let mut result = SyncResult::default();
        if locale == Locale::English {
            return Ok(result);
        }
        let workspace = app.state::<Workspace>();
        let root = workspace.root()?;
        for course in workspace.courses(&root)? {
            let installed: Vec<_> = course
                .languages
                .iter()
                .map(|language| Profile::new(&course, language))
                .filter(|profile| profile.downloaded(&root))
                .collect();
            let Some(profile) = installed.first() else {
                continue;
            };
            if stages(&course)
                .all(|stage| upstream_translation(&root, profile, stage, locale).is_file())
            {
                result.translated += stages(&course).count();
                continue;
            }
            let pack = match sync_pack(&root, &course, locale, source.as_ref(), refresh, download) {
                Ok(pack) => pack,
                Err(err) => {
                    result
                        .failures
                        .push(format!("{}: {err}", course.short_name));
                    cached_pack(&root, &course, locale)
                }
            };
            for stage in stages(&course) {
                if pack
                    .as_ref()
                    .is_some_and(|pack| pack.stages.contains_key(&stage.slug))
                    || upstream_translation(&root, profile, stage, locale).is_file()
                    || installed.iter().any(|profile| {
                        cached_machine_translation(&root, profile, stage, locale).is_some()
                    })
                {
                    result.translated += 1;
                } else {
                    result.fallback += 1;
                }
            }
        }
        Ok(result)
    })
    .await
    .map_err(|err| err.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn translates_prose_without_sending_or_changing_markdown_code() {
        let markdown = "# Read this\n\nUse the `--port` option with [the guide](https://example.com).\n\n> Expected text\n\n```sh\necho hello\n```\n";
        let translated = translate_markdown("First stage", markdown, |segments| {
            assert_eq!(segments[0], "First stage");
            assert!(segments.contains(&"Read this"));
            assert!(!segments.iter().any(|segment| {
                segment.contains("--port")
                    || segment.contains("echo hello")
                    || segment.contains("https://example.com")
            }));
            Ok(segments.iter().map(|_| "译文".into()).collect())
        })
        .unwrap();
        assert_eq!(translated.title.as_deref(), Some("译文"));
        assert!(translated.markdown.starts_with("# 译文\n"));
        assert!(translated.markdown.contains("`--port`"));
        assert!(translated.markdown.contains("[译文](https://example.com)"));
        assert!(translated.markdown.contains("> 译文"));
        assert!(translated.markdown.contains("```sh\necho hello\n```"));
        assert!(translate_markdown("First stage", markdown, |_| Ok(vec![])).is_err());
    }

    #[test]
    fn downloads_only_the_matching_translation_and_keeps_english_fallback() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        let catalog = serde_json::from_str::<Vec<Course>>(crate::CATALOG).unwrap();
        let course = &catalog[0];
        let language = course
            .languages
            .iter()
            .find(|lang| lang.id == "go")
            .unwrap();
        let profile = Profile::new(course, language);
        let stage = &course.tracks[0].stages[0];
        let original = upstream_document(root, &profile, stage);
        fs::create_dir_all(original.parent().unwrap()).unwrap();
        fs::write(original, "English instructions").unwrap();
        let source = parse_source("https://example.com/packs").unwrap().unwrap();
        assert_eq!(read(root, &profile, stage, "zh-CN").unwrap().language, "en");

        let bytes = serde_json::to_vec(&serde_json::json!({
            "locale": "zh-CN", "course": course.id, "revision": course.revision,
            "stages": { (&stage.slug): { "title": "监听端口", "markdown": "中文教程" } }
        }))
        .unwrap();
        let locale = Locale::Chinese;
        sync_pack(root, course, locale, Some(&source), false, |url| {
            assert_eq!(
                url.path(),
                format!("/packs/zh-CN/{}/{}.json", course.id, course.revision)
            );
            Ok(Some(bytes.clone()))
        })
        .unwrap();
        sync_pack(root, course, locale, Some(&source), false, |_| {
            panic!("already cached")
        })
        .unwrap();
        let wrong_version = String::from_utf8(bytes)
            .unwrap()
            .replace(&course.revision, "different");
        assert!(sync_pack(root, course, locale, Some(&source), true, |_| {
            Ok(Some(wrong_version.into_bytes()))
        })
        .is_err());
        let translated = read(root, &profile, stage, "zh-CN").unwrap();
        assert_eq!(translated.language, "zh-CN");
        assert_eq!(translated.markdown.trim(), "中文教程");
        assert_eq!(translated.title, "监听端口");
        assert_eq!(
            read(root, &profile, stage, "en").unwrap().markdown.trim(),
            "English instructions"
        );
    }
}
