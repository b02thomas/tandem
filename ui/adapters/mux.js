// Namespace routing (T4.5). With a fake (dev builds), every command in a ported namespace goes to the brain's WebSocket.
// namespace is in `ported`; a missing command in an owned namespace remains an error, never a fake fallback. `ported` is
// the UI's half of the switch: a namespace is added when the pages that use it read the brain's shapes, and then as
// a whole, so a coupled read/write group (keys.list + keys.set) never ends up split across two backends. Without a
// fake (release builds ship none) every command goes to the brain, and one it lacks is an error. Events from both
// reach on().
export function muxAdapter({ ws, fake = null, ported = [], portedStoreEntities = [] }) {
  const moved = new Set(ported);
  const storeEntities = new Set(portedStoreEntities);
  return {
    request(cmd, args = {}) {
      const namespace = cmd.split('.')[0];
      const storeEntityIsPorted = namespace === 'store' && storeEntities.has(args.entity);
      const toBrain = fake ? moved.has(namespace) || storeEntityIsPorted : ws.commands.has(cmd);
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
