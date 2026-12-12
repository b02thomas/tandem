// Per-command routing (T4.5). With a fake (dev builds), a command goes to the brain's WebSocket only when its
// namespace is in `ported` AND the brain lists it in hello.commands; everything else goes to the fake. `ported` is
// the UI's half of the switch: a namespace is added when the pages that use it read the brain's shapes, and then as
// a whole, so a coupled read/write group (keys.list + keys.set) never ends up split across two backends. Without a
// fake (release builds ship none) every command goes to the brain, and one it lacks is an error. Events from both
// reach on().
export function muxAdapter({ ws, fake = null, ported = [] }) {
  const moved = new Set(ported);
  return {
    request(cmd, args = {}) {
      const toBrain = fake ? moved.has(cmd.split('.')[0]) && ws.commands.has(cmd) : ws.commands.has(cmd);
      if (toBrain) return ws.request(cmd, args);
      if (fake) return fake.request(cmd, args);
      return Promise.reject({ code: 'unknown_command', message: `The brain has no command ${cmd}` });
    },
    on(event, fn) {
      const offs = [ws.on(event, fn), fake?.on(event, fn)];
      return () => offs.forEach((off) => off?.());
    },
  };
}
