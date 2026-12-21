// Native child-webview browser tabs attached to the workspace window.
// Unlike <iframe>, a native WKWebView / WebView2 / WebKitGTK child is a top-level document,
// so X-Frame-Options and CSP frame-ancestors do not block sites like X, YouTube, Google or Notion.

use serde_json::json;
use tauri::webview::{NewWindowResponse, PageLoadEvent, WebviewBuilder};
use tauri::{AppHandle, Emitter, LogicalPosition, LogicalSize, Manager, Url, WebviewUrl, WebviewWindow};

const PREFIX: &str = "browser-tab-";

fn tab_label(id: &str) -> Result<String, String> {
    if id.is_empty() || id.len() > 48 || !id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_') {
        return Err("invalid browser tab id".into());
    }
    Ok(format!("{PREFIX}{id}"))
}

fn parse_web_url(raw: &str) -> Result<Url, String> {
    let url = Url::parse(raw.trim()).map_err(|_| "invalid url".to_string())?;
    if !matches!(url.scheme(), "http" | "https") {
        return Err("only http and https urls are allowed".into());
    }
    if !url.username().is_empty() || url.password().is_some() {
        return Err("urls with embedded credentials are not allowed".into());
    }
    Ok(url)
}

fn hide_other_tabs(app: &AppHandle, keep: Option<&str>) {
    for (label, wv) in app.webviews() {
        if label.starts_with(PREFIX) && keep != Some(label.as_str()) {
            let _ = wv.hide();
        }
    }
}

fn clamp_bounds(x: f64, y: f64, width: f64, height: f64) -> (LogicalPosition<f64>, LogicalSize<f64>) {
    (
        LogicalPosition::new(x.max(0.0), y.max(0.0)),
        LogicalSize::new(width.max(1.0), height.max(1.0)),
    )
}

#[tauri::command]
pub(crate) fn browser_navigate(
    app: AppHandle,
    window: WebviewWindow,
    id: String,
    url: String,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
) -> Result<(), String> {
    let label = tab_label(&id)?;
    let parsed = parse_web_url(&url)?;
    let (pos, size) = clamp_bounds(x, y, width, height);

    hide_other_tabs(&app, Some(&label));

    if let Some(wv) = app.get_webview(&label) {
        let _ = wv.set_position(pos);
        let _ = wv.set_size(size);
        wv.navigate(parsed).map_err(|e| e.to_string())?;
        let _ = wv.show();
        return Ok(());
    }

    let parent_label = window.label().to_string();
    let app_nav = app.clone();
    let id_nav = id.clone();
    let parent_nav = parent_label.clone();

    let app_new = app.clone();
    let parent_new = parent_label.clone();

    let builder = WebviewBuilder::new(&label, WebviewUrl::External(parsed))
        .on_page_load(move |_wv, payload| {
            let loading = matches!(payload.event(), PageLoadEvent::Started);
            let _ = app_nav.emit_to(
                &parent_nav,
                "browser:nav",
                json!({
                    "id": id_nav,
                    "url": payload.url().as_str(),
                    "loading": loading,
                }),
            );
        })
        .on_new_window(move |new_url, _features| {
            if matches!(new_url.scheme(), "http" | "https") {
                let _ = app_new.emit_to(
                    &parent_new,
                    "browser:new-tab",
                    json!({ "url": new_url.as_str() }),
                );
            }
            NewWindowResponse::Deny
        });

    let parent = window.as_ref().window();
    let child = parent
        .add_child(builder, pos, size)
        .map_err(|e| e.to_string())?;
    let _ = child.show();
    let _ = child.set_focus();
    Ok(())
}

#[tauri::command]
pub(crate) fn browser_show(
    app: AppHandle,
    id: String,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
) -> Result<bool, String> {
    let label = tab_label(&id)?;
    let (pos, size) = clamp_bounds(x, y, width, height);
    hide_other_tabs(&app, Some(&label));
    if let Some(wv) = app.get_webview(&label) {
        let _ = wv.set_position(pos);
        let _ = wv.set_size(size);
        let _ = wv.show();
        return Ok(true);
    }
    Ok(false)
}

#[tauri::command]
pub(crate) fn browser_bounds(
    app: AppHandle,
    id: String,
    x: f64,
    y: f64,
    width: f64,
    height: f64,
) -> Result<(), String> {
    let label = tab_label(&id)?;
    let (pos, size) = clamp_bounds(x, y, width, height);
    if let Some(wv) = app.get_webview(&label) {
        let _ = wv.set_position(pos);
        let _ = wv.set_size(size);
    }
    Ok(())
}

#[tauri::command]
pub(crate) fn browser_hide_all(app: AppHandle) {
    hide_other_tabs(&app, None);
}

#[tauri::command]
pub(crate) fn browser_close(app: AppHandle, id: String) -> Result<(), String> {
    let label = tab_label(&id)?;
    if let Some(wv) = app.get_webview(&label) {
        let _ = wv.close();
    }
    Ok(())
}

#[tauri::command]
pub(crate) fn browser_action(app: AppHandle, id: String, action: String) -> Result<(), String> {
    let label = tab_label(&id)?;
    let Some(wv) = app.get_webview(&label) else {
        return Ok(());
    };
    match action.as_str() {
        "reload" => wv.reload().map_err(|e| e.to_string()),
        "back" => wv.eval("window.history.back()").map_err(|e| e.to_string()),
        "forward" => wv.eval("window.history.forward()").map_err(|e| e.to_string()),
        _ => Err("unknown browser action".into()),
    }
}

#[tauri::command]
pub(crate) fn browser_dom(
    app: AppHandle,
    id: String,
    action: String,
    text: Option<String>,
    selector: Option<String>,
    field: Option<String>,
    value: Option<String>,
) -> Result<(), String> {
    let label = tab_label(&id)?;
    let Some(wv) = app.get_webview(&label) else {
        return Err("browser tab not open".into());
    };
    let script = match action.as_str() {
        "click" => {
            let sel = serde_json::to_string(&selector.unwrap_or_default()).unwrap_or_else(|_| "\"\"".into());
            let txt = serde_json::to_string(&text.unwrap_or_default()).unwrap_or_else(|_| "\"\"".into());
            format!(
                "(() => {{ const s = {sel}; const t = {txt}.toLowerCase(); let el = s ? document.querySelector(s) : null; if (!el && t) {{ el = [...document.querySelectorAll('a,button,[role=button],input[type=submit]')].find(n => (n.innerText || n.value || n.getAttribute('aria-label') || '').trim().toLowerCase().includes(t)); }} if (el) el.click(); }})()"
            )
        }
        "fill" => {
            let fld = serde_json::to_string(&field.unwrap_or_default()).unwrap_or_else(|_| "\"\"".into());
            let val = serde_json::to_string(&value.unwrap_or_default()).unwrap_or_else(|_| "\"\"".into());
            format!(
                "(() => {{ const f = {fld}; const fl = f.toLowerCase(); const v = {val}; let el = null; try {{ el = document.querySelector(f); }} catch {{}} if (!el) {{ el = [...document.querySelectorAll('input:not([type=password]),textarea')].find(n => ((n.placeholder || n.name || n.getAttribute('aria-label') || '').toLowerCase().includes(fl))); }} if (el && el.type !== 'password') {{ el.focus(); el.value = v; el.dispatchEvent(new Event('input', {{ bubbles: true }})); el.dispatchEvent(new Event('change', {{ bubbles: true }})); }} }})()"
            )
        }
        _ => return Err("unknown browser dom action".into()),
    };
    wv.eval(&script).map_err(|e| e.to_string())
}
