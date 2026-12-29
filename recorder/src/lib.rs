mod mel;
pub mod out;
mod record;
mod speaker;
pub mod win;
use serde::{Deserialize, Serialize};
use std::{
    fs::{self, File},
    io::{Read, Write},
    path::PathBuf,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use tinyasr::{Event, Files, Models, Options, Session, Transcription, Word};
pub type Res<T> = Result<T, Box<dyn std::error::Error>>;
#[derive(Default, Clone)]
pub struct Config {
    pub live: bool,
    pub path: PathBuf,
    pub folder: PathBuf,
    pub mic: bool,
    pub call: u32,
    pub lang: String,
    pub voices: usize,
    pub hints: String,
    pub limit: u64,
    pub resume: Option<PathBuf>,
}
impl Config {
    pub fn app(&self) -> &'static str {
        match self.call {
            1 => "Discord",
            2 => "Telegram",
            _ => "Без звонка",
        }
    }
}
#[derive(Default)]
pub struct View {
    pub stop: bool,
    pub pause: bool,
    pub msg: String,
    pub error: String,
    pub dir: PathBuf,
    pub total: u64,
    pub spent: u64,
    pub rows: Vec<Row>,
    pub meters: [f32; 2],
    pub partial: [String; 2],
    pub done: bool,
    pub recording: bool,
    pub can_resume: bool,
}
pub type State = Arc<Mutex<View>>;
#[derive(Clone, Serialize, Deserialize)]
pub struct Token {
    start_ms: u64,
    end_ms: u64,
    word: String,
}
#[derive(Clone, Serialize, Deserialize)]
pub struct Row {
    pub start_ms: u64,
    pub end_ms: u64,
    pub text: String,
    pub label: String,
    pub track: usize,
    pub speaker: Option<usize>,
    pub words: Vec<Token>,
}
pub fn model() -> Res<Models> {
    fn unpack(buf: &[u8]) -> Res<Vec<u8>> {
        let mut b = Vec::new();
        flate2::read::GzDecoder::new(buf).read_to_end(&mut b)?;
        Ok(b)
    }
    let asr = unpack(include_bytes!("../models/en-ru-uk.tzf.gz"))?;
    let vad = unpack(include_bytes!("../models/silero_vad.onnx.gz"))?;
    let mut m = Models::load(Files {
        asr: &asr,
        vad: &vad,
    })?;
    m.set_threads(
        std::thread::available_parallelism()
            .map(|n| (n.get() / 2).clamp(1, 4))
            .unwrap_or(1),
    );
    Ok(m)
}
fn split(words: Vec<Word>, track: usize, base: u64, cap: u64) -> Vec<Row> {
    let mut rows: Vec<Row> = vec![];
    for w in words {
        if w.text.trim().is_empty() {
            continue;
        }
        let a = (base + (w.start * 1000.).round() as u64).min(cap.saturating_sub(1));
        let b = (base + (w.end * 1000.).round() as u64).min(cap).max(a + 1);
        if rows.last().is_none_or(|r| {
            a > r.end_ms + 600
                || b > r.start_ms + 6900
                || r.text.chars().count() + w.text.chars().count() > 80
                || r.text.ends_with(['.', '?', '!', '…'])
        }) {
            rows.push(Row {
                start_ms: a,
                end_ms: b,
                text: String::new(),
                label: String::new(),
                track,
                speaker: None,
                words: vec![],
            });
        }
        let r = rows.last_mut().unwrap();
        if !r.text.is_empty() && !w.join {
            r.text.push(' ')
        }
        r.text.push_str(&w.text);
        r.end_ms = b;
        r.words.push(Token {
            start_ms: a,
            end_ms: b,
            word: w.text,
        });
    }
    rows
}
#[derive(Default)]
struct Buf {
    audio: Vec<f32>,
    first: u64,
}
impl Buf {
    fn push(&mut self, chunk: &[f32]) {
        if self.audio.len() > 45 * 16000 {
            let n = 10 * 16000;
            self.audio.drain(..n);
            self.first += n as u64;
        }
        self.audio.extend_from_slice(chunk);
    }
    fn slice(&self, r: &Row) -> &[f32] {
        let pos = |n: u64| ((n * 16).saturating_sub(self.first) as usize).min(self.audio.len());
        &self.audio[pos(r.start_ms)..pos(r.end_ms)]
    }
}
struct Work<'a> {
    cfg: &'a Config,
    ui: &'a State,
    rows: Vec<Row>,
    speaker: Option<speaker::Speaker>,
    vectors: Vec<(usize, u64, Vec<f32>)>,
    journal: File,
    warning: String,
}
impl Work<'_> {
    fn audio_voice(&self, track: usize) -> bool {
        !self.cfg.live || self.cfg.call == 0 || !self.cfg.mic || track == 1
    }
    fn commit(&mut self, mut row: Row, buf: &Buf) -> Res<()> {
        if !self.audio_voice(row.track) {
            row.label = "Ведущий".into()
        } else {
            let name = if self.cfg.live && self.cfg.call > 0 {
                "Игрок"
            } else {
                "Голос"
            };
            if self.cfg.voices >= 2 {
                row.label = format!("{name} ?");
                if let Some(sp) = &self.speaker {
                    match sp.embed(buf.slice(&row)) {
                        Ok(v) => {
                            if !v.is_empty() {
                                self.vectors
                                    .push((self.rows.len(), row.end_ms - row.start_ms, v))
                            }
                        }
                        Err(e) => {
                            self.warning = format!("WeSpeaker недоступен. Текст сохранён. {e}");
                            self.speaker = None;
                        }
                    }
                }
            } else if self.cfg.live && self.cfg.call != 0 {
                row.label = "Игроки".into()
            }
        }
        serde_json::to_writer(&mut self.journal, &row)?;
        writeln!(self.journal)?;
        self.ui.lock().unwrap().rows.push(row.clone());
        self.rows.push(row);
        Ok(())
    }
    fn finish(&mut self) {
        if !self.vectors.is_empty() {
            self.ui.lock().unwrap().msg = "Сопоставляю голоса…".into();
            for (i, k) in speaker::cluster(&self.vectors, self.cfg.voices) {
                self.rows[i].speaker = Some(k);
                self.rows[i].label = self.rows[i].label.replace('?', &k.to_string());
            }
        }
        self.rows.sort_by_key(|r| r.start_ms);
        let mut u = self.ui.lock().unwrap();
        u.rows.clone_from(&self.rows);
        u.partial = Default::default();
        u.recording = false;
    }
    fn file(&mut self, m: &Models) -> Res<()> {
        let c = self.cfg;
        let mut src = win::Source::file(&c.path)?;
        let end = if c.limit > 0 {
            c.limit * 1000
        } else {
            u64::MAX
        };
        self.ui.lock().unwrap().total = src.total.min(end);
        let mut old = vec![];
        if let Some(p) = &c.resume {
            let info: serde_json::Value =
                serde_json::from_slice(&fs::read(p.join("Реплики.json"))?)?;
            old = serde_json::from_value::<Vec<Row>>(info["segments"].clone())?;
        }
        let base = old.last().map(|x| x.end_ms).unwrap_or_default();
        let mut old = old.into_iter().peekable();
        let mut t = Transcription::new(m, &c.lang, 1)?;
        let phrases = hints(c);
        if !phrases.is_empty() {
            t.set_context_phrases(&phrases, tinyasr::DEFAULT_CONTEXT_SCORE)
        }
        let mut pcm = vec![0; 64000];
        let mut audio = Buf::default();
        let mut pos = 0u64;
        loop {
            let paused = {
                let u = self.ui.lock().unwrap();
                u.pause && !u.stop
            };
            if paused {
                std::thread::sleep(Duration::from_millis(100));
                continue;
            }
            let n = if self.ui.lock().unwrap().stop {
                0
            } else {
                let count = pcm
                    .len()
                    .min(end.saturating_mul(16).saturating_sub(pos) as usize);
                if count == 0 {
                    0
                } else {
                    src.read(&mut pcm[..count])?
                }
            };
            if n == 0 {
                t.finish()
            } else {
                let part: Vec<_> = pcm[..n].iter().map(|&x| x as f32 / 32768.).collect();
                audio.push(&part);
                let offset = (base * 16).saturating_sub(pos) as usize;
                pos += n as u64;
                while old.peek().is_some_and(|x| x.end_ms * 16 <= pos) {
                    let mut r = old.next().unwrap();
                    r.speaker = None;
                    self.commit(r, &audio)?
                }
                if offset < n {
                    t.push(&part[offset..])
                }
                let mut u = self.ui.lock().unwrap();
                u.spent = pos / 16;
                u.msg = if pos < base * 16 {
                    "Восстанавливаю разметку…"
                } else {
                    "Расшифровываю файл…"
                }
                .into();
            }
            for words in t.by_ref() {
                for r in split(words, 0, base, pos / 16) {
                    self.commit(r, &audio)?;
                }
            }
            if n == 0 {
                break;
            }
        }
        if pos == 0 && !self.ui.lock().unwrap().stop {
            return Err("В аудиодорожке нет данных.".into());
        }
        Ok(())
    }
    fn record(&mut self, m: &Models, dir: &std::path::Path) -> Res<()> {
        let c = self.cfg;
        let phrases = hints(c);
        let mut rec = record::Recording::start(c, dir, self.ui)?;
        let mut channels = vec![];
        for _ in &rec.files {
            let now = Instant::now();
            let mut s = Session::new(
                m,
                &c.lang,
                Options {
                    beam: 1,
                    low_cpu: true,
                    clock: Some(Box::new(move || now.elapsed().as_secs_f64())),
                    ..Default::default()
                },
            )?;
            if !phrases.is_empty() {
                s.set_context_phrases(&phrases, tinyasr::DEFAULT_CONTEXT_SCORE)
            }
            channels.push((s, Buf::default()));
        }
        {
            let mut u = self.ui.lock().unwrap();
            u.msg = "Идёт запись".into();
            u.recording = true;
        }
        loop {
            let chunks = rec.next();
            let stop = matches!(&chunks, Ok(None) | Err(_));
            if self.ui.lock().unwrap().stop {
                let mut u = self.ui.lock().unwrap();
                u.msg = "Сохраняю запись…".into();
                u.recording = false
            }
            for (i, (s, audio)) in channels.iter_mut().enumerate() {
                let events = if let Ok(Some(ref x)) = chunks {
                    audio.push(&x[i]);
                    s.push(&x[i])
                } else {
                    s.finish()
                };
                for e in events {
                    match e {
                        Event::Commit(ws) => {
                            for r in split(ws, i, 0, rec.pos / 16) {
                                self.commit(r, audio)?;
                            }
                            self.ui.lock().unwrap().partial[i].clear();
                        }
                        Event::Partial { open, tail } => {
                            self.ui.lock().unwrap().partial[i] = open
                                .iter()
                                .chain(&tail)
                                .map(|w| w.text.as_str())
                                .collect::<Vec<_>>()
                                .join(" ")
                        }
                        _ => {}
                    }
                }
            }
            if stop {
                chunks?;
                break;
            }
        }
        Ok(())
    }
}
fn hints(c: &Config) -> Vec<&str> {
    c.hints
        .split([',', ';'])
        .map(str::trim)
        .filter(|x| !x.is_empty())
        .take(128)
        .collect()
}
pub fn run(c: &Config, ui: &State) -> Res<()> {
    win::init()?;
    let output = if c.folder.as_os_str().is_empty() {
        if c.live {
            PathBuf::from(std::env::var_os("USERPROFILE").ok_or("Выбери папку сохранения")?)
                .join("Music")
                .join("Реплика")
        } else {
            c.path.parent().ok_or("Выбери файл")?.to_owned()
        }
    } else {
        c.folder.clone()
    };
    let tag = if c.live {
        "Запись".into()
    } else {
        c.path
            .file_stem()
            .ok_or("Выбери файл")?
            .to_string_lossy()
            .chars()
            .take(74)
            .collect::<String>()
    };
    {
        let mut u = ui.lock().unwrap();
        u.msg = "Загружаю TinyASR…".into()
    }
    let m = model()?;
    let mut warning = String::new();
    let sp = if c.voices >= 2 {
        ui.lock().unwrap().msg = "Загружаю WeSpeaker…".into();
        match speaker::Speaker::load() {
            Ok(x) => Some(x),
            Err(e) => {
                warning = format!("WeSpeaker не загрузился. Сохранил только текст. {e}");
                None
            }
        }
    } else {
        None
    };
    if ui.lock().unwrap().stop {
        return Ok(());
    }
    fs::create_dir_all(&output)?;
    let name = format!("{} — {}", tag, win::date());
    let mut dir = output.join(&name);
    for n in 2..10002 {
        match fs::create_dir(&dir) {
            Ok(()) => break,
            Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {
                dir = output.join(format!("{name} ({n})"))
            }
            Err(e) => return Err(e.into()),
        }
    }
    {
        let mut u = ui.lock().unwrap();
        u.dir = dir.clone();
        u.msg = "Подключаю звук…".into();
    }
    let journal = dir.join("Черновик.jsonl");
    let mut w = Work {
        cfg: c,
        ui,
        rows: vec![],
        speaker: sp,
        vectors: vec![],
        journal: File::create_new(&journal)?,
        warning,
    };
    let result = if c.live {
        w.record(&m, &dir)
    } else {
        w.file(&m)
    };
    w.finish();
    let mut u = ui.lock().unwrap();
    let partial = result.is_err() || (!c.live && u.stop);
    u.can_resume = !c.live && partial && !w.rows.is_empty();
    let ms = u.spent;
    u.msg = "Экспорт…".into();
    drop(u);
    if !w.rows.is_empty() || ms > 0 {
        out::save(&dir, c, &w.rows, ms, partial)?;
    }
    drop(w.journal);
    let _ = fs::remove_file(journal);
    if ms == 0 && w.rows.is_empty() {
        let _ = fs::remove_dir(&dir);
    }
    result?;
    let mut u = ui.lock().unwrap();
    u.error = w.warning;
    u.msg = if partial {
        "Остановлено"
    } else if w.rows.is_empty() {
        "Речь не обнаружена"
    } else {
        "Готово"
    }
    .into();
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn split_honors_pause_stop_and_offsets() {
        let ws = [("Раз.", 0., 0.4), ("Два", 0.5, 0.9), ("три", 1.7, 2.)]
            .into_iter()
            .map(|(text, start, end)| Word {
                text: text.into(),
                start,
                end,
                join: false,
            })
            .collect();
        let r = split(ws, 1, 1000, 2900);
        assert_eq!(r.len(), 3);
        assert_eq!((r[0].start_ms, r[2].end_ms, r[2].track), (1000, 2900, 1));
    }
    #[test]
    fn stable_groups() {
        let data = (0..12)
            .map(|i| {
                let mut v = vec![0.; 256];
                v[i % 3] = 1.;
                (i, 2000, v)
            })
            .collect::<Vec<_>>();
        assert_eq!(
            speaker::cluster(&data, 3),
            (0..12).map(|i| (i, i % 3 + 1)).collect::<Vec<_>>()
        );
    }
    #[test]
    fn call_only_in_process_and_stop() {
        let cfg = Config {
            live: true,
            call: 99,
            lang: "ru".into(),
            folder: std::env::temp_dir(),
            ..Default::default()
        };
        let ui = State::default();
        let ctrl = ui.clone();
        let end = std::thread::spawn(move || {
            for _ in 0..250 {
                let mut view = ctrl.lock().unwrap();
                if view.spent >= 1350 {
                    view.stop = true;
                    return;
                }
                drop(view);
                std::thread::sleep(Duration::from_millis(50));
            }
            ctrl.lock().unwrap().stop = true;
        });
        run(&cfg, &ui).unwrap();
        end.join().unwrap();
        let u = ui.lock().unwrap();
        let p = &u.dir;
        assert!(u.spent >= 1350);
        assert!(p.join("Звонок.wav").metadata().unwrap().len() > 34000);
        assert!(!p.join("Микрофон.wav").exists());
        let s = fs::read_to_string(p.join("Реплики.json")).unwrap();
        let x: serde_json::Value = serde_json::from_str(&s).unwrap();
        assert_eq!(x["partial"], false);
        assert_eq!(x["tracks"][0], "Звонок.wav");
        assert!(p.join("Слушать.html").is_file());
        assert!(!p.join("Черновик.jsonl").exists());
    }
}
