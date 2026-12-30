//! The workspace window (M4): the full Tandem UI from ui/index.html (dist/workspace/). The global shortcut
//! (⌃⌥J on macOS, Ctrl+Shift+J elsewhere) shows and hides it; closing it hides it; it reopens where it was left,
//! as long as that place is still on a screen.

use std::path::PathBuf;

use serde_json::{json, Value};
use tauri::{AppHandle, LogicalPosition, LogicalSize, Manager, WebviewUrl, WebviewWindowBuilder};

use crate::supervisor::WORKSPACE_LABEL;

/// On Windows and Linux Ctrl+Alt is AltGr on many keyboards, so it's Ctrl+Shift there (same rule as senses' keys).
pub(crate) const SHORTCUT: &str = if cfg!(target_os = "macos") { "Control+Alt+KeyJ" } else { "Control+Shift+KeyJ" };
const STATE_FILE: &str = "workspace-window.json";
#[cfg(target_os = "macos")]
const TITLEBAR_HEIGHT: f64 = 48.0;
#[cfg(target_os = "macos")]
const TRAFFIC_LIGHT_X: f64 = 16.0;

#[cfg(target_os = "macos")]
mod mac_titlebar {
    use objc2::msg_send;
    use objc2::runtime::AnyObject;

    #[repr(C)]
    #[derive(Clone, Copy)]
    struct NsPoint {
        x: f64,
        y: f64,
    }
    #[repr(C)]
    #[derive(Clone, Copy)]
    struct NsSize {
        width: f64,
        height: f64,
    }
    #[repr(C)]
    #[derive(Clone, Copy)]
    struct NsRect {
        origin: NsPoint,
        size: NsSize,
    }

    unsafe impl objc2::encode::Encode for NsPoint {
        const ENCODING: objc2::encode::Encoding =
            objc2::encode::Encoding::Struct("CGPoint", &[f64::ENCODING, f64::ENCODING]);
    }
    unsafe impl objc2::encode::Encode for NsSize {
        const ENCODING: objc2::encode::Encoding =
            objc2::encode::Encoding::Struct("CGSize", &[f64::ENCODING, f64::ENCODING]);
    }
    unsafe impl objc2::encode::Encode for NsRect {
        const ENCODING: objc2::encode::Encoding =
            objc2::encode::Encoding::Struct("CGRect", &[NsPoint::ENCODING, NsSize::ENCODING]);
    }

    // NSWindowButton raw values (NSUInteger): Close = 0, Miniaturize = 1, Zoom = 2.
    const CLOSE_BUTTON: usize = 0;
    const MINIATURIZE_BUTTON: usize = 1;
    const ZOOM_BUTTON: usize = 2;

    /// Vertically centers the native macOS traffic lights inside a custom overlay titlebar of `bar_h` points
    /// at horizontal inset `x`. Tauri's `WebviewWindowBuilder::traffic_light_position` only stores the inset on
    /// wry's parent view (not tao's), so AppKit resets the buttons after `set_size`, `show`, resize, or focus
    /// changes — calling this directly and on the next main-thread turn keeps them locked to the UI midline.
    pub(super) fn apply(win: &tauri::WebviewWindow, x: f64, bar_h: f64) {
        if win.is_fullscreen().unwrap_or(false) {
            return;
        }
        let Ok(raw) = win.ns_window() else { return };
        let ns_win = raw as *mut AnyObject;
        if ns_win.is_null() {
            return;
        }
        unsafe {
            let close: *mut AnyObject = msg_send![ns_win, standardWindowButton: CLOSE_BUTTON];
            let mini: *mut AnyObject = msg_send![ns_win, standardWindowButton: MINIATURIZE_BUTTON];
            let zoom: *mut AnyObject = msg_send![ns_win, standardWindowButton: ZOOM_BUTTON];
            if close.is_null() || mini.is_null() {
                return;
            }
            let titlebar_view: *mut AnyObject = msg_send![close, superview];
            if titlebar_view.is_null() {
                return;
            }
            let container: *mut AnyObject = msg_send![titlebar_view, superview];
            if container.is_null() {
                return;
            }

            let win_frame: NsRect = msg_send![ns_win, frame];
            let mut container_frame: NsRect = msg_send![container, frame];
            container_frame.size.height = bar_h;
            container_frame.origin.y = win_frame.size.height - bar_h;
            let _: () = msg_send![container, setFrame: container_frame];

            let mut tb_frame: NsRect = msg_send![titlebar_view, frame];
            tb_frame.origin.y = 0.0;
            tb_frame.size.height = bar_h;
            let _: () = msg_send![titlebar_view, setFrame: tb_frame];

            let close_frame: NsRect = msg_send![close, frame];
            let mini_frame: NsRect = msg_send![mini, frame];
            let raw_pitch = (mini_frame.origin.x - close_frame.origin.x).abs();
            let pitch = if (14.0..=30.0).contains(&raw_pitch) { raw_pitch } else { 20.0 };

            for (i, btn) in [close, mini, zoom].into_iter().enumerate() {
                if btn.is_null() {
                    continue;
                }
                let f: NsRect = msg_send![btn, frame];
                let y = ((bar_h - f.size.height) / 2.0).round();
                let origin = NsPoint { x: x + (i as f64) * pitch, y };
                let _: () = msg_send![btn, setFrameOrigin: origin];
            }
        }
    }

