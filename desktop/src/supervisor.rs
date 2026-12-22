// The app's two children (CONTRACTS §1): senses, the Node sidecar (finding Node, starting it, reading its messages),
// and the brain (Python). Both get the same launch token and ports; both are restarted after a crash with the same
// backoff, and ended with the app.

use super::*;
use std::ffi::OsString;
use std::io::{BufRead, BufReader};
use std::process::ChildStdin;
use std::sync::OnceLock;

/// The app's environment variables are TANDEM_<NAME>. The name from before the rename, JARVIS_<NAME>, still works as a
/// fallback, so scripts and shells set up for Jarvis keep working. Anything the app sets itself uses TANDEM_<NAME>.
pub(crate) fn app_env(name: &str) -> Option<OsString> {
    std::env::var_os(format!("TANDEM_{name}")).or_else(|| std::env::var_os(format!("JARVIS_{name}")))
}

/// Made once per launch: the token every request between the processes carries, and the two ports they listen on.
pub(crate) struct Launch {
    pub token: String,
    pub brain_port: u16,
    pub senses_port: u16,
}

static LAUNCH: OnceLock<Launch> = OnceLock::new();

pub(crate) fn launch() -> &'static Launch {
    LAUNCH.get_or_init(|| Launch { token: new_token(), brain_port: free_port(), senses_port: free_port() })
}

