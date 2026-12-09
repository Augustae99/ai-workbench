/**
 * 语音小助手：只做「说话派活 + 念回答」，不接云端、不加遥测。
 * - 说话：用浏览器自带的语音识别（手机 Safari 等支持），只在人点按钮后才打开麦克风；
 *   识别完只把文字填进输入框，不自动派活。识别用不了时，提示「按两下 fn 键用系统听写」。
 * - 念回答：用系统自带的朗读（speechSynthesis），可以停下。
 * 这里只放「能不能用、该显示哪种状态」的纯函数，方便测试；真正的麦克风和朗读都在界面组件里触发。
 */

export type VoiceInputMode = "recognize" | "dictation" | "none";

export interface VoiceEnvironment {
  /** 浏览器语音识别构造器（Safari 叫 SpeechRecognition，Chrome 叫 webkitSpeechRecognition）。 */
  readonly SpeechRecognition?: unknown;
  readonly webkitSpeechRecognition?: unknown;
  /** 系统朗读对象（speechSynthesis）。 */
  readonly speechSynthesis?: unknown;
}

/** 浏览器能不能语音识别（说话派活）。 */
export function supportsRecognition(env: VoiceEnvironment): boolean {
  return Boolean(env.SpeechRecognition || env.webkitSpeechRecognition);
}

/** 系统能不能朗读（念回答）。 */
export function supportsSpeech(env: VoiceEnvironment): boolean {
  return Boolean(env.speechSynthesis);
}

/**
 * 输入框旁该显示哪种状态：
 * - 能识别 → 麦克风按钮；
 * - 不能识别但有系统朗读（桌面浏览器）→ 提示用系统听写；
 * - 都没有 → 不显示。
 */
export function voiceInputMode(env: VoiceEnvironment): VoiceInputMode {
  if (supportsRecognition(env)) return "recognize";
  if (supportsSpeech(env)) return "dictation";
  return "none";
}

/** 识别不了时给人的替代提示（macOS 自带的系统听写）。 */
export const DICTATION_HINT = "按两下 fn 键用系统听写";
