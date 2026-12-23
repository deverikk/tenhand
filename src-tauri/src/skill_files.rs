//! Reading a skill from a folder, a .zip or a single file on this computer.

use std::{
    collections::HashMap,
    fs::{self, File},
    io::Read,
    path::Path,
};

use zip::{ZipArchive, result::ZipError};

use crate::skill_import::{
    Entry, Fetched, ImportError, MAX_BYTES, MAX_FILE_BYTES, SKILL_FILE, failed, looks_like_a_page,
};

/// Someone can drop a whole drive.
const MAX_LISTED: usize = 20_000;
const LEFT_OUT: [&str; 3] = [".git", "node_modules", "__MACOSX"];

fn is_kind(file: &Path, kind: &str) -> bool {
    file.extension()
        .is_some_and(|found| found.eq_ignore_ascii_case(kind))
}

/// What a skill at the top goes by. A lone SKILL.md is named after its folder.
pub fn name_of(file: &Path) -> String {
    let named = match file.file_name() {
        Some(name) if name.eq_ignore_ascii_case(SKILL_FILE) => {
            file.parent().and_then(Path::file_name)
        }
        _ if file.is_dir() => file.file_name(),
        _ => file.file_stem(),
    };
    named.map_or("skill".into(), |name| name.to_string_lossy().into_owned())
}

pub fn list(file: &Path) -> Result<Vec<Entry>, ImportError> {
    if file.is_dir() {
        let mut found = Vec::new();
        walk(file, "", &mut found)?;
        found.sort_by(|a, b| a.path.cmp(&b.path));
        return Ok(found);
    }
    let size = fs::metadata(file).map_err(|_| ImportError::Nothing)?.len();
    if is_kind(file, "zip") {
        return list_zip(&mut open_zip(file)?);
    }
    if is_kind(file, "md") {
        return Ok(vec![Entry {
            path: SKILL_FILE.into(),
            size,
            executable: false,
            special: false,
        }]);
    }
    if is_kind(file, "json") {
        return Ok(vec![Entry {
            path: file
                .file_name()
                .unwrap_or_default()
                .to_string_lossy()
                .into_owned(),
            size,
            executable: false,
            special: false,
        }]);
    }
    Err(ImportError::BadFile)
}

fn walk(folder: &Path, under: &str, found: &mut Vec<Entry>) -> Result<(), ImportError> {
    let entries = fs::read_dir(folder).map_err(unreadable)?;
    for entry in entries {
        let entry = entry.map_err(unreadable)?;
        let name = entry.file_name().to_string_lossy().into_owned();
        if LEFT_OUT.contains(&name.as_str()) {
            continue;
        }
        if found.len() >= MAX_LISTED {
            return Err(failed(
                "That folder has too many files. Drop the skill's own folder.",
            ));
        }
        let about = entry.metadata().map_err(unreadable)?;
        let path = match under {
            "" => name,
            _ => format!("{under}/{name}"),
        };
        if about.is_dir() {
            walk(&entry.path(), &path, found)?;
        } else {
            found.push(Entry {
                path,
                size: about.len(),
                executable: false,
                special: !about.is_file(),
            });
        }
    }
    Ok(())
}

fn unreadable(error: std::io::Error) -> ImportError {
    failed(format!("Couldn't read it: {error}"))
}

fn open_zip(file: &Path) -> Result<ZipArchive<File>, ImportError> {
    ZipArchive::new(File::open(file).map_err(unreadable)?).map_err(bad_zip)
}

fn bad_zip(error: ZipError) -> ImportError {
    failed(format!("Couldn't open the .zip: {error}"))
}

fn list_zip(zip: &mut ZipArchive<File>) -> Result<Vec<Entry>, ImportError> {
    if zip.len() > MAX_LISTED {
        return Err(failed("That .zip has too many files."));
    }
    let mut found = Vec::new();
    for index in 0..zip.len() {
        let entry = zip.by_index_raw(index).map_err(bad_zip)?;
        let path = entry.name().map_err(bad_zip)?.replace('\\', "/");
        if entry.is_dir() || path.split('/').any(|part| LEFT_OUT.contains(&part)) {
            continue;
        }
        if entry.encrypted() {
            return Err(failed("That .zip has a password. Unpack it first."));
        }
        found.push(Entry {
            path,
            size: entry.size(),
            executable: entry.unix_mode().is_some_and(|mode| mode & 0o111 != 0),
            special: entry.is_symlink(),
        });
    }
    found.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(found)
}

/// The `wanted` files, named from `folder` on.
pub fn read(file: &Path, folder: &str, wanted: &[Entry]) -> Result<Vec<Fetched>, ImportError> {
    let inside = |entry: &Entry| {
        let name = entry.path[folder.len()..].trim_start_matches('/');
        name.to_owned()
    };
    if is_kind(file, "zip") && file.is_file() {
        return read_zip(file, wanted, inside);
    }
    wanted
        .iter()
        .map(|entry| {
            let path = match file.is_dir() {
                true => file.join(&entry.path),
                false => file.to_path_buf(),
            };
            let bytes = read_some(File::open(path).map_err(unreadable)?)?;
            if !file.is_dir() && String::from_utf8_lossy(&bytes).contains('\0') {
                return Err(ImportError::NoSkill);
            }
            if !file.is_dir() && looks_like_a_page(&String::from_utf8_lossy(&bytes)) {
                return Err(ImportError::NoSkill);
            }
            Ok((inside(entry), bytes, entry.executable))
        })
        .collect()
}

