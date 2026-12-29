use eframe::egui::{self as e, RichText as R};
use replika::{out, run, win, Config, State};
use std::time::Duration;
mod dialogue;
mod settings;
mod theme;
use theme::*;
pub struct App {
    pub(super) c: Config,
    pub(super) ui: State,
    busy: bool,
    pin: bool,
    pub(super) query: String,
    searching: bool,
    copied: Option<std::time::Instant>,
    vtt: bool,
    pub(super) options: bool,
    about: bool,
    confirm: bool,
    focus: std::sync::mpsc::Receiver<()>,
    last: Option<Config>,
    error: String,
}
impl App {
    pub fn new(
        ctx: &e::Context,
        c: Config,
        vtt: bool,
        focus: std::sync::mpsc::Receiver<()>,
    ) -> Self {
        theme::install(ctx);
        App {
            c,
            ui: State::default(),
            busy: false,
            pin: false,
            query: String::new(),
            searching: false,
            copied: None,
            vtt,
            options: false,
            about: false,
            confirm: false,
            focus,
            last: None,
            error: String::new(),
        }
    }

    fn launch(&mut self, cfg: Config) {
        self.query.clear();
        self.searching = false;
        self.copied = None;
        self.options = false;
        self.error.clear();
        self.confirm = false;
        self.ui = State::default();
        self.busy = true;
        let ui = self.ui.clone();
        self.last = Some(cfg.clone());
        let result = std::thread::Builder::new()
            .stack_size(8 << 20)
            .spawn(move || {
                let res = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                    run(&cfg, &ui).map_err(|e| e.to_string())
                }));
                ui.clear_poison();
                let mut u = ui.lock().unwrap_or_else(|e| e.into_inner());
                u.done = true;
                u.recording = false;
                match res {
                    Ok(Ok(())) => {
                        if u.msg.starts_with("Загружаю") {
                            u.msg = "Отменено".into()
                        }
                    }
                    Ok(Err(e)) => {
                        u.error = e;
                        u.msg = "Остановлено".into()
                    }
                    Err(_) => {
                        u.msg = "Сбой".into();
                        u.error = "Обработка прервана. Проверь файлы в папке записи.".into()
                    }
                }
            });
        if let Err(e) = result {
            self.busy = false;
            self.error = e.to_string();
        }
    }
    fn idle_bar(&mut self, ui: &mut e::Ui, u: &replika::View) -> bool {
        let has_rows = !u.rows.is_empty() && !self.options;
        let show_files = u.done && !self.options && u.dir.is_dir();
        let player = u.dir.join("Слушать.html");
        let can_play = show_files && player.is_file();
        let tools = 1 + 2 * usize::from(has_rows) + usize::from(show_files) + usize::from(can_play);
        let space = ui.available_width() - 40. * tools as f32;
        let compact = space < 284.;
        let settings_width = if compact {
            36.
        } else {
            (space * 0.43).min(168.)
        };
        let settings = action(
            ui,
            settings_width,
            Mark::Settings,
            if compact { "" } else { "Настройки" },
            self.options,
        );
        if settings
            .on_hover_text(if self.options {
                "Свернуть настройки (Esc)"
            } else {
                "Настройки записи и файла"
            })
            .clicked()
        {
            self.options = !self.options;
        }
        let valid = if self.c.live {
            self.c.mic || self.c.call > 0
        } else {
            self.c.path.is_file()
        };
        let width = space - settings_width - 8.;
        let (mark, label) = if self.c.live {
            (
                Mark::Record,
                if width < 144. {
                    "Запись"
                } else {
                    "Начать запись"
                },
            )
        } else {
            (
                Mark::File,
                if width < 144. {
                    "Снова"
                } else {
                    "Расшифровать"
                },
            )
        };
        let go = ui
            .add_enabled_ui(valid, |ui| {
                action(ui, width, mark, label, false)
                    .on_hover_text(self.source())
                    .clicked()
            })
            .inner;
        if can_play && tool(ui, Mark::Resume, false, "Слушать запись с таймкодами")
        {
            win::open(&player);
        }
        if show_files && tool(ui, Mark::Folder, false, "Открыть папку записи") {
            win::open(&u.dir);
        }
        if has_rows {
            self.tools(ui, u);
        }
        go
    }

    fn busy_bar(&mut self, ui: &mut e::Ui, u: &mut replika::View) {
        let has_rows = !u.rows.is_empty();
        // Keep Stop under the same point when search and copy become available.
        let width = ui.available_width() - 120.;
        let stop_width = if width >= 262. { 136. } else { 40. };
        let status_width = width - stop_width - 8.;
        ui.allocate_ui_with_layout(
            e::vec2(status_width, 36.),
            e::Layout::left_to_right(e::Align::Center),
            |ui| {
                ui.set_min_width(status_width);
                ui.spacing_mut().item_spacing.x = 6.;
                if !self.c.live
                    && !u.stop
                    && tool(
                        ui,
                        if u.pause { Mark::Resume } else { Mark::Pause },
                        false,
                        if u.pause {
                            "Продолжить"
                        } else {
                            "Пауза"
                        },
                    )
                {
                    u.pause = !u.pause;
                }
                if u.recording {
                    let (dot, _) = ui.allocate_exact_size(e::vec2(8., 8.), e::Sense::hover());
                    ui.painter().circle_filled(dot.center(), 4., RED);
                }
                ui.label(R::new(out::stamp(u.spent)).font(medium(15.)))
                    .on_hover_text(&u.msg);
                if self.c.live && u.recording {
                    let inputs = [
                        self.c.mic.then_some("Микрофон"),
                        (self.c.call != 0).then_some(self.c.app()),
                    ];
                    let tracks = inputs.into_iter().flatten();
                    let n = if self.c.mic && self.c.call != 0 {
                        2.
                    } else {
                        1.
                    };
                    let w = ui.available_width().clamp(16., 104.);
                    let (rect, response) =
                        ui.allocate_exact_size(e::vec2(w, 20.), e::Sense::hover());
                    let mut hints = vec![];
                    for (i, source) in tracks.enumerate() {
                        let level = u.meters[i].sqrt().min(1.);
                        let center = rect.center() + e::vec2(0., (i as f32 - (n - 1.) / 2.) * 9.);
                        let bar = e::Rect::from_center_size(center, e::vec2(w, 4.));
                        ui.painter().rect_filled(bar, 2., LINE);
                        ui.painter().rect_filled(
                            e::Rect::from_min_size(bar.min, e::vec2(w * level, 4.)),
                            2.,
                            MINT,
                        );
                        hints.push(source);
                    }
                    response.on_hover_text(hints.join("\n"));
                }
            },
        );
        if u.stop {
            ui.add_sized(
                [stop_width, 36.],
                e::Label::new(note("Сохранение…")).truncate(),
            );
        } else if action(
            ui,
            stop_width,
            Mark::Stop,
            if stop_width > 40. {
                "Остановить"
            } else {
                ""
            },
            false,
        )
        .on_hover_text("Остановить и сохранить")
        .clicked()
        {
            u.stop = true;
            u.pause = false;
            self.confirm = false;
        }
        if has_rows {
            self.tools(ui, u);
        } else {
            ui.add_space(80.);
        }
    }

    fn draw(&mut self, ctx: &e::Context) {
        let state = self.ui.clone();
        if state.lock().unwrap().done {
            self.busy = false;
        }
        if self.busy {
            ctx.request_repaint_after(Duration::from_millis(100));
            if ctx.input(|i| i.viewport().close_requested()) {
                ctx.send_viewport_cmd(e::ViewportCommand::CancelClose);
                self.confirm = true;
            }
        } else if let Some(p) = ctx.input(|i| {
            i.raw
                .dropped_files
                .iter()
                .filter_map(|f| f.path.clone())
                .find(|p| p.is_file())
        }) {
            self.c.live = false;
            self.c.path = p;
            self.options = true;
        }
        if self.focus.try_recv().is_ok() {
            ctx.send_viewport_cmd(e::ViewportCommand::Minimized(false));
            ctx.send_viewport_cmd(e::ViewportCommand::Focus);
        }
        if self.vtt {
            ctx.request_repaint_after(Duration::from_millis(300));
        }
        if ctx.input(|i| i.key_pressed(e::Key::Escape)) && !ctx.memory(|m| m.any_popup_open()) {
            if self.about {
                self.about = false;
            } else if self.options {
                self.options = false;
            } else if self.searching {
                self.toggle_search(ctx);
            }
        }
        if ctx.input_mut(|i| i.consume_key(e::Modifiers::COMMAND, e::Key::F))
            && !state.lock().unwrap().rows.is_empty()
        {
            self.options = false;
            if !self.searching {
                self.toggle_search(ctx);
            }
        }

        let mut start = false;
        e::TopBottomPanel::top("bar")
            .frame(
                e::Frame::new()
                    .fill(PANEL)
                    .inner_margin(e::Margin::symmetric(12, 10)),
            )
            .show(ctx, |ui| {
                ui.horizontal(|ui| {
                    let mut u = state.lock().unwrap();
                    if self.busy {
                        self.busy_bar(ui, &mut u);
                    } else {
                        start = self.idle_bar(ui, &u);
                    }
                    if tool(
                        ui,
                        Mark::Pin,
                        self.pin,
                        if self.pin {
                            "Открепить окно"
                        } else {
                            "Закрепить поверх игры"
                        },
                    ) {
                        self.pin = !self.pin;
                        ctx.send_viewport_cmd(e::ViewportCommand::WindowLevel(if self.pin {
                            e::WindowLevel::AlwaysOnTop
                        } else {
                            e::WindowLevel::Normal
                        }));
                    }
                });
                let u = state.lock().unwrap();
                let rect = ui.max_rect();
                let y = ui.min_rect().bottom() + 9.;
                ui.painter()
                    .hline(rect.x_range(), y, e::Stroke::new(1.0_f32, LINE));
                if self.busy && !self.c.live && u.total > 0 {
                    let end =
                        rect.left() + rect.width() * (u.spent as f32 / u.total as f32).min(1.);
                    ui.painter()
                        .hline(rect.left()..=end, y, e::Stroke::new(2.0_f32, MINT));
                }
            });
        if start {
            self.launch(self.c.clone());
            ctx.request_repaint();
            return;
        }
        let mut resume = false;
        e::CentralPanel::default()
            .frame(e::Frame::new().fill(BG).inner_margin(16))
            .show(ctx, |ui| {
                if self.options {
                    e::ScrollArea::vertical()
                        .id_salt("settings")
                        .auto_shrink([false, false])
                        .show(ui, |ui| self.settings(ui));
                    return;
                }
                let u = state.lock().unwrap();
                if self.busy && self.confirm {
                    ui.label(note(
                        "Остановите запись и дождитесь сохранения перед закрытием окна.",
                    ));
                }
                for error in [&u.error, &self.error] {
                    if !error.is_empty() {
                        ui.label(R::new(error).color(RED));
                    }
                }
                resume = self.dialogue(ui, &u);
            });
        if resume {
            if let Some(mut c) = self.last.clone() {
                c.resume = Some(state.lock().unwrap().dir.clone());
                self.c = c.clone();
                self.c.resume = None;
                self.launch(c);
                ctx.request_repaint();
            }
        }
        if self.about {
            e::Window::new("Реплика · 0.1")
                .open(&mut self.about)
                .collapsible(false)
                .default_width(345.)
                .show(ctx, |ui| {
                    e::ScrollArea::vertical().max_height(380.).show(ui, |ui| {
                        ui.label(include_str!("../../NOTICE.txt"));
                        ui.collapsing("Лицензии", |ui| {
                            ui.label(include_str!("../../LICENSES.txt"));
                        });
                    });
                });
        }
    }
}
impl eframe::App for App {
    fn update(&mut self, ctx: &e::Context, _: &mut eframe::Frame) {
        self.draw(ctx);
    }
}