/// 32 random bytes, hex (CONTRACTS §1).
fn new_token() -> String {
    let mut bytes = [0u8; 32];
    getrandom::fill(&mut bytes).expect("the system has no source of random bytes");
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// A port free on 127.0.0.1 right now (the system picks it; the child binds it a moment later).
fn free_port() -> u16 {
    std::net::TcpListener::bind(("127.0.0.1", 0)).and_then(|l| l.local_addr()).map(|a| a.port()).unwrap_or(0)
}

/// What both children are started with (CONTRACTS §1). `home` is the app's folder, already moved from ~/Jarvis or
/// ~/Roamies if needed, so all three processes use the same one.
pub(crate) fn child_env(l: &Launch, home: Option<&std::path::Path>) -> Vec<(&'static str, OsString)> {
    let mut env = vec![
        ("TANDEM_TOKEN", OsString::from(&l.token)),
        ("TANDEM_BRAIN_PORT", OsString::from(l.brain_port.to_string())),
        ("TANDEM_SENSES_PORT", OsString::from(l.senses_port.to_string())),
    ];
    // Finder launches omit the npm launchers and the node used by their shebangs.
    #[cfg(target_os = "macos")]
    {
        let inherited = std::env::var_os("PATH").unwrap_or_else(|| "/usr/bin:/bin:/usr/sbin:/sbin".into());
        let mut dirs: Vec<_> = std::env::split_paths(&inherited).collect();
        if let Some(user) = std::env::var_os("HOME") {
            dirs.push(PathBuf::from(user).join(".local/bin"));
        }
        dirs.extend([PathBuf::from("/opt/homebrew/bin"), PathBuf::from("/usr/local/bin")]);
        if let Ok(path) = std::env::join_paths(dirs) {
            env.push(("PATH", path));
        }
    }
    if let Some(h) = home {
        env.push(("TANDEM_HOME", h.as_os_str().to_owned()));
    }
    env
}

fn home_dir() -> Option<PathBuf> {
    crate::data_base().map(|base| crate::data_root(&base))
}

/// The window the Bridge belongs to (built in M4). Only it gets the token: the overlays and the panel don't talk to
/// the brain, so they have no reason to hold it.
pub(crate) const WORKSPACE_LABEL: &str = "workspace";

pub(crate) fn bridge_info_for(label: &str) -> Result<Value, String> {
    if label != WORKSPACE_LABEL {
        return Err("bridge_info is only for the workspace window".into());
    }
    let l = launch();
    Ok(json!({ "port": l.brain_port, "token": l.token }))
}

// Set once the app is quitting: the children then exit on purpose and must not be restarted.
pub(crate) static QUITTING: AtomicBool = AtomicBool::new(false);
const BACKOFF_SECS: [u64; 3] = [1, 3, 10];
const CRASH_WINDOW: Duration = Duration::from_secs(300);

/// One child's restart state. The generation is bumped per spawn, so a process replaced by a manual restart doesn't
/// trigger an automatic one; crashes within the last 5 minutes pick the wait before the next try, and after the
/// third the child is left stopped.
struct Keeper {
    generation: AtomicUsize,
    crashes: Mutex<Vec<Instant>>,
}

impl Keeper {
    const fn new() -> Self {
        Keeper { generation: AtomicUsize::new(0), crashes: Mutex::new(Vec::new()) }
    }
    fn next(&self) -> usize {
        self.generation.fetch_add(1, Ordering::SeqCst) + 1
    }
    /// Still the process to look after: the app isn't quitting and no newer one was started.
    fn current(&self, generation: usize) -> bool {
        !QUITTING.load(Ordering::SeqCst) && self.generation.load(Ordering::SeqCst) == generation
    }
    /// Records a crash; the wait before the restart, or None when it crashed too often.
    fn crashed(&self) -> Option<Duration> {
        let mut crashes = self.crashes.lock().unwrap();
        crashes.retain(|t| t.elapsed() < CRASH_WINDOW);
        crashes.push(Instant::now());
        backoff(crashes.len())
    }
}

fn backoff(attempt: usize) -> Option<Duration> {
    attempt.checked_sub(1).and_then(|i| BACKOFF_SECS.get(i)).map(|s| Duration::from_secs(*s))
}

static SENSES: Keeper = Keeper::new();
static BRAIN: Keeper = Keeper::new();

// ---------- senses (the Node sidecar) ----------

fn find_node() -> Option<PathBuf> {
    if let Some(p) = app_env("NODE") {
        return Some(PathBuf::from(p));
    }
    // The Node.js shipped inside the app (bundle.externalBin), so users don't need Node installed. Named tandem-node:
    // a .deb installs it as /usr/bin/tandem-node, and /usr/bin/node belongs to the nodejs package (#67).
    if let Some(p) = helper_binary("tandem-node") {
        return Some(p);
    }
    find_on_path(if cfg!(windows) { "node.exe" } else { "node" })
}

/// GUI apps don't get the shell's PATH on macOS, so the usual install folders are checked too.
fn find_on_path(exe: &str) -> Option<PathBuf> {
    let mut dirs: Vec<PathBuf> = std::env::var_os("PATH").map(|p| std::env::split_paths(&p).collect()).unwrap_or_default();
    if let Some(home) = std::env::var_os("HOME") {
        dirs.push(PathBuf::from(home).join(".local/bin"));
    }
    for d in ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", "C:\\Program Files\\nodejs"] {
        dirs.push(PathBuf::from(d));
    }
    dirs.into_iter().map(|d| d.join(exe)).find(|p| p.is_file())
}

fn sidecar_script(app: &AppHandle) -> Option<PathBuf> {
    let bundled = app.path().resource_dir().map(|d| d.join("sidecar").join("sidekick.mjs"));
    match bundled {
        Ok(p) if p.is_file() => Some(p),
        #[cfg(debug_assertions)]
        _ => Some(PathBuf::from(concat!(env!("CARGO_MANIFEST_DIR"), "/../senses/sidekick.mjs"))),
        #[cfg(not(debug_assertions))]
        _ => None,
    }
}

