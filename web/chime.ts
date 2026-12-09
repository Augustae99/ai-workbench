/**
 * 小音效：用 Web Audio 现场合成几个音，不用任何音频文件。
 * gift：开礼盒的「叮」；clear：过关的两声上扬；levelup：升级的三连音。
 */
const NOTES: Record<"gift" | "gold" | "rainbow" | "clear" | "levelup" | "badge" | "blindbox", ReadonlyArray<readonly [number, number]>> = {
  gift: [[1318.5, 0], [1760, 0.07]],
  gold: [[1046.5, 0], [1318.5, 0.07], [1568, 0.14], [2093, 0.22]],
  rainbow: [[784, 0], [987.8, 0.06], [1174.7, 0.12], [1568, 0.18], [1975.5, 0.26], [2349.3, 0.36]],
  badge: [[1568, 0], [2093, 0.1]],
  blindbox: [[659.25, 0], [880, 0.08], [1174.7, 0.16], [1760, 0.26], [2349.3, 0.4]],
  clear: [[784, 0], [1046.5, 0.09], [1318.5, 0.18]],
  levelup: [[523.25, 0], [659.25, 0.1], [784, 0.2], [1046.5, 0.32]],
};

let ctx: AudioContext | null = null;
/** 穿着的装扮换音色：音高倍数和波形。 */
let voice: { pitch: number; wave: OscillatorType } = { pitch: 1, wave: "triangle" };

export function setChimeVoice(pitch = 1, wave: OscillatorType = "triangle") {
  voice = { pitch, wave };
}

export function playChime(kind: keyof typeof NOTES, volume = 0.08) {
  try {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    ctx ??= new AC();
    const start = ctx.currentTime + 0.01;
    for (const [freq, at] of NOTES[kind]) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = voice.wave;
      osc.frequency.value = freq * voice.pitch;
      gain.gain.setValueAtTime(0, start + at);
      // 方波听着比别的响，压低一点。
      gain.gain.linearRampToValueAtTime(voice.wave === "square" ? volume * 0.45 : volume, start + at + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + at + 0.38);
      osc.connect(gain).connect(ctx.destination);
      osc.start(start + at);
      osc.stop(start + at + 0.4);
    }
  } catch {
    // 没声音也不影响用。
  }
}

/** 收下成功后发一声：让「过关」横幅出来。 */
export function announceCleared(sessionId: string) {
  window.dispatchEvent(new CustomEvent("wb:cleared", { detail: sessionId }));
}
