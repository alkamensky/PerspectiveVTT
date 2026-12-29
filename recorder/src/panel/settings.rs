use super::{theme::*, App};
use eframe::egui::{self as e, vec2, RichText as R};
use replika::win;

fn choices<T: PartialEq>(
    ui: &mut e::Ui,
    value: &mut T,
    labels: impl IntoIterator<Item = (T, &'static str)>,
) {
    let labels = labels.into_iter();
    let count = labels.size_hint().0 as f32;
    ui.horizontal(|ui| {
        ui.spacing_mut().item_spacing.x = 4.;
        ui.spacing_mut().button_padding.x = 4.;
        let w = (ui.available_width() + 4.) / count - 4.;
        for (v, label) in labels {
            let on = *value == v;
            let b = e::Button::new(R::new(label).color(if on { MINT } else { INK })).fill(if on {
                SELECTED
            } else {
                RAISED
            });
            if ui.add_sized([w, 32.], b).clicked() {
                *value = v;
            }
        }
    });
}

impl App {
    pub fn source(&self) -> String {
        match (self.c.live, self.c.mic, self.c.call) {
            (false, _, _) => self
                .c
                .path
                .file_name()
                .unwrap_or_default()
                .to_string_lossy()
                .into(),
            (true, true, 0) => "Микрофон".into(),
            (true, true, _) => format!("Микрофон и {}", self.c.app()),
            (true, false, 0) => "Выберите источник звука".into(),
            _ => self.c.app().into(),
        }
    }

    pub fn settings(&mut self, ui: &mut e::Ui) {
        let c = &mut self.c;
        ui.spacing_mut().item_spacing = vec2(8., 8.);
        choices(ui, &mut c.live, [(true, "Запись"), (false, "Из файла")]);
        if c.live {
            ui.checkbox(&mut c.mic, "Микрофон Windows")
                .on_hover_text("Устройство связи по умолчанию");
            choices(
                ui,
                &mut c.call,
                [(0, "Без звонка"), (1, "Discord"), (2, "Telegram")],
            );
            let hint = match (c.mic, c.call) {
                (false, 0) => "Включите микрофон или выберите звонок",
                (true, 0) => "Одна дорожка для всех за столом",
                (false, _) => "Только звук приложения, включая уведомления",
                _ => "Две дорожки. Микрофон подписан как «Ведущий».",
            };
            ui.label(note(hint));
        } else {
            if ui
                .add_sized(
                    [ui.available_width(), 32.],
                    e::Button::new("Выбрать аудио или видео"),
                )
                .clicked()
            {
                if let Some(p) = win::pick(false) {
                    c.path = p;
                }
            }
            if c.path.as_os_str().is_empty() {
                ui.label(note("Можно перетащить файл в окно"));
            } else {
                ui.add(
                    e::Label::new(note(
                        c.path.file_name().unwrap_or_default().to_string_lossy(),
                    ))
                    .truncate(),
                )
                .on_hover_text(c.path.display().to_string());
            }
        }
        ui.horizontal(|ui| {
            ui.label(if c.live && c.call > 0 {
                "Игроков в звонке"
            } else {
                "Голосов"
            });
            ui.with_layout(e::Layout::right_to_left(e::Align::Center), |ui| {
                e::ComboBox::from_id_salt("voices")
                    .selected_text(if c.voices < 2 {
                        "Без номеров".into()
                    } else {
                        c.voices.to_string()
                    })
                    .width(152.)
                    .show_ui(ui, |ui| {
                        ui.selectable_value(&mut c.voices, 0, "Без номеров");
                        for n in 2..=20 {
                            ui.selectable_value(&mut c.voices, n, n.to_string());
                        }
                    });
            });
        });
        if c.voices >= 2 {
            ui.label(note(
                "Номера уточняются в конце. «?» означает, что голос определён неточно.",
            ));
        }
        ui.separator();
        ui.label(note("Язык речи"));
        choices(
            ui,
            &mut c.lang,
            [
                ("ru".into(), "Русский"),
                ("uk".into(), "Українська"),
                ("en".into(), "English"),
            ],
        );
        ui.add(
            e::TextEdit::singleline(&mut c.hints)
                .margin(e::Margin::symmetric(10, 6))
                .desired_width(f32::INFINITY)
                .hint_text("Имена и термины через запятую")
                .char_limit(1800),
        );
        ui.separator();
        ui.horizontal(|ui| {
            if ui.button("Папка сохранения").clicked() {
                if let Some(p) = win::pick(true) {
                    c.folder = p;
                }
            }
            if !c.folder.as_os_str().is_empty() && ui.button("Сбросить").clicked() {
                c.folder.clear();
            }
        });
        let path = if !c.folder.as_os_str().is_empty() {
            c.folder.display().to_string()
        } else if c.live {
            "Музыка / Реплика".into()
        } else {
            "Рядом с исходным файлом".into()
        };
        ui.add(e::Label::new(note(&path)).truncate())
            .on_hover_text(path);
        ui.horizontal(|ui| {
            if ui.button("О программе").clicked() {
                self.about = true;
            }
            ui.label(note("Обработка на этом ПК"));
        });
        if c.live {
            ui.label(note("Предупредите участников перед записью"));
        }
    }
}
