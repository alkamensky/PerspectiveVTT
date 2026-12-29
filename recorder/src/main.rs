#![windows_subsystem = "windows"]
mod panel;
use eframe::egui as e;
use replika::{run, win, Config, Res, State};
use std::{io::BufRead, path::PathBuf};
fn icon() -> e::IconData {
    e::IconData {
        rgba: include_bytes!("icon.rgba").to_vec(),
        width: 64,
        height: 64,
    }
}
fn main() {
    let args = std::env::args_os().skip(1).collect::<Vec<_>>();
    let vtt = args.first().is_some_and(|s| s == "--vtt");
    if args.first().is_some_and(|s| s == "--file") {
        if let Err(err) = batch(&args) {
            eprintln!("{err}");
            std::process::exit(1)
        }
        return;
    }
    unsafe { win::init_ui() }
    let path = if vtt {
        PathBuf::new()
    } else {
        args.first().map(PathBuf::from).unwrap_or_default()
    };
    let path = if path.as_os_str().is_empty() {
        path
    } else {
        std::path::absolute(&path).unwrap_or(path)
    };
    let c = Config {
        live: vtt || path.as_os_str().is_empty(),
        mic: true,
        call: if vtt { 1 } else { 0 },
        lang: "ru".into(),
        path,
        ..Default::default()
    };
    let (tx, rx) = std::sync::mpsc::channel();
    if vtt {
        std::thread::spawn(move || {
            for line in std::io::stdin().lock().lines().map_while(Result::ok) {
                if line == "focus" {
                    let _ = tx.send(());
                }
            }
        });
    }
    let native = eframe::NativeOptions {
        viewport: e::ViewportBuilder::default()
            .with_icon(icon())
            .with_inner_size([if vtt { 432. } else { 448. }, 734.])
            .with_min_inner_size([366., 428.]),
        ..Default::default()
    };
    if let Err(e) = eframe::run_native(
        if vtt {
            "Реплика · PerspectiveVTT"
        } else {
            "Реплика"
        },
        native,
        Box::new(move |cc| Ok(Box::new(panel::App::new(&cc.egui_ctx, c, vtt, rx)))),
    ) {
        win::alert_text(&format!(
            "Не удалось открыть интерфейс. Проверь драйвер OpenGL. {e}"
        ))
    }
}
fn batch(args: &[std::ffi::OsString]) -> Res<()> {
    let path = std::path::absolute(PathBuf::from(args.get(1).ok_or("file")?))?;
    let mut c = Config {
        path,
        lang: "ru".into(),
        ..Default::default()
    };
    for pair in args[2..].chunks(2) {
        let val = pair.get(1).ok_or("arg")?;
        match pair[0].to_str() {
            Some("--out") => c.folder = val.into(),
            Some("--seconds") => c.limit = val.to_string_lossy().parse()?,
            Some("--voices") => c.voices = val.to_string_lossy().parse()?,
            Some("--language") => c.lang = val.to_string_lossy().to_string(),
            Some("--hints") => c.hints = val.to_string_lossy().to_string(),
            _ => return Err("arg".into()),
        }
    }
    if c.voices > 20 || c.limit > 864000 {
        return Err("range".into());
    }
    run(&c, &State::default())
}
