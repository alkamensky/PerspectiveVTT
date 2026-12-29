use super::{theme::*, App};
use eframe::egui::{self as e, vec2, RichText as R};
use replika::{out, View};

fn time(ms: u64) -> String {
    if ms >= 3_600_000 {
        out::stamp(ms)
    } else {
        format!("{:02}:{:02}", ms / 60_000, ms / 1_000 % 60)
    }
}

fn line(ui: &mut e::Ui, ms: u64, name: &str, text: &str, partial: bool, long: bool) {
    // A fixed time column leaves the same reading edge for every speaker.
    ui.horizontal_top(|ui| {
        ui.spacing_mut().item_spacing.x = 12.;
        ui.allocate_ui_with_layout(
            vec2(if long { 52. } else { 36. }, 22.),
            e::Layout::left_to_right(e::Align::Center),
            |ui| {
                ui.set_min_width(ui.available_width());
                ui.label(
                    R::new(if long { out::stamp(ms) } else { time(ms) })
                        .size(13.)
                        .color(MUTED),
                );
            },
        );
        ui.vertical(|ui| {
            ui.spacing_mut().item_spacing.y = 2.;
            if !name.is_empty() {
                ui.label(
                    R::new(name)
                        .font(medium(14.))
                        .color(if partial { MUTED } else { MINT }),
                );
            }
            ui.add(
                e::Label::new(
                    R::new(text)
                        .size(17.)
                        .color(if partial { MUTED } else { INK }),
                )
                .wrap(),
            );
        });
    });
}

impl App {
    pub fn toggle_search(&mut self, ctx: &e::Context) {
        self.searching = !self.searching;
        if self.searching {
            ctx.memory_mut(|m| m.request_focus(e::Id::new("search")));
        } else {
            self.query.clear();
        }
    }

    pub fn tools(&mut self, ui: &mut e::Ui, u: &View) {
        if tool(ui, Mark::Search, self.searching, "Найти в диалоге (Ctrl+F)") {
            self.toggle_search(ui.ctx());
        }
        let copied = self.copied.is_some_and(|t| t.elapsed().as_secs_f32() < 1.5);
        if tool(
            ui,
            Mark::Copy,
            copied,
            if copied {
                "Скопировано"
            } else {
                "Копировать весь диалог"
            },
        ) {
            ui.ctx().copy_text(
                u.rows
                    .iter()
                    .map(|r| format!("[{}] {} {}\n", out::stamp(r.start_ms), r.label, r.text))
                    .collect(),
            );
            self.copied = Some(std::time::Instant::now());
            ui.ctx()
                .request_repaint_after(std::time::Duration::from_millis(1550));
        }
    }

    fn empty(&self, ui: &mut e::Ui, u: &View) {
        let (title, hint) = if self.busy {
            let status = if u.stop {
                "Сохранение…"
            } else if u.pause {
                "Пауза"
            } else if u.msg.is_empty() {
                "Подготовка…"
            } else {
                &u.msg
            };
            (status.to_owned(), "Здесь появятся первые реплики")
        } else if u.done {
            (
                u.msg.clone(),
                if u.error.is_empty() {
                    "Можно начать заново"
                } else {
                    "Проверьте настройки источника"
                },
            )
        } else if self.c.live {
            (self.source(), "Перед записью предупредите участников")
        } else if self.c.path.is_file() {
            (self.source(), "Файл готов к расшифровке")
        } else {
            (
                "Перетащите аудио или видео".into(),
                "Или выберите файл в настройках",
            )
        };
        ui.add_space((ui.available_height() / 2. - 64.).max(0.));
        ui.vertical_centered(|ui| {
            let (rect, _) = ui.allocate_exact_size(vec2(112., 44.), e::Sense::hover());
            for (i, h) in [
                4., 8., 14., 8., 18., 30., 16., 38., 22., 12., 26., 18., 8., 14., 6., 4.,
            ]
            .into_iter()
            .enumerate()
            {
                let center = rect.center() + vec2((i as f32 - 7.5) * 7., 0.);
                ui.painter().rect_filled(
                    e::Rect::from_center_size(center, vec2(3., h)),
                    2.,
                    if (4..12).contains(&i) { MINT } else { LINE },
                );
            }
            ui.add_space(4.);
            ui.add(e::Label::new(R::new(&title).font(medium(18.))).truncate())
                .on_hover_text(title);
            ui.label(note(hint));
        });
    }

    pub fn dialogue(&mut self, ui: &mut e::Ui, u: &View) -> bool {
        let resume = u.done && u.can_resume && ui.button("Продолжить прерванный файл").clicked();
        if self.searching {
            ui.horizontal(|ui| {
                ui.add(
                    e::TextEdit::singleline(&mut self.query)
                        .id(e::Id::new("search"))
                        .desired_width(ui.available_width() - 64.)
                        .margin(e::Margin::symmetric(10, 6))
                        .hint_text("Поиск по тексту и именам"),
                );
                if tool(ui, Mark::Close, false, "Закрыть поиск (Esc)") {
                    self.toggle_search(ui.ctx());
                }
            });
        }
        if u.rows.is_empty() && u.partial.iter().all(String::is_empty) {
            self.empty(ui, u);
            return resume;
        }
        let q = self.query.trim().to_lowercase();
        let long = u.spent >= 3_600_000;
        e::ScrollArea::vertical()
            .id_salt(("transcript", !q.is_empty()))
            .auto_shrink([false, false])
            .stick_to_bottom(q.is_empty())
            .show(ui, |ui| {
                ui.spacing_mut().item_spacing.y = 16.;
                let skip = if q.is_empty() {
                    u.rows.len().saturating_sub(250)
                } else {
                    0
                };
                if skip > 0 {
                    ui.label(note("Последние 250 реплик. Поиск по всей записи."));
                }
                let mut found = false;
                for r in u.rows.iter().skip(skip) {
                    if !q.is_empty()
                        && !r.text.to_lowercase().contains(&q)
                        && !r.label.to_lowercase().contains(&q)
                    {
                        continue;
                    }
                    line(ui, r.start_ms, &r.label, &r.text, false, long);
                    found = true;
                }
                if q.is_empty() {
                    for (i, text) in u.partial.iter().enumerate() {
                        if !text.is_empty() {
                            let name = if self.c.call > 0 && (!self.c.mic || i == 1) {
                                self.c.app()
                            } else {
                                "Микрофон"
                            };
                            line(ui, u.spent, name, text, true, long);
                        }
                    }
                    if u.done {
                        ui.label(note(format!(
                            "{} · {} · Реплик: {}",
                            u.msg,
                            time(u.spent),
                            u.rows.len()
                        )));
                    }
                } else if !found {
                    ui.label(note("Совпадений нет"));
                }
            });
        resume
    }
}