    pub(super) fn schedule(win: &tauri::WebviewWindow, x: f64, bar_h: f64) {
        apply(win, x, bar_h);
        let w2 = win.clone();
        let _ = win.run_on_main_thread(move || apply(&w2, x, bar_h));
    }
}

/// Where the window was, in logical points: with a 2x and a 1x screen side by side, physical pixels from one
/// screen would be read with the other screen's scale.
#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) struct Place {
    pub x: i32,
    pub y: i32,
    pub w: u32,
    pub h: u32,
}

impl Place {
    fn to_json(self) -> Value {
        json!({ "x": self.x, "y": self.y, "w": self.w, "h": self.h })
    }

    fn from_json(v: &Value) -> Option<Place> {
        let int = |k: &str| v.get(k).and_then(Value::as_i64);
        Some(Place {
            x: i32::try_from(int("x")?).ok()?,
            y: i32::try_from(int("y")?).ok()?,
            w: u32::try_from(int("w")?).ok()?,
            h: u32::try_from(int("h")?).ok()?,
        })
    }
}

/// A saved place is used only if a usable part of it (100×100) is on one of the screens, so a window last seen on a
/// screen that's gone opens centered instead of off-screen.
pub(crate) fn on_a_screen(p: &Place, screens: &[Place]) -> bool {
    const SEEN: i64 = 100;
    screens.iter().any(|s| {
        let w = (i64::from(p.x) + i64::from(p.w)).min(i64::from(s.x) + i64::from(s.w)) - i64::from(p.x).max(i64::from(s.x));
        let h = (i64::from(p.y) + i64::from(p.h)).min(i64::from(s.y) + i64::from(s.h)) - i64::from(p.y).max(i64::from(s.y));
        w >= SEEN && h >= SEEN
    }) && p.w >= 400
        && p.h >= 300
}

fn state_path() -> Option<PathBuf> {
    crate::data_base().map(|b| crate::data_root(&b).join("Data").join(STATE_FILE))
}

fn load_place() -> Option<Place> {
    Place::from_json(&serde_json::from_str(&std::fs::read_to_string(state_path()?).ok()?).ok()?)
}

fn save_place(p: &Place) {
    let Some(path) = state_path() else { return };
    if let Some(dir) = path.parent() {
        let _ = std::fs::create_dir_all(dir);
    }
    let _ = std::fs::write(path, p.to_json().to_string());
}

/// The owner file in config/, or in _config/ while only the legacy folder exists. Decided per folder, the same rule as
/// the brain's folders.config_file, so both read the same file when both folders exist.
fn owner_file(root: &std::path::Path) -> PathBuf {
    let new = root.join("config");
    let old = root.join("_config");
    if !new.is_dir() && old.is_dir() { old.join("owner.md") } else { new.join("owner.md") }
}

fn onboarding_pending(root: &std::path::Path) -> bool {
    match std::fs::read_to_string(owner_file(root)) {
        Ok(text) => !text.lines().any(|line| {
            line.trim_start().strip_prefix("Name:").is_some_and(|name| !name.trim().is_empty())
        }),
        Err(_) => true,
    }
}

fn screens(app: &AppHandle) -> Vec<Place> {
    app.available_monitors()
        .unwrap_or_default()
        .iter()
        .map(|m| {
            let (p, s) = (m.position().to_logical::<f64>(m.scale_factor()), m.size().to_logical::<f64>(m.scale_factor()));
            Place { x: p.x as i32, y: p.y as i32, w: s.width as u32, h: s.height as u32 }
        })
        .collect()
}

/// Shows the window (building it the first time), or hides it when it's already in front.
pub(crate) fn toggle(app: &AppHandle) {
    if let Some(w) = app.get_webview_window(WORKSPACE_LABEL) {
        let front = w.is_visible().unwrap_or(false) && w.is_focused().unwrap_or(false);
        if front {
            hide(app);
        } else {
            show(app);
        }
        return;
    }
    show(app);
}

