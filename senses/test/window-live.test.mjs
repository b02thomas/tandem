import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { windowLive } from '../window-live.mjs';

const sent = [];
const call = {session: 1, pushImage: (data, mime) => sent.push([String(data), mime])};
const hands = async (command, file, target, size, hash, pid) => {
  if (command === 'windows') return { windows: [{app:'Calendar', title:'Week', id:41, pid:2}] };
  assert.equal(command, 'freefall-frame');
  assert.equal(target, 'window:41');
  assert.equal(pid, '2');
  await writeFile(file, 'sample');
  return { changed: true, hash: 'new' };
};
const cancelled = windowLive(call, async () => null, () => {}, hands);
await cancelled.toggle();
assert.equal(sent.length, 0);
const accepted = windowLive(call, async () => 'yes', () => {}, hands);
await accepted.toggle();
assert.equal(accepted.app, 'Calendar');
assert.deepEqual(sent, [['sample','image/jpeg']]);
accepted.stop();
assert.equal(accepted.app, undefined);
const replaced = windowLive(call, async () => 'yes', () => {}, async (...args) => {
  const result = await hands(...args);
  if (args[0] === 'freefall-frame') call.session++;
  return result;
});
await replaced.toggle();
replaced.stop();
assert.equal(sent.length, 1);
console.log('PASS window sharing · denied, allowed, stopped, changed session');
