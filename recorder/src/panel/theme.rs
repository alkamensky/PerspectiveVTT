use eframe::egui::{self as e, vec2, Color32 as C, FontFamily, FontId, RichText, Stroke, Vec2};

pub const BG: C = C::from_rgb(23, 25, 28);
pub const PANEL: C = C::from_rgb(29, 32, 36);
pub const RAISED: C = C::from_rgb(43, 47, 52);
pub const LINE: C = C::from_rgb(55, 60, 65);
pub const INK: C = C::from_rgb(238, 241, 243);
pub const MUTED: C = C::from_rgb(166, 175, 184);
pub const MINT: C = C::from_rgb(124, 224, 192);
pub const RED: C = C::from_rgb(255, 149, 140);
pub const SELECTED: C = C::from_rgb(40, 67, 62);

pub fn medium(size: f32) -> FontId {
    FontId::new(size, FontFamily::Name("semibold".into()))
}

pub fn install(ctx: &e::Context) {
    ctx.set_theme(e::Theme::Dark);
    // Load the installed Windows faces, keeping egui's glyph fallbacks.
    let mut fonts = e::FontDefinitions::default();
    let dir = std::path::PathBuf::from(std::env::var_os("WINDIR").unwrap_or("C:\\Windows".into()))
        .join("Fonts");
    let mut family = fonts.families[&FontFamily::Proportional].clone();
    for (name, key) in [
        ("segoeui.ttf", FontFamily::Proportional),
        ("seguisb.ttf", medium(15.).family),
    ] {
        if let Ok(data) = std::fs::read(dir.join(name)) {
            fonts
                .font_data
                .insert(name.into(), e::FontData::from_owned(data).into());
            family.insert(0, name.into());
        }
        fonts.families.insert(key, family.clone());
    }
    ctx.set_fonts(fonts);
    ctx.style_mut(|style| {
        let v = &mut style.visuals;
        *v = e::Visuals::dark();
        v.override_text_color = Some(INK);
        v.panel_fill = BG;
        v.window_fill = PANEL;
        v.extreme_bg_color = BG;
        v.faint_bg_color = PANEL;
        v.selection.bg_fill = SELECTED;
        v.selection.stroke = Stroke::new(1.5_f32, MINT);
        v.widgets.noninteractive.bg_stroke = Stroke::new(1.0_f32, LINE);
        v.widgets.inactive.bg_fill = RAISED;
        v.widgets.inactive.weak_bg_fill = RAISED;
        v.widgets.inactive.bg_stroke = Stroke::new(1.0_f32, LINE);
        v.widgets.hovered.bg_fill = LINE;
        v.widgets.hovered.weak_bg_fill = LINE;
        v.widgets.hovered.bg_stroke = Stroke::new(1.0_f32, MINT);
        v.widgets.active.bg_stroke = Stroke::new(1.0_f32, MINT);
        for w in [
            &mut v.widgets.inactive,
            &mut v.widgets.hovered,
            &mut v.widgets.active,
            &mut v.widgets.open,
        ] {
            w.corner_radius = 8.into();
            w.expansion = 0.;
        }
        style.spacing.item_spacing = vec2(8., 8.);
        style.spacing.button_padding = vec2(12., 6.);
        style.spacing.interact_size.y = 32.;
        style.spacing.scroll = e::style::ScrollStyle::thin();
        style
            .text_styles
            .insert(e::TextStyle::Body, FontId::proportional(15.));
        style.text_styles.insert(e::TextStyle::Button, medium(14.));
    });
}

pub fn note(s: impl Into<String>) -> RichText {
    RichText::new(s).size(14.).color(MUTED)
}

#[derive(Clone, Copy)]
pub enum Mark {
    Settings,
    Record,
    File,
    Folder,
    Stop,
    Pin,
    Search,
    Copy,
    Pause,
    Resume,
    Close,
}

