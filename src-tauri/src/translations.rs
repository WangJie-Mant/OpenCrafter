use crate::{llm::Llm, write_file, Profile, Stage, Workspace};
use pulldown_cmark::{Event, Options, Parser, Tag, TagEnd};
use serde::{Deserialize, Serialize};
use std::{
    fs,
    path::{Path, PathBuf},
};
use tauri::Manager;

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
    root.join(".opencrafter")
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::Course;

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
    fn reads_cached_machine_translation_and_keeps_english_fallback() {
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

        assert_eq!(read(root, &profile, stage, "zh-CN").unwrap().language, "en");

        let cache = machine_translation_path(root, &profile, stage, Locale::Chinese);
        fs::create_dir_all(cache.parent().unwrap()).unwrap();
        let bytes = serde_json::to_vec(&Translation {
            title: Some("监听端口".into()),
            markdown: "中文教程".into(),
        })
        .unwrap();
        fs::write(cache, bytes).unwrap();

        let translated = read(root, &profile, stage, "zh-CN").unwrap();
        assert_eq!(translated.language, "zh-CN");
        assert!(translated.machine_translated);
        assert_eq!(translated.markdown.trim(), "中文教程");
        assert_eq!(translated.title, "监听端口");
        assert_eq!(
            read(root, &profile, stage, "en").unwrap().markdown.trim(),
            "English instructions"
        );
    }
}
