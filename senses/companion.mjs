// Companion voice helpers (M43): short German status announcements and wake-word Bluetooth mic transparency.

/** Speak a short screen-action announcement: in an active Live call via liveCall.news(), else via TTS if reading aloud is on. */
export function announceVoice(rawText, { liveCall, voiceOn, speech } = {}) {
  const text = String(rawText ?? '').replace(/\s+/g, ' ').trim().slice(0, 300);
  if (!text) return { ok: false, via: 'empty' };
  if (liveCall?.open && liveCall.news?.(text)) {
    return { ok: true, via: 'live', text };
  }
  if (voiceOn?.() && speech?.start) {
    const s = speech.start();
    s.say(text);
    s.end();
    return { ok: true, via: 'tts', text };
  }
  return { ok: true, via: 'silent', text };
}

/** Summarise which mic the wake word uses, and whether macOS fell back from Bluetooth to the built-in mic. */
export function wakeMicInfo({ list = [], auto = '', defaultId = '' } = {}, config = {}) {
  const items = Array.isArray(list) ? list : [];
  const nameOf = (id) => items.find((x) => x.id === id)?.name || '';
  const chosenId = String(config?.mic || '');
  const defId = String(defaultId || '');
  const autoId = String(auto || '');
  const bluetoothFallback = !chosenId && !!defId && !!autoId && defId !== autoId;
  return {
    wakeWord: !!config?.wakeWord,
    chosenId,
    chosenName: chosenId ? nameOf(chosenId) : '',
    defaultName: defId ? nameOf(defId) : '',
    autoName: autoId ? nameOf(autoId) : '',
    bluetoothFallback,
  };
}
