import { useAdapter } from '../brain.js';
let adapter;
if (globalThis.__TAURI__) {
  const { wsAdapter } = await import('../adapters/ws.js');
  adapter = wsAdapter();
  await adapter.ready;
} else {
  const { fakeAdapter } = await import('../adapters/fake.js');
  adapter = fakeAdapter();
}

useAdapter(adapter);
export { request, on } from '../brain.js';

export const native = (command, args = {}) => {
  if (!globalThis.__TAURI__) return Promise.resolve(null);
  return globalThis.__TAURI__.core.invoke(command, args);
};
