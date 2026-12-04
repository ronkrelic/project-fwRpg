/** Synthesized only; no samples, fetches or audio before a gesture. */
export function createAudio() {
  let context, gain, enabled = true;
  async function interact() {
    if (!enabled) return false;
    const Audio = globalThis.AudioContext || globalThis.webkitAudioContext;
    if (!Audio) return false;
    try {
      if (!context) {
        context = new Audio();
        gain = context.createGain(); gain.gain.value = 0;
        const filter = context.createBiquadFilter();
        filter.type = 'lowpass'; filter.frequency.value = 480;
        gain.connect(filter); filter.connect(context.destination);
        for (const frequency of [110, 164.81, 220]) {
          const oscillator = context.createOscillator();
          oscillator.type = 'sine'; oscillator.frequency.value = frequency;
          oscillator.connect(gain); oscillator.start();
        }
      }
      await context.resume();
      gain.gain.setTargetAtTime(0.018, context.currentTime, 1.5);
      return context.state === 'running';
    } catch { return false; }
  }
  return { interact, get enabled() { return enabled; },
    async toggle() {
      enabled = !enabled;
      if (!enabled && context) { gain.gain.cancelScheduledValues(context.currentTime); gain.gain.value = 0; await context.suspend(); }
      if (enabled) await interact();
      return enabled;
    },
    async pause() { if (context) await context.suspend(); },
    async dispose() { if (context) await context.close(); }
  };
}
