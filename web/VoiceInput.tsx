import { MicIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { DICTATION_HINT, voiceInputMode, type VoiceEnvironment } from "../shared/voice";

/** 浏览器语音识别的最小类型（标准库里没有 SpeechRecognition 的类型）。 */
interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onend: (() => void) | null;
  onerror: (() => void) | null;
}

interface SpeechRecognitionEventLike {
  readonly results: ReadonlyArray<ReadonlyArray<{ readonly transcript: string }>>;
}

function recognitionCtor(): (new () => SpeechRecognitionLike) | null {
  const w = window as unknown as {
    SpeechRecognition?: new () => SpeechRecognitionLike;
    webkitSpeechRecognition?: new () => SpeechRecognitionLike;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

function currentEnvironment(): VoiceEnvironment {
  const w = window as unknown as {
    SpeechRecognition?: unknown;
    webkitSpeechRecognition?: unknown;
    speechSynthesis?: unknown;
  };
  return {
    SpeechRecognition: w.SpeechRecognition,
    webkitSpeechRecognition: w.webkitSpeechRecognition,
    speechSynthesis: w.speechSynthesis,
  };
}

/**
 * 首页输入框旁的麦克风：只在人点按钮后才打开麦克风；识别完只把文字填进输入框，不自动派活。
 * 识别用不了（桌面窗口）时，改成一行小字「按两下 fn 键用系统听写」；都不能用时什么都不显示。
 */
export function VoiceInput(props: {
  readonly value: string;
  readonly onResult: (text: string) => void;
}) {
  const mode = voiceInputMode(currentEnvironment());
  const [listening, setListening] = useState(false);
  const recRef = useRef<SpeechRecognitionLike | null>(null);

  // 切走或派活时把麦克风关掉，不挂着一直听。
  useEffect(() => {
    return () => {
      recRef.current?.abort();
      recRef.current = null;
    };
  }, []);

  if (mode === "none") return null;
  if (mode === "dictation") {
    return <span className="t-footnote text-muted">{DICTATION_HINT}</span>;
  }

  const stop = () => {
    recRef.current?.stop();
    recRef.current = null;
    setListening(false);
  };

  const toggle = () => {
    if (listening) {
      stop();
      return;
    }
    const Ctor = recognitionCtor();
    if (!Ctor) return;
    const rec = new Ctor();
    rec.lang = "zh-CN";
    rec.continuous = false;
    rec.interimResults = false;
    rec.onresult = (event) => {
      const spoken = event.results?.[0]?.[0]?.transcript ?? "";
      const text = spoken.trim();
      if (!text) return;
      // 只把听到的话填进输入框，由人自己点「开始做」派活。
      props.onResult(props.value.trim() ? `${props.value.trim()} ${text}` : text);
    };
    rec.onend = () => {
      recRef.current = null;
      setListening(false);
    };
    rec.onerror = () => {
      recRef.current = null;
      setListening(false);
    };
    recRef.current = rec;
    setListening(true);
    try {
      rec.start();
    } catch {
      recRef.current = null;
      setListening(false);
    }
  };

  return (
    <button
      aria-label={listening ? "正在听，再点一下停下" : "点一下开始说话，再点一下停下"}
      aria-pressed={listening}
      className={`press grid size-9 shrink-0 place-items-center rounded-full transition-colors ${
        listening ? "bg-danger text-canvas" : "bg-fill text-muted hover:text-ink"
      }`}
      onClick={toggle}
      title={listening ? "正在听，再点一下停下" : "说话派活：点一下开始，再点一下停下"}
      type="button"
    >
      <MicIcon className="size-4" strokeWidth={2} />
    </button>
  );
}
