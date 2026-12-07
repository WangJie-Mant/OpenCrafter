use crate::{real_directory, upstream, Course, Profile};
use std::{
    fs,
    path::{Path, PathBuf},
};

pub(crate) fn install_courses(exe: &Path) -> PathBuf {
    exe.ancestors()
        .find(|entry| entry.extension().is_some_and(|ext| ext == "app"))
        .and_then(Path::parent)
        .or_else(|| exe.parent())
        .unwrap_or_else(|| Path::new("."))
        .join("courses")
}

fn legacy_entries(root: &Path, builtins: &[Course]) -> Result<Vec<String>, String> {
    let courses = upstream::load_manifests(root, builtins)?;
    let mut entries = Vec::new();
    for course in &courses {
        for language in &course.languages {
            let profile = Profile::new(course, language);
            if profile.downloaded(root) {
                entries.push(profile.id);
            }
        }
    }
    for name in [
        "upstream",
        ".tools",
        ".build",
        ".opencrafter",
        ".removed-courses",
    ] {
        if real_directory(&root.join(name))? {
            entries.push(name.into());
        }
    }
    Ok(entries)
}

pub(crate) fn migrate(from: &Path, to: &Path, builtins: &[Course]) -> Result<(), String> {
    if from == to {
        return Ok(());
    }
    let entries = legacy_entries(from, builtins)?;
    if entries.is_empty() {
        return Ok(());
    }

    fs::create_dir_all(to).map_err(|err| format!("Cannot create {}: {err}", to.display()))?;
    let mut moves = Vec::new();
    for entry in entries {
        let target = to.join(&entry);
        if real_directory(&target)? {
            return Err(format!(
                "Cannot migrate course data because {} already exists.",
                target.display()
            ));
        }
        moves.push((from.join(entry), target));
    }
    relocate(&moves)
}

pub(crate) fn relocate(moves: &[(PathBuf, PathBuf)]) -> Result<(), String> {
    for (index, (from, to)) in moves.iter().enumerate() {
        if let Err(err) = fs::rename(from, to) {
            for (old, new) in moves[..index].iter().rev() {
                fs::rename(new, old).map_err(|rollback| {
                    format!(
                        "Could not move {}: {err}. Restore {} manually from {}: {rollback}",
                        from.display(),
                        old.display(),
                        new.display()
                    )
                })?;
            }
            return Err(format!("Could not move {}: {err}", from.display()));
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn macos_courses_are_beside_the_application_bundle() {
        let executable = Path::new("/Applications/OpenCrafter.app/Contents/MacOS/opencrafter");
        assert_eq!(
            install_courses(executable),
            Path::new("/Applications/courses")
        );
    }

    #[test]
    fn migrates_only_course_data_and_preserves_files() {
        let root = tempfile::tempdir().unwrap();
        let root = root.path();
        let courses = serde_json::from_str::<Vec<Course>>(crate::CATALOG).unwrap();
        let legacy = root.join("redis-go");
        fs::create_dir(&legacy).unwrap();
        fs::write(legacy.join("your_program.sh"), "launcher").unwrap();
        fs::write(legacy.join("solution"), "my changes").unwrap();
        fs::create_dir(root.join(".build")).unwrap();
        fs::write(root.join(".build/redis-go-progress.json"), "[\"jm1\"]").unwrap();
        fs::create_dir(root.join("src")).unwrap();
        let target = root.join("courses");

        migrate(root, &target, &courses).unwrap();
        migrate(root, &target, &courses).unwrap();

        assert_eq!(
            fs::read_to_string(target.join("redis-go/solution")).unwrap(),
            "my changes"
        );
        assert_eq!(
            fs::read_to_string(target.join(".build/redis-go-progress.json")).unwrap(),
            "[\"jm1\"]"
        );
        assert!(root.join("src").is_dir());
        assert!(!legacy.exists());
    }
}
