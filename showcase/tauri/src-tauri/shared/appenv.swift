import Foundation

// The app's environment variables are TANDEM_<NAME>. The name from before the rename, JARVIS_<NAME>, still works as a
// fallback, so scripts and shells set up for Jarvis keep working.
func appEnv(_ name: String) -> String? {
    let env = ProcessInfo.processInfo.environment
    return env["TANDEM_\(name)"] ?? env["JARVIS_\(name)"]
}