pub(crate) fn spawn_sidecar(app: &AppHandle) {
    let Some(node) = find_node() else {
        fallback_menu(app, "Tandem is missing a part; reinstall it");
        return;
    };
    let Some(script) = sidecar_script(app) else {
        fallback_menu(app, "Tandem is missing a part; reinstall it");
        return;
    };
    let generation = SENSES.next();
    let stderr = log_stdio("sidekick.log");
    let mut cmd = Command::new(node);
    hide_console(&mut cmd);
    cmd.arg(&script)
        .env("TANDEM_VERSION", app.package_info().version.to_string())
        .env("TANDEM_HANDS", helper_binary("tandem-hands").map(|p| p.to_string_lossy().into_owned()).unwrap_or_default())
        .envs(child_env(launch(), home_dir().as_deref()))
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(stderr);
    // Linux: "x11" or "wayland", for what the sidecar offers and how it words things (platform.mjs).
    // Windows: which program owns the tray icon, so the sidecar can show it next to the clock (wintray.mjs).
    #[cfg(windows)]
    cmd.env("TANDEM_EXE", std::env::current_exe().map(|p| p.to_string_lossy().into_owned()).unwrap_or_default());
    #[cfg(target_os = "linux")]
    cmd.env("TANDEM_SESSION", crate::linux::session().name()).env("TANDEM_LAUNCH", crate::linux::launch_command());
    if let Some(dir) = script.parent() {
        cmd.current_dir(dir);
    }
    sidecar_group(&mut cmd);
    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(e) => {
            fallback_menu(app, &format!("Tandem failed to start: {e}"));
            return;
        }
    };
    *app.state::<Sidecar>().0.lock().unwrap() = child.stdin.take();
    let stdout = child.stdout.take().expect("piped stdout");
    let pid = child.id();
    let app = app.clone();
    thread::spawn(move || {
        for line in BufReader::new(stdout).lines().map_while(Result::ok) {
            let Ok(msg) = serde_json::from_str::<Value>(&line) else { continue };
            let app2 = app.clone();
            let _ = app.run_on_main_thread(move || handle_sidecar(&app2, msg));
        }
        end_orphans(pid, child.wait().ok());
        *app.state::<Sidecar>().0.lock().unwrap() = None;
        if !SENSES.current(generation) {
            return;
        }
        let app2 = app.clone();
        let Some(wait) = SENSES.crashed() else {
            let _ = app.run_on_main_thread(move || fallback_menu(&app2, "Tandem stopped"));
            return;
        };
        thread::sleep(wait);
        if SENSES.current(generation) {
            let _ = app.run_on_main_thread(move || spawn_sidecar(&app2));
        }
    });
}

// macOS: the sidecar leads its own process group, so if it's killed outright (force quit, out of memory) the Claude
// Code it started goes too; on any normal exit Node ends it itself. Not Linux: apps opened there with xdg-open or gio
// can land in the group, and must outlive a sidecar crash.
#[cfg(target_os = "macos")]
fn sidecar_group(cmd: &mut Command) {
    own_group(cmd);
}
#[cfg(not(target_os = "macos"))]
fn sidecar_group(_: &mut Command) {}

#[cfg(unix)]
fn own_group(cmd: &mut Command) {
    std::os::unix::process::CommandExt::process_group(cmd, 0);
}

fn end_orphans(pid: u32, status: Option<std::process::ExitStatus>) {
    #[cfg(target_os = "macos")]
    if status.and_then(|s| std::os::unix::process::ExitStatusExt::signal(&s)).is_some() {
        kill_group(pid);
    }
    #[cfg(not(target_os = "macos"))]
    let _ = (pid, status);
}

#[cfg(unix)]
fn kill_group(pid: u32) {
    let _ = Command::new("/bin/kill").args(["-TERM", "--", &format!("-{pid}")]).stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null()).status();
}

// ---------- the brain (Python) ----------

/// The running brain: its stdin is held open (the brain ends itself when it closes, so it can't outlive a crashed
/// app), and its pid leads its process group, so quitting ends `uv` and Python together.
pub(crate) struct Brain(pub Mutex<Option<(u32, ChildStdin)>>);

fn brain_command(app: &AppHandle) -> Option<Command> {
    if !cfg!(debug_assertions) {
        let root = app.path().resource_dir().ok()?.join("brain");
        let python = root.join("bin/python3.13");
        if !python.is_file() {
            return None;
        }
        let mut cmd = Command::new(python);
        cmd.current_dir(root).args(["-IB", "-m", "tandem_brain.main"]);
        return Some(cmd);
    }
    let project = PathBuf::from(concat!(env!("CARGO_MANIFEST_DIR"), "/../brain"));
    let venv_python = if cfg!(windows) {
        project.join(".venv").join("Scripts").join("python.exe")
    } else {
        project.join(".venv").join("bin").join("python")
    };
    if app_env("UV").is_none() && venv_python.is_file() {
        let mut cmd = Command::new(venv_python);
        cmd.args(["-m", "tandem_brain.main"]);
        cmd.current_dir(project);
        return Some(cmd);
    }
    let uv = app_env("UV").map(PathBuf::from).or_else(|| find_on_path(if cfg!(windows) { "uv.exe" } else { "uv" }))?;
    let mut cmd = Command::new(uv);
    cmd.arg("run").arg("--quiet").arg("--frozen").arg("--project").arg(&project).args(["python", "-m", "tandem_brain.main"]);
    cmd.current_dir(project);
    Some(cmd)
}

