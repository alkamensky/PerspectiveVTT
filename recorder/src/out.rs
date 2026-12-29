use crate::{Config, Res, Row};
use std::{
    fs,
    path::{Path, PathBuf},
};
pub fn stamp(t: u64) -> String {
    let s = t / 1000;
    format!("{:02}:{:02}:{:02}", s / 3600, s / 60 % 60, s % 60)
}
fn sub(t: u64) -> String {
    format!("{},{:03}", stamp(t), t % 1000)
}
fn html(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}
pub fn save(dir: &Path, c: &Config, rows: &[Row], ms: u64, partial: bool) -> Res<()> {
    let mut files = Vec::<PathBuf>::new();
    if c.live {
        if c.mic {
            files.push("Микрофон.wav".into())
        }
        if c.call != 0 {
            files.push("Звонок.wav".into())
        }
    } else {
        files.push(c.path.clone())
    }
    let src: Vec<_> = files
        .iter()
        .map(|p| p.file_name().unwrap().to_string_lossy())
        .collect();
    let mut text = String::new();
    let mut md = format!(
        "# {}\n\nДлительность {} · {} реплик\n\n",
        src.join(" + "),
        stamp(ms),
        rows.len()
    );
    let mut srt = String::new();
    let mut lines = String::new();
    let mut block = u64::MAX;
    for (i, r) in rows.iter().enumerate() {
        let t = stamp(r.start_ms);
        let name = if r.label.is_empty() {
            String::new()
        } else {
            format!("{} — ", r.label)
        };
        let line = format!("[{t}] {name}{}\n", r.text);
        text.push_str(&line);
        if block != r.start_ms / 600000 {
            block = r.start_ms / 600000;
            md.push_str(&format!("## {}\n\n", stamp(block * 600000)))
        }
        md.push_str(&line);
        md.push('\n');
        srt.push_str(&format!(
            "{}\n{} --> {}\n{name}{}\n\n",
            i + 1,
            sub(r.start_ms),
            sub(r.end_ms),
            r.text
        ));
        lines.push_str(&format!("<button data-ms=\"{}\" data-id=\"{}\"><time>{t}</time><span><b>{}</b>{}</span></button>\n",r.start_ms,r.track,html(&name),html(&r.text)));
    }
    let mut controls = String::new();
    for (i, p) in files.iter().enumerate() {
        let url = if p.is_absolute() {
            format!("file:///{}", p.display())
        } else {
            p.display().to_string()
        }
        .replace('\\', "/")
        .replace('%', "%25")
        .replace('#', "%23")
        .replace('?', "%3F");
        controls.push_str(&format!("<label>{} <input type=file data-id=\"{i}\" accept=\"audio/*,video/*\"></label><audio controls preload=metadata src=\"{}\"></audio>",html(&src[i]),html(&url)));
    }
    let page = include_str!("reader.html")
        .replace("@tracks@", &controls)
        .replace("@lines@", &lines);
    let info = serde_json::json!({"source":src[0],"tracks":src,"language":c.lang,"duration_ms":ms,"partial":partial,"speaker_count_requested":c.voices,"model":"TinyASR en-ru-uk INT4","speaker_labels":"approximate","segments":rows});
    for (file, s) in [
        ("Текст.txt", text),
        ("Расшифровка.md", md),
        ("Субтитры.srt", srt),
        ("Слушать.html", page),
        ("Реплики.json", serde_json::to_string_pretty(&info)?),
    ] {
        fs::write(dir.join(file), s)?;
    }
    Ok(())
}
