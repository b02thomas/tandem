// Saved preferences (CONTRACTS settings.*, §11 hotkeys): single source of truth shared by Workspace, Settings, and Onboarding.
export const DEFAULT_HOTKEYS = {
  talk: ['control', 'option'],
  type: ['option', 'shift'],
  area: ['control', 'command'],
  workspace: 'Control+Alt+KeyJ',
};

const MOD_SYM = { control: '⌃', ctrl: '⌃', option: '⌥', alt: '⌥', shift: '⇧', command: '⌘', cmd: '⌘', meta: '⌘' };
const MOD_KEY = { control: 'Control', option: 'Alt', shift: 'Shift', command: 'Meta' };

export function normalizeHotkeys(raw) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const chord = (val, fb) => (Array.isArray(val) && val.length >= 2 ? val.map((x) => String(x).toLowerCase()) : [...fb]);
  return {
    talk: chord(src.talk, DEFAULT_HOTKEYS.talk),
    type: chord(src.type, DEFAULT_HOTKEYS.type),
    area: chord(src.area, DEFAULT_HOTKEYS.area),
    workspace: typeof src.workspace === 'string' && src.workspace.trim() ? src.workspace.trim() : DEFAULT_HOTKEYS.workspace,
  };
}

export function hotkeyCaps(spec, { drag = false } = {}) {
  let caps;
  if (Array.isArray(spec)) {
    caps = spec.map((k) => MOD_SYM[String(k).toLowerCase()] || String(k).toUpperCase());
  } else {
    caps = String(spec || '')
      .split('+')
      .filter(Boolean)
      .map((part) => {
        const low = part.toLowerCase();
        if (MOD_SYM[low]) return MOD_SYM[low];
        return part.replace(/^Key/, '').replace(/^Digit/, '');
      });
  }
  if (drag) caps.push('drag');
  return caps;
}

export function formatHotkey(spec, opts = {}) {
  const caps = hotkeyCaps(spec, opts);
  return opts.drag ? `${caps.slice(0, -1).join('')} + Drag` : caps.join('');
}

export function hotkeyDomKeys(chord) {
  return (Array.isArray(chord) ? chord : DEFAULT_HOTKEYS.talk).map((k) => MOD_KEY[String(k).toLowerCase()] || k);
}

export const DEFAULTS = {
  theme: 'dark', accent: 'blue', chat: 'slack', orbTheme: 'amber', orbStyle: 'mond', orbDensity: 'normal', orbTempo: 'normal', orbGlow: 'normal', orbMotion: 'system', orbFollow: true, orbShow: true, jarvisAv: 'orb', density: 'comfortable', presence: 'active',
  calH0: 7, calH1: 22, workH0: 9, workH1: 18, evLen: 60, sideOff: false, rightOff: false,
  sources: [],
  sleepGoalH: 7.5, bedtime: '23:15', // M21: Health's sleep goal and target bedtime (± 30 min)
  triage: { priority: 70, reply: 40, fyi: 0 },
  notifPrefs: { priority: true, renewal: true, guardrail: true, subagent: true, suggestion: true, quiet: true },
  hotkeys: { ...DEFAULT_HOTKEYS },
};