pub(crate) fn spawn_brain(app: &AppHandle) {
    let Some(mut cmd) = brain_command(app) else {
        eprintln!("brain: not started (no uv found, or a release build without the bundled Python)");
        return;
    };
    let generation = BRAIN.next();
    hide_console(&mut cmd);
    if let Some(hands) = helper_binary("tandem-hands") {
        cmd.env("TANDEM_HANDS_BIN", hands);
    }
    cmd.envs(child_env(launch(), home_dir().as_deref()))
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(log_stdio("brain-stderr.log"));
    #[cfg(unix)]
    own_group(&mut cmd);
    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(e) => {
            eprintln!("brain: failed to start: {e}");
            return;
        }
    };
    let pid = child.id();
    *app.state::<Brain>().0.lock().unwrap() = child.stdin.take().map(|s| (pid, s));
    let app = app.clone();
    thread::spawn(move || {
        let status = child.wait().ok();
        #[cfg(unix)]
        if status.and_then(|s| std::os::unix::process::ExitStatusExt::signal(&s)).is_some() {
            kill_group(pid);
        }
        #[cfg(not(unix))]
        let _ = (status, pid);
        if !BRAIN.current(generation) {
            return;
        }
        *app.state::<Brain>().0.lock().unwrap() = None;
        let Some(wait) = BRAIN.crashed() else {
            eprintln!("brain: stopped after crashing three times in five minutes");
            return;
        };
        thread::sleep(wait);
        if BRAIN.current(generation) {
            spawn_brain(&app);
        }
    });
}