pub(crate) fn visible(app: &AppHandle) -> bool {
    app.get_webview_window(WORKSPACE_LABEL).is_some_and(|w| w.is_visible().unwrap_or(false))
}

/// How loud it is (0 to 1), for the ask bar's sphere: "mic" is the user, "voice" is Tandem speaking.
pub(crate) fn voice_level(app: &AppHandle, from: &str, v: f64) {
    if let Some(w) = app.get_webview_window(WORKSPACE_LABEL).filter(|w| w.is_visible().unwrap_or(false)) {
        let _ = w.eval(&voice_level_js(from, v));
    }
}

fn voice_level_js(from: &str, v: f64) -> String {
    format!("window.__voiceLevel&&__voiceLevel({})", json!({ "from": from, "v": v }))
}

pub(crate) fn hide(app: &AppHandle) {
    if let Some(w) = app.get_webview_window(WORKSPACE_LABEL) {
        let _ = w.hide();
    }
    crate::set_dock(app, crate::onboarding_open());
}

pub(crate) fn show(app: &AppHandle) {
    crate::set_dock(app, true);
    if let Some(w) = app.get_webview_window(WORKSPACE_LABEL) {
        let _ = w.show();
        let _ = w.set_focus();
        // A menu-bar app isn't activated from the background by macOS: put the window in front directly.
        crate::activate_window(app, WORKSPACE_LABEL);
        #[cfg(target_os = "macos")]
        mac_titlebar::schedule(&w, TRAFFIC_LIGHT_X, TITLEBAR_HEIGHT);
        return;
    }
    let pending = crate::data_base()
        .map(|base| crate::data_root(&base))
        .is_some_and(|root| onboarding_pending(&root));
    if pending {
        crate::set_onboarding_active(app, true);
    }
    let url = if pending { "workspace/onboarding/index.html" } else { "workspace/index.html" };
    let mut b = WebviewWindowBuilder::new(app, WORKSPACE_LABEL, WebviewUrl::App(url.into()))
        .title("Tandem")
        .inner_size(1440.0, 900.0)
        .min_inner_size(900.0, 600.0)
        .accept_first_mouse(true)
        .focused(true)
        .visible(false)
        .background_color(tauri::window::Color(11, 12, 15, 255));
    #[cfg(target_os = "macos")]
    {
        b = b
            .title_bar_style(tauri::TitleBarStyle::Overlay)
            .hidden_title(true)
            .traffic_light_position(LogicalPosition::new(TRAFFIC_LIGHT_X, TITLEBAR_HEIGHT - 16.0));
    }
    let w = match b.build() {
        Ok(w) => w,
        Err(e) => {
            eprintln!("workspace window failed to open: {e}");
            crate::set_dock(app, crate::onboarding_open());
            return;
        }
    };
    match load_place().filter(|p| on_a_screen(p, &screens(app))) {
        Some(p) => {
            // Position first: the size is then applied with the scale of the screen the window is on.
            let _ = w.set_position(LogicalPosition::new(p.x, p.y));
            let _ = w.set_size(LogicalSize::new(p.w, p.h));
        }
        None => {
            let _ = w.center();
        }
    }
    let app2 = app.clone();
    let win = w.clone();
    w.on_window_event(move |e| match e {
        tauri::WindowEvent::CloseRequested { api, .. } => {
            api.prevent_close();
            hide(&app2);
        }
        tauri::WindowEvent::Moved(_) => {
            if let (Ok(pos), Ok(size), Ok(scale), Ok(false)) = (win.outer_position(), win.inner_size(), win.scale_factor(), win.is_minimized()) {
                let (p, s) = (pos.to_logical::<f64>(scale), size.to_logical::<f64>(scale));
                save_place(&Place { x: p.x as i32, y: p.y as i32, w: s.width as u32, h: s.height as u32 });
            }
        }
        tauri::WindowEvent::Resized(_) => {
            if let (Ok(pos), Ok(size), Ok(scale), Ok(false)) = (win.outer_position(), win.inner_size(), win.scale_factor(), win.is_minimized()) {
                let (p, s) = (pos.to_logical::<f64>(scale), size.to_logical::<f64>(scale));
                save_place(&Place { x: p.x as i32, y: p.y as i32, w: s.width as u32, h: s.height as u32 });
            }
            #[cfg(target_os = "macos")]
            mac_titlebar::schedule(&win, TRAFFIC_LIGHT_X, TITLEBAR_HEIGHT);
        }
        tauri::WindowEvent::Focused(_)
        | tauri::WindowEvent::ScaleFactorChanged { .. }
        | tauri::WindowEvent::ThemeChanged(_) => {
            #[cfg(target_os = "macos")]
            mac_titlebar::schedule(&win, TRAFFIC_LIGHT_X, TITLEBAR_HEIGHT);
        }
        _ => {}
    });
    let _ = w.show();
    let _ = w.set_focus();
    crate::activate_window(app, WORKSPACE_LABEL);
    #[cfg(target_os = "macos")]
    mac_titlebar::schedule(&w, TRAFFIC_LIGHT_X, TITLEBAR_HEIGHT);
}

