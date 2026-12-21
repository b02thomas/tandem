import { getDefaultAutoSelectFamilyAttemptTimeout, setDefaultAutoSelectFamilyAttemptTimeout } from 'node:net';

// Some Mac networks drop IPv6 and need longer than Node's 250 ms to establish IPv4.
// Keep explicit runtime overrides. This affects connection setup, never replays requests.
if (process.platform === 'darwin' && getDefaultAutoSelectFamilyAttemptTimeout() === 250) {
  setDefaultAutoSelectFamilyAttemptTimeout(5000);
}