/// Ends the brain when the app quits (after QUITTING is set, so it isn't restarted): its whole group, and its
/// stdin closes with it.
pub(crate) fn stop_brain(app: &AppHandle) {
    if let Some((pid, stdin)) = app.state::<Brain>().0.lock().unwrap().take() {
        drop(stdin);
        #[cfg(unix)]
        kill_group(pid);
        #[cfg(not(unix))]
        let _ = pid;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn each_launch_has_one_token_and_two_free_ports() {
        let l = launch();
        assert_eq!(l.token.len(), 64, "32 bytes, hex");
        assert!(l.token.chars().all(|c| c.is_ascii_hexdigit()));
        assert_ne!(l.token, new_token(), "random, not fixed");
        assert!(l.brain_port > 0 && l.senses_port > 0 && l.brain_port != l.senses_port);
        assert!(std::ptr::eq(l, launch()), "made once");
    }

    #[test]
    fn both_children_get_the_same_environment() {
        let l = Launch { token: "t".repeat(64), brain_port: 4100, senses_port: 4101 };
        let env = child_env(&l, Some(std::path::Path::new("/x/Tandem")));
        let get = |k: &str| env.iter().find(|(n, _)| *n == k).map(|(_, v)| v.to_string_lossy().into_owned());
        #[cfg(target_os = "macos")]
        {
            let path = get("PATH").expect("Finder launch needs CLI and node directories");
            let dirs: Vec<_> = std::env::split_paths(&path).collect();
            for dir in ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin"] {
                assert!(dirs.contains(&PathBuf::from(dir)));
            }
        }
        assert_eq!(get("TANDEM_TOKEN").as_deref(), Some("t".repeat(64).as_str()));
        assert_eq!(get("TANDEM_BRAIN_PORT").as_deref(), Some("4100"));
        assert_eq!(get("TANDEM_SENSES_PORT").as_deref(), Some("4101"));
        assert_eq!(get("TANDEM_HOME").as_deref(), Some("/x/Tandem"));
        assert!(child_env(&l, None).iter().all(|(n, _)| *n != "TANDEM_HOME"), "no folder: the child picks its default");
    }

    #[test]
    fn only_the_workspace_window_gets_the_bridge() {
        let info = bridge_info_for(WORKSPACE_LABEL).unwrap();
        assert_eq!(info["token"], json!(launch().token));
        assert_eq!(info["port"], json!(launch().brain_port));
        for other in ["overlay-0", "panel", "onboarding", ""] {
            assert!(bridge_info_for(other).is_err(), "{other} must not get the token");
        }
    }

    #[test]
    fn crashes_wait_one_three_then_ten_seconds_then_stop() {
        let waits: Vec<_> = (1..=4).map(backoff).collect();
        assert_eq!(waits, vec![Some(Duration::from_secs(1)), Some(Duration::from_secs(3)), Some(Duration::from_secs(10)), None]);
        assert_eq!(backoff(0), None);
        let k = Keeper::new();
        assert_eq!(k.crashed(), Some(Duration::from_secs(1)), "the first crash restarts within 3 s");
    }

    #[test]
    fn a_newer_spawn_takes_over_from_an_older_one() {
        let k = Keeper::new();
        let first = k.next();
        assert!(k.current(first));
        let second = k.next();
        assert!(!k.current(first) && k.current(second));
    }

    // A stand-in sidecar starts a long child (like Claude Code), then is killed outright: the child must not outlive it.
    #[cfg(target_os = "macos")]
    #[test]
    fn a_sidecar_killed_outright_takes_its_children_with_it() {
        let mut cmd = Command::new("sh");
        cmd.args(["-c", "sleep 60 & echo $!; kill -KILL $$"]).stdout(Stdio::piped());
        own_group(&mut cmd);
        let mut child = cmd.spawn().unwrap();
        let mut line = String::new();
        BufReader::new(child.stdout.take().unwrap()).read_line(&mut line).unwrap();
        let orphan: u32 = line.trim().parse().unwrap();
        end_orphans(child.id(), child.wait().ok());
        let alive = || Command::new("/bin/kill").args(["-0", &orphan.to_string()]).stderr(Stdio::null()).status().unwrap().success();
        let end = Instant::now() + Duration::from_secs(3);
        while alive() && Instant::now() < end {
            thread::sleep(Duration::from_millis(50));
        }
        assert!(!alive(), "the sidecar's child was left running");
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn a_normal_exit_leaves_the_group_alone() {
        let mut cmd = Command::new("sh");
        cmd.args(["-c", "sleep 60 & echo $!"]).stdout(Stdio::piped());
        own_group(&mut cmd);
        let mut child = cmd.spawn().unwrap();
        let mut line = String::new();
        BufReader::new(child.stdout.take().unwrap()).read_line(&mut line).unwrap();
        let kid = line.trim().to_string();
        end_orphans(child.id(), child.wait().ok());
        let alive = Command::new("/bin/kill").args(["-0", &kid]).status().unwrap().success();
        let _ = Command::new("/bin/kill").args(["-KILL", &kid]).status();
        assert!(alive, "only a sidecar killed by a signal has its group ended");
    }

    // Quitting: the brain's whole group goes, uv and the Python it started.
    #[cfg(unix)]
    #[test]
    fn ending_the_brain_group_ends_its_child_too() {
        let mut cmd = Command::new("sh");
        cmd.args(["-c", "sleep 60 & echo $!; wait"]).stdout(Stdio::piped());
        own_group(&mut cmd);
        let mut child = cmd.spawn().unwrap();
        let mut line = String::new();
        BufReader::new(child.stdout.take().unwrap()).read_line(&mut line).unwrap();
        let kid = line.trim().to_string();
        kill_group(child.id());
        let _ = child.wait();
        let alive = || Command::new("/bin/kill").args(["-0", &kid]).stderr(Stdio::null()).status().unwrap().success();
        let end = Instant::now() + Duration::from_secs(3);
        while alive() && Instant::now() < end {
            thread::sleep(Duration::from_millis(50));
        }
        assert!(!alive(), "the brain's child was left running");
    }
}