#[cfg(test)]
mod tests {
    use super::*;

    const SCREEN: Place = Place { x: 0, y: 0, w: 3024, h: 1964 };

    #[test]
    fn a_place_on_the_screen_is_kept() {
        assert!(on_a_screen(&Place { x: 200, y: 100, w: 1440, h: 900 }, &[SCREEN]));
        // Mostly off the right edge, but 100×100 still on it.
        assert!(on_a_screen(&Place { x: 2924, y: 100, w: 1440, h: 900 }, &[SCREEN]));
    }

    #[test]
    fn a_place_off_every_screen_is_not() {
        assert!(!on_a_screen(&Place { x: 5000, y: 100, w: 1440, h: 900 }, &[SCREEN]), "a screen that's gone");
        assert!(!on_a_screen(&Place { x: 2950, y: 100, w: 1440, h: 900 }, &[SCREEN]), "only a sliver showing");
        assert!(!on_a_screen(&Place { x: 0, y: 0, w: 200, h: 100 }, &[SCREEN]), "too small to use");
        assert!(!on_a_screen(&Place { x: 0, y: 0, w: 1440, h: 900 }, &[]), "no screens known");
    }

    #[test]
    fn a_second_screen_counts() {
        let left = Place { x: -2560, y: 0, w: 2560, h: 1440 };
        assert!(on_a_screen(&Place { x: -2000, y: 200, w: 1440, h: 900 }, &[SCREEN, left]));
    }

    #[test]
    fn the_shortcut_avoids_altgr_off_macos() {
        if cfg!(target_os = "macos") {
            assert_eq!(SHORTCUT, "Control+Alt+KeyJ");
        } else {
            assert_eq!(SHORTCUT, "Control+Shift+KeyJ");
        }
    }

    #[test]
    fn a_place_survives_the_file() {
        let p = Place { x: -12, y: 40, w: 1440, h: 900 };
        assert_eq!(Place::from_json(&serde_json::from_str(&p.to_json().to_string()).unwrap()), Some(p));
        assert_eq!(Place::from_json(&json!({ "x": 1, "y": 2, "w": -5, "h": 3 })), None, "a broken file is ignored");
    }

    #[test]
    fn first_run_waits_for_owner_details() {
        let root = std::env::temp_dir().join(format!("tandem-onboarding-{}", std::process::id()));
        let owner = root.join("config").join("owner.md");
        let _ = std::fs::remove_dir_all(&root);
        assert!(onboarding_pending(&root));
        std::fs::create_dir_all(owner.parent().unwrap()).unwrap();
        std::fs::write(&owner, "# Owner\n\nAdd the name and details that agents need.\n").unwrap();
        assert!(onboarding_pending(&root), "the template placeholder is not a completed setup");
        std::fs::write(&owner, "# Owner\n\nName: Benedikt\n").unwrap();
        assert!(!onboarding_pending(&root));
        std::fs::remove_dir_all(root).unwrap();
    }

    #[test]
    fn an_unmigrated_workspace_still_counts_as_set_up() {
        let root = std::env::temp_dir().join(format!("tandem-onboarding-legacy-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let legacy = root.join("_config").join("owner.md");
        std::fs::create_dir_all(legacy.parent().unwrap()).unwrap();
        std::fs::write(&legacy, "# Owner\n\nName: Benedikt\n").unwrap();
        assert!(!onboarding_pending(&root), "the legacy owner file is read until the migration ran");
        std::fs::create_dir_all(root.join("config")).unwrap();
        assert!(onboarding_pending(&root), "once config/ exists it is read, like the brain does, even before owner.md is in it");
        std::fs::write(root.join("config").join("owner.md"), "# Owner\n").unwrap();
        assert!(onboarding_pending(&root), "the new file wins once it exists");
        std::fs::remove_dir_all(root).unwrap();
    }
}
