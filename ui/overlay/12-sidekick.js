// The Tandem desktop LED globe: golden-spiral LED sphere (jarvis.js) rendered in the owner's configured orb palette
// (amber, blue, emerald, mono — matching ui/motion/index.js:24 and onboarding.js:20).
(() => {
  const R = window.Jarvis;
  R.ORB_PALETTES = {
    amber: [[18, 11, 4], [150, 90, 20], [245, 165, 36], [255, 200, 90], [255, 236, 190]],
    blue: [[6, 14, 34], [30, 58, 138], [59, 130, 246], [125, 211, 252], [224, 242, 254]],
    emerald: [[4, 22, 16], [6, 95, 70], [16, 185, 129], [110, 231, 183], [209, 250, 229]],
    mono: [[12, 12, 15], [63, 63, 70], [161, 161, 170], [228, 228, 231], [255, 255, 255]],
  };
  R.ORB_ACCENTS = {
    amber: '#F59E0B',
    blue: '#0070F3',
    emerald: '#10B981',
    mono: '#E4E4E7',
  };
  R.orbTheme = 'amber';
  R.setOrbTheme = (theme) => {
    const key = Object.hasOwn(R.ORB_PALETTES, theme) ? theme : 'amber';
    R.orbTheme = key;
    const pal = R.ORB_PALETTES[key];
    const acc = R.ORB_ACCENTS[key];
    for (const t of R.tiles ?? []) {
      if (!t.def || t.def.id === 'sidekick' || t.creature?.agent) t.creature?.setPalette?.(pal);
    }
    R.notch?.setTheme?.(key);
    R.glass?.setAccent?.(acc);
    if (typeof document !== 'undefined') document.documentElement?.style?.setProperty?.('--tandem-orb', acc);
  };
  R.setOrbSize = (size) => {
    const norm = String(size || 'default').trim().toLowerCase();
    const form = norm === 'small' || norm === 'compact' ? 'small' : norm === 'cursor' ? 'cursor' : 'default';
    for (const t of R.tiles ?? []) t.creature?.setForm?.(form);
  };

  R.register(R.ditherKit({
    id: 'sidekick', label: 'Tandem', matrix: true, pixel: 1.3, glow: 0.5, speed: 80,
    pal: R.ORB_PALETTES.amber,
    plugin: (kit) => R.agentPlugin?.(kit) ?? null,
  }));
})();