fn read_zip(
    file: &Path,
    wanted: &[Entry],
    inside: impl Fn(&Entry) -> String,
) -> Result<Vec<Fetched>, ImportError> {
    let wanted: HashMap<&str, &Entry> = wanted
        .iter()
        .map(|entry| (entry.path.as_str(), entry))
        .collect();
    let mut zip = open_zip(file)?;
    let mut files = Vec::new();
    let mut total = 0;
    for index in 0..zip.len() {
        let raw = zip.by_index_raw(index).map_err(bad_zip)?;
        let name = raw.name().map_err(bad_zip)?.replace('\\', "/");
        drop(raw);
        let Some(entry) = wanted.get(name.as_str()) else {
            continue;
        };
        let bytes = read_some(zip.by_index(index).map_err(bad_zip)?)?;
        total += bytes.len() as u64;
        // The sizes a .zip lists for itself can be wrong.
        if total > MAX_BYTES {
            return Err(failed("It's too large for a skill."));
        }
        files.push((inside(entry), bytes, entry.executable));
    }
    files.sort_by(|a, b| a.0.cmp(&b.0));
    Ok(files)
}

fn read_some(from: impl Read) -> Result<Vec<u8>, ImportError> {
    let mut bytes = Vec::new();
    from.take(MAX_FILE_BYTES + 1)
        .read_to_end(&mut bytes)
        .map_err(unreadable)?;
    if bytes.len() as u64 > MAX_FILE_BYTES {
        return Err(failed("A file there is too large."));
    }
    Ok(bytes)
}

#[cfg(test)]
mod tests {
    use std::{io::Write, path::PathBuf};

    use zip::{System, ZipWriter, write::SimpleFileOptions};

    use super::*;

    fn scratch(name: &str) -> PathBuf {
        let root =
            std::env::temp_dir().join(format!("tenhand-files-{name}-{}", std::process::id()));
        let _ = fs::remove_dir_all(&root);
        fs::create_dir_all(&root).unwrap();
        root
    }

    fn paths(entries: &[Entry]) -> Vec<&str> {
        entries.iter().map(|entry| entry.path.as_str()).collect()
    }

    #[test]
    fn reads_a_folder_without_what_git_and_npm_keep() {
        let root = scratch("folder");
        for path in [
            "pdf/SKILL.md",
            "pdf/a/run.py",
            "pdf/.git/x",
            "node_modules/y",
        ] {
            let path = root.join(path);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, "text").unwrap();
        }
        let found = list(&root).unwrap();
        assert_eq!(paths(&found), ["pdf/SKILL.md", "pdf/a/run.py"]);
        let files = read(&root, "pdf", &found).unwrap();
        assert_eq!(files[1], ("a/run.py".into(), b"text".to_vec(), false));
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn reads_a_zip() {
        let root = scratch("zip");
        let file = root.join("tax.zip");
        let mut zip = ZipWriter::new(File::create(&file).unwrap());
        let plain = SimpleFileOptions::default().system(System::Unix);
        zip.add_directory("kit", plain).unwrap();
        for (name, mode) in [
            ("kit/tax/SKILL.md", 0o644),
            ("kit/tax/go", 0o755),
            ("__MACOSX/kit/x", 0o644),
            ("../out.txt", 0o644),
        ] {
            zip.start_file(name, plain.unix_permissions(mode)).unwrap();
            zip.write_all(name.as_bytes()).unwrap();
        }
        zip.add_symlink("kit/tax/link", "../../x", plain).unwrap();
        zip.finish().unwrap();

        let found = list(&file).unwrap();
        assert_eq!(
            paths(&found),
            [
                "../out.txt",
                "kit/tax/SKILL.md",
                "kit/tax/go",
                "kit/tax/link"
            ]
        );
        assert!(found[2].executable && found[3].special);
        let files = read(&file, "kit/tax", &found[1..3]).unwrap();
        assert_eq!(files[0].0, "SKILL.md");
        assert_eq!(files[1], ("go".into(), b"kit/tax/go".to_vec(), true));
        assert_eq!(name_of(&file), "tax");
        fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn takes_a_single_text_file_and_nothing_else() {
        let root = scratch("single");
        let (skill, page, other) = (
            root.join("SKILL.md"),
            root.join("page.md"),
            root.join("a.txt"),
        );
        fs::write(&skill, "text").unwrap();
        fs::write(&page, "<!DOCTYPE html>").unwrap();
        fs::write(&other, "x").unwrap();
        assert_eq!(name_of(&skill), root.file_name().unwrap().to_string_lossy());
        assert_eq!(name_of(&page), "page");
        let read_all = |file: &Path| read(file, "", &list(file)?);
        assert_eq!(read_all(&skill).unwrap()[0].0, SKILL_FILE);
        assert_eq!(read_all(&page), Err(ImportError::NoSkill));
        assert_eq!(list(&other), Err(ImportError::BadFile));
        assert_eq!(list(&root.join("gone.zip")), Err(ImportError::Nothing));
        fs::write(root.join("broken.zip"), "x").unwrap();
        assert!(list(&root.join("broken.zip")).is_err());
        fs::remove_dir_all(&root).unwrap();
    }
}
