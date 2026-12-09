import { describe, expect, it } from "vitest";

import {
  DICTATION_HINT,
  supportsRecognition,
  supportsSpeech,
  voiceInputMode,
  type VoiceEnvironment,
} from "./voice";

describe("语音小助手：能不能用、该显示哪种状态", () => {
  it("支持识别 → 显示麦克风按钮（手机 Safari / 桌面 Chrome）", () => {
    const safari: VoiceEnvironment = { SpeechRecognition: class {}, speechSynthesis: {} };
    const chrome: VoiceEnvironment = { webkitSpeechRecognition: class {}, speechSynthesis: {} };
    expect(supportsRecognition(safari)).toBe(true);
    expect(supportsRecognition(chrome)).toBe(true);
    expect(voiceInputMode(safari)).toBe("recognize");
    expect(voiceInputMode(chrome)).toBe("recognize");
  });

  it("不支持识别 → 显示「按两下 fn 键用系统听写」提示", () => {
    const desktop: VoiceEnvironment = { speechSynthesis: {} };
    expect(supportsRecognition(desktop)).toBe(false);
    expect(voiceInputMode(desktop)).toBe("dictation");
    expect(DICTATION_HINT).toBe("按两下 fn 键用系统听写");
  });

  it("支持朗读 → 「念给我听」可用；既不识别也不能朗读 → 不显示", () => {
    const desktop: VoiceEnvironment = { speechSynthesis: {} };
    expect(supportsSpeech(desktop)).toBe(true);

    const bare: VoiceEnvironment = {};
    expect(supportsSpeech(bare)).toBe(false);
    expect(supportsRecognition(bare)).toBe(false);
    expect(voiceInputMode(bare)).toBe("none");
  });

  it("识别优先于朗读提示：两边都有时用麦克风", () => {
    const env: VoiceEnvironment = { SpeechRecognition: class {}, speechSynthesis: {} };
    expect(voiceInputMode(env)).toBe("recognize");
  });
});
