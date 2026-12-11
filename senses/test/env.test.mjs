// The app's environment variables: TANDEM_<NAME> first, the pre-rename JARVIS_<NAME> as a fallback.
import assert from 'node:assert/strict';
import { appEnv } from '../env.mjs';

assert.equal(appEnv('DATA_DIR', { TANDEM_DATA_DIR: '/new' }), '/new');
assert.equal(appEnv('DATA_DIR', { JARVIS_DATA_DIR: '/old' }), '/old', 'the old name still works');
assert.equal(appEnv('DATA_DIR', { TANDEM_DATA_DIR: '/new', JARVIS_DATA_DIR: '/old' }), '/new', 'the new name wins');
assert.equal(appEnv('DATA_DIR', {}), undefined);
assert.equal(appEnv('THINKING', { TANDEM_THINKING: '' }), '', 'an empty new value is kept, the caller decides');
console.log('env tests: passed');
