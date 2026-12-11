// The app's environment variables are TANDEM_<NAME>. The name from before the rename, JARVIS_<NAME>, still works as a
// fallback, so scripts and shells set up for Jarvis keep working. Anything the app sets itself uses TANDEM_<NAME>.
export const appEnv = (name, env = process.env) => env[`TANDEM_${name}`] ?? env[`JARVIS_${name}`];
