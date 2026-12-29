//! Render the real panel on an isolated local speech sample, without controlling the desktop.
#[path = "../src/panel/mod.rs"]
mod panel;
use eframe::egui::{self as e, Event, ViewportCommand};
use replika::Config;
use std::{
    path::PathBuf,
    time::{Duration, Instant},
};

struct Check {
    app: panel::App,
    sample: PathBuf,
    shots: PathBuf,
    step: u32,
    start: Instant,
}
impl eframe::App for Check {
    fn raw_input_hook(&mut self, _: &e::Context, input: &mut e::RawInput) {
        input
            .events
            .retain(|evt| matches!(evt, Event::Screenshot { .. }));
        input.focused = true;
        input.dropped_files.clear();
        let pointer = match self.step {
            5 | 6 | 11 | 12 => Some((80., 28.)),
            20 | 21 => {
                assert!(!self.app.c.live && self.app.c.path == self.sample);
                Some((250., 28.))
            }
            35 | 36 => Some((320., 28.)),
            _ => None,
        };
        if let Some((x, y)) = pointer {
            let pos = e::pos2(x, y);
            input.events.push(Event::PointerMoved(pos));
            input.events.push(Event::PointerButton {
                pos,
                button: e::PointerButton::Primary,
                pressed: matches!(self.step, 5 | 11 | 20 | 35),
                modifiers: Default::default(),
            });
        } else {
            input.events.push(Event::PointerGone);
        }
        if self.step == 16 {
            input.dropped_files.push(e::DroppedFile {
                path: Some(self.sample.clone()),
                ..Default::default()
            });
        }
        if self.step == 39 {
            input.events.push(Event::Text("башн".into()));
        }
        if self.step == 44 {
            input.events.push(Event::Key {
                key: e::Key::Escape,
                physical_key: None,
                pressed: true,
                repeat: false,
                modifiers: Default::default(),
            });
        }
    }
    fn update(&mut self, ctx: &e::Context, frame: &mut eframe::Frame) {
        assert!(
            self.start.elapsed() < Duration::from_secs(60),
            "panel timeout"
        );
        for event in ctx.input(|i| i.events.clone()) {
            if let Event::Screenshot {
                image, user_data, ..
            } = event
            {
                let name = user_data.data.unwrap().downcast::<&str>().unwrap();
                let rgba: Vec<u8> = image.pixels.iter().flat_map(|p| p.to_array()).collect();
                image::save_buffer(
                    self.shots.join(format!("{name}.png")),
                    &rgba,
                    image.width() as u32,
                    image.height() as u32,
                    image::ColorType::Rgba8,
                )
                .unwrap();
            }
        }
        self.app.update(ctx, frame);
        let state = self.app.ui.lock().unwrap();
        assert!(state.error.is_empty(), "{}", state.error);
        let name = match self.step {
            3 => Some("02-idle"),
            9 => {
                assert!(self.app.options);
                Some("03-settings")
            }
            14 => {
                assert!(!self.app.options);
                Some("04-collapsed")
            }
            18 => Some("05-file-settings"),
            23 => {
                assert!(!self.app.options);
                Some("07-start")
            }
            26 if state.rows.len() < 5 && !state.done => {
                return ctx.request_repaint_after(Duration::from_millis(40))
            }
            27 => Some("08-progress"),
            28 if !state.done => return ctx.request_repaint_after(Duration::from_millis(40)),
            32 => {
                assert!(!state.rows.is_empty() && state.dir.join("Реплики.json").is_file());
                println!("Exported {} segments", state.rows.len());
                Some("09-result")
            }
            41 => {
                assert_eq!(self.app.query, "башн");
                Some("10-search")
            }
            46 => {
                assert!(self.app.query.is_empty());
                ctx.send_viewport_cmd(ViewportCommand::InnerSize(e::vec2(366., 428.)));
                None
            }
            52 => Some("11-small"),
            56 => {
                ctx.send_viewport_cmd(ViewportCommand::Close);
                None
            }
            _ => None,
        };
        if let Some(name) = name {
            ctx.send_viewport_cmd(ViewportCommand::Screenshot(e::UserData::new(name)));
        }
        self.step += 1;
        ctx.request_repaint_after(Duration::from_millis(30));
    }
}

fn main() -> eframe::Result {
    let sample =
        std::path::absolute(std::env::args_os().nth(1).expect("Pass a sample WAV")).unwrap();
    let shots = std::path::absolute("../artifacts/replika").unwrap();
    std::fs::create_dir_all(&shots).unwrap();
    let opts = eframe::NativeOptions {
        viewport: e::ViewportBuilder::default()
            .with_inner_size([432., 734.])
            .with_active(false),
        ..Default::default()
    };
    eframe::run_native(
        "Реплика · Проверка",
        opts,
        Box::new(move |cc| {
            let config = Config {
                live: true,
                mic: true,
                call: 1,
                lang: "ru".into(),
                ..Default::default()
            };
            let app = panel::App::new(&cc.egui_ctx, config, true, std::sync::mpsc::channel().1);
            Ok(Box::new(Check {
                app,
                sample,
                shots,
                step: 0,
                start: Instant::now(),
            }))
        }),
    )
}
