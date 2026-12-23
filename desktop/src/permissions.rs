//! Accessibility and Screen Recording after an update. macOS ties both to the app's signature: when that changes, the
//! switch in System Settings stays on but no longer counts, and only removing the old entry helps. So Tandem remembers
//! that a permission once worked; when it stops, it reads as "stale" instead of "unknown" and can be renewed.

use std::path::PathBuf;

use serde_json::{json, Value};

const FILE: &str = "permissions.json";
/// Tandem's name for a permission, macOS's name for it (tccutil), and its page in System Settings.
const KINDS: [(&str, &str, &str); 2] = [("accessibility", "Accessibility", "Privacy_Accessibility"), ("screen", "ScreenCapture", "Privacy_ScreenCapture")];

fn path() -> Option<PathBuf> {
    crate::data_base().map(|b| crate::data_root(&b).join("Data").join(FILE))
}

/// Compares the state with what worked before: a permission that did and no longer does becomes "stale". Returns what
/// to remember from now on.
fn compare(perms: &mut Value, worked: &Value) -> Value {
    let mut now = json!({});
    for (kind, _, _) in KINDS {
        let granted = perms[kind] == "granted";
        now[kind] = json!(granted || worked[kind] == true);
        if !granted && worked[kind] == true {
            perms[kind] = json!("stale");
        }
    }
    now
}

/// Marks what an update switched off in a fresh perm_status answer.
pub(crate) fn mark_stale(perms: &mut Value) {
    let Some(file) = path() else { return };
    let worked = std::fs::read_to_string(&file).ok().and_then(|t| serde_json::from_str(&t).ok()).unwrap_or_else(|| json!({}));
    let now = compare(perms, &worked);
    if now != worked {
        if let Err(e) = std::fs::write(&file, now.to_string()) {
            eprintln!("couldn't remember the permissions: {e}");
        }
    }
}

/// The Settings page of a permission that can be renewed.
pub(crate) fn pane(kind: &str) -> Option<&'static str> {
    KINDS.iter().find(|k| k.0 == kind).map(|k| k.2)
}

/// Removes the app's own entry for one permission, and nobody else's.
pub(crate) fn forget(kind: &str, app_id: &str) -> bool {
    let Some((_, service, _)) = KINDS.iter().find(|k| k.0 == kind) else { return false };
    std::process::Command::new("/usr/bin/tccutil").args(["reset", service, app_id]).output().is_ok_and(|o| o.status.success())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_permission_that_worked_and_stopped_is_stale() {
        let mut first = json!({ "accessibility": "granted", "screen": "unknown", "mic": "granted" });
        let worked = compare(&mut first, &json!({}));
        assert_eq!(first["screen"], "unknown", "never allowed is not stale");
        let mut after = json!({ "accessibility": "unknown", "screen": "unknown" });
        let still = compare(&mut after, &worked);
        assert_eq!(after, json!({ "accessibility": "stale", "screen": "unknown" }));
        let mut again = json!({ "accessibility": "unknown", "screen": "granted" });
        compare(&mut again, &still);
        assert_eq!(again, json!({ "accessibility": "stale", "screen": "granted" }), "it stays stale until it works again");
    }

    #[test]
    fn only_known_permissions_can_be_renewed() {
        assert_eq!(pane("screen"), Some("Privacy_ScreenCapture"));
        assert_eq!(pane("mic"), None);
        assert!(!forget("All", "app.tandem.desktop"));
    }
}