impl Mark {
    fn draw(self, p: &e::Painter, center: e::Pos2, color: C) {
        let s = Stroke::new(1.5_f32, color);
        let at = |x, y| center + vec2(x, y);
        let line = |a, b| {
            p.line_segment([a, b], s);
        };
        match self {
            Self::Record => {
                p.circle_stroke(center, 7., s);
                p.circle_filled(center, 3.5, color);
            }
            Self::Stop => {
                p.rect_filled(
                    e::Rect::from_center_size(center, Vec2::splat(12.)),
                    2.,
                    color,
                );
            }
            Self::Settings => {
                for (x, y) in [(-3., -4.), (3., 4.)] {
                    line(at(-8., y), at(x - 2.5, y));
                    p.circle_stroke(at(x, y), 2.5, s);
                    line(at(x + 2.5, y), at(8., y));
                }
            }
            Self::File => {
                for (i, h) in [3., 8., 5., 12., 7.].iter().enumerate() {
                    let x = i as f32 * 3.5 - 7.;
                    line(at(x, -h / 2.), at(x, h / 2.));
                }
            }
            Self::Folder => {
                p.add(e::Shape::closed_line(
                    vec![
                        at(-8., -6.),
                        at(-2., -6.),
                        at(0., -4.),
                        at(8., -4.),
                        at(8., 6.),
                        at(-8., 6.),
                    ],
                    s,
                ));
            }
            Self::Pin => {
                p.add(e::Shape::closed_line(
                    vec![
                        at(-4., -7.),
                        at(4., -7.),
                        at(3., -1.),
                        at(6., 3.),
                        at(-6., 3.),
                        at(-3., -1.),
                    ],
                    s,
                ));
                line(at(0., 3.), at(0., 8.));
            }
            Self::Copy => {
                p.rect_stroke(
                    e::Rect::from_min_max(at(-3., -3.), at(7., 7.)),
                    2.,
                    s,
                    e::StrokeKind::Middle,
                );
                p.add(e::Shape::line(
                    vec![
                        at(-5., 3.),
                        at(-7., 3.),
                        at(-7., -7.),
                        at(3., -7.),
                        at(3., -5.),
                    ],
                    s,
                ));
            }
            Self::Search => {
                p.circle_stroke(at(-1.5, -1.5), 5.5, s);
                line(at(2.5, 2.5), at(7., 7.));
            }
            Self::Pause => {
                for x in [-3., 3.] {
                    line(at(x, -6.), at(x, 6.));
                }
            }
            Self::Resume => {
                p.add(e::Shape::convex_polygon(
                    vec![at(-4., -7.), at(6., 0.), at(-4., 7.)],
                    color,
                    Stroke::NONE,
                ));
            }
            Self::Close => {
                line(at(-5., -5.), at(5., 5.));
                line(at(-5., 5.), at(5., -5.));
            }
        }
    }
}

pub fn action(ui: &mut e::Ui, width: f32, mark: Mark, name: &str, selected: bool) -> e::Response {
    let (rect, response) = ui.allocate_exact_size(vec2(width, 36.), e::Sense::click());
    if !name.is_empty() {
        response
            .widget_info(|| e::WidgetInfo::labeled(e::WidgetType::Button, ui.is_enabled(), name));
    }
    let hot = response.hovered();
    let (fill, color) = match mark {
        Mark::Record | Mark::File => (
            if hot {
                C::from_rgb(151, 235, 207)
            } else {
                MINT
            },
            BG,
        ),
        Mark::Stop => (
            if hot { RED } else { C::from_rgb(72, 43, 44) },
            if hot { BG } else { RED },
        ),
        _ if selected => (SELECTED, MINT),
        _ if hot => (LINE, INK),
        _ if name.is_empty() => (C::TRANSPARENT, MUTED),
        _ => (RAISED, INK),
    };
    let p = ui.painter();
    p.rect_filled(rect, 8., fill);
    if response.has_focus() || selected {
        p.rect_stroke(rect, 8., Stroke::new(1.0_f32, MINT), e::StrokeKind::Inside);
    }
    let text = p.layout_no_wrap(name.to_owned(), medium(15.), color);
    let offset = if name.is_empty() {
        0.
    } else {
        (text.size().x + 8.) / 2.
    };
    let icon = rect.center() - vec2(offset, 0.);
    mark.draw(p, icon, color);
    if !name.is_empty() {
        p.galley(icon + vec2(16., -text.size().y / 2.), text, color);
    }
    response
}

pub fn tool(ui: &mut e::Ui, mark: Mark, active: bool, hint: &str) -> bool {
    let response = action(ui, 32., mark, "", active);
    response.widget_info(|| e::WidgetInfo::labeled(e::WidgetType::Button, ui.is_enabled(), hint));
    response.on_hover_text(hint).clicked()
}
