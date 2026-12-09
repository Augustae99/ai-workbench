import type { ProviderKey } from "../shared/usage";
import type { BrandState } from "./BrandIcon";

/**
 * 各家 AI 的「官方二改」头像：照着各家标志的造型和颜色重新手绘成小角色，再加上动画。
 * 全部是这里手写的 SVG，不含任何官方图片文件；商标归各公司所有，这里只用来标明「这位员工用的是哪家模型」。
 *
 * - 平时也一直在动（慢、幅度小，不打扰）；干活时动得更快（见 styles.css 的 .wb-logo）。
 * - 系统开了「减少动态效果」就保持静止。
 */
export type LogoKind = Exclude<ProviderKey, "custom" | "demo">;

const KINDS: ReadonlySet<string> = new Set<LogoKind>([
  "claude",
  "deepseek",
  "openai",
  "gemini",
  "grok",
  "kimi",
  "qwen",
  "glm",
  "minimax",
  "hunyuan",
  "muse",
  "openrouter",
]);

export function hasLogoArt(provider: string): provider is LogoKind {
  return KINDS.has(provider);
}

export function LogoArt(props: { readonly kind: LogoKind; readonly px: number; readonly state?: BrandState }) {
  const size = Math.round(props.px * 0.82);
  const Art = ART[props.kind];
  return (
    <svg
      aria-hidden="true"
      className="wb-logo"
      data-kind={props.kind}
      data-state={props.state ?? "idle"}
      height={size}
      viewBox="0 0 32 32"
      width={size}
    >
      <Art />
    </svg>
  );
}

/** 两只小眼睛，会眨。 */
function Eyes(props: { readonly cx: number; readonly cy: number; readonly gap?: number; readonly fill?: string }) {
  const gap = props.gap ?? 2.4;
  return (
    <g className="l-eyes" fill={props.fill ?? "#1F1A17"}>
      <ellipse cx={props.cx - gap} cy={props.cy} rx="0.95" ry="1.2" />
      <ellipse cx={props.cx + gap} cy={props.cy} rx="0.95" ry="1.2" />
    </g>
  );
}

/** Claude：橙色像素风小怪物，蹦跳、张望、挥手；干活时迈腿跑。 */
function Claude() {
  return (
    <g className="l-hop">
      <g fill="#C4633F">
        <rect className="l-leg l-leg-a" height="5" rx="0.6" width="2.6" x="8.2" y="23" />
        <rect className="l-leg l-leg-b" height="5" rx="0.6" width="2.6" x="12.4" y="23" />
        <rect className="l-leg l-leg-a" height="5" rx="0.6" width="2.6" x="17" y="23" />
        <rect className="l-leg l-leg-b" height="5" rx="0.6" width="2.6" x="21.2" y="23" />
      </g>
      <rect className="l-arm" fill="#D97757" height="4.2" rx="0.8" width="4" x="2.6" y="14" />
      <rect className="l-arm l-arm-r" fill="#D97757" height="4.2" rx="0.8" width="4" x="25.4" y="14" />
      <rect fill="#D97757" height="16" rx="2.4" width="21" x="5.5" y="8" />
      <rect fill="#E58B6B" height="2.4" opacity="0.7" rx="1.2" width="15" x="8.5" y="9.4" />
      <g className="l-eyes l-look" fill="#1F1A17">
        <rect height="4" rx="0.6" width="2.6" x="10.4" y="13" />
        <rect height="4" rx="0.6" width="2.6" x="19" y="13" />
      </g>
    </g>
  );
}

/** DeepSeek：蓝色小鲸鱼，一沉一浮、摆尾巴、喷水花。 */
function DeepSeek() {
  return (
    <g className="l-swim">
      <g className="l-spout" fill="#7FA0FF">
        <circle cx="13" cy="6.2" r="1.3" />
        <circle cx="10.6" cy="4.4" r="1" />
        <circle cx="15.4" cy="4.4" r="1" />
      </g>
      <path
        className="l-tail"
        d="M24.2 17.2c1.6-.8 3-2.8 3.4-5.4.2-1 1.4-1.2 1.7-.2.6 2.2-.3 5-2.1 6.8 1.4.6 2.4 1.9 2.6 3.2.1.8-.8 1.3-1.5.8-1.2-.9-2.6-1.4-4-1.3z"
        fill="#3D5AF1"
      />
      <path d="M4 18.2c0-5.2 4.6-9 10.4-9 5.6 0 10.6 3.6 10.6 8.6 0 4.6-4.4 7.4-10.4 7.4C8.4 25.2 4 22.6 4 18.2z" fill="#4D6BFE" />
      <path d="M5.6 20.4c2.2 2.4 5.2 3.4 8.8 3.4 3.4 0 6.6-1 8.6-3.2-1.6 3-5 4.6-8.8 4.6-4 0-7.2-1.6-8.6-4.8z" fill="#DCE4FF" />
      <path className="l-fin" d="M12.4 21.6c1.2.2 2.4 1.4 2.6 3-1.6.2-3-.8-3.4-2.2z" fill="#3D5AF1" />
      <g className="l-eyes" fill="#14183A">
        <ellipse cx="9.6" cy="16.6" rx="1.2" ry="1.4" />
      </g>
      <circle cx="9.2" cy="16.1" fill="#fff" r="0.4" />
      <ellipse cx="7.4" cy="19.4" fill="#FF9DB5" opacity="0.55" rx="1.3" ry="0.7" />
    </g>
  );
}

/** GPT：六片花瓣绕成的「结」，慢慢转；中间一张小脸。 */
function OpenAI() {
  const petals = [0, 60, 120, 180, 240, 300];
  return (
    <g>
      <g className="l-spin" fill="none" stroke="#10A37F" strokeLinecap="round" strokeWidth="2.6">
        {petals.map((deg) => (
          <rect height="7" key={deg} rx="3.5" transform={`rotate(${deg} 16 16)`} width="11" x="13.2" y="6.2" />
        ))}
      </g>
      <circle cx="16" cy="16" fill="#E9F7F2" r="5.2" />
      <g className="l-breathe">
        <Eyes cx={16} cy={15.6} fill="#0B5E49" gap={1.9} />
      </g>
    </g>
  );
}

/** Gemini：四角星，一闪一闪；旁边跟着一颗小星。 */
function Gemini() {
  const star = "M16 3c.9 5.8 4.6 9.6 10.4 10.4C20.6 14.3 16.9 18 16 23.8 15.1 18 11.4 14.3 5.6 13.4 11.4 12.6 15.1 8.8 16 3z";
  return (
    <g>
      <defs>
        <linearGradient id="wb-gem" x1="0" x2="1" y1="0" y2="1">
          <stop offset="0" stopColor="#4F8DF7" />
          <stop offset="0.55" stopColor="#8E75D8" />
          <stop offset="1" stopColor="#D96570" />
        </linearGradient>
      </defs>
      <g className="l-twinkle">
        <path d={star} fill="url(#wb-gem)" transform="translate(-2.6 -0.6) scale(1.16)" />
        <Eyes cx={16} cy={16} fill="#fff" gap={1.6} />
      </g>
      <path className="l-sparkle" d="M26 22.5c.3 1.6 1.2 2.5 2.8 2.8-1.6.3-2.5 1.2-2.8 2.8-.3-1.6-1.2-2.5-2.8-2.8 1.6-.3 2.5-1.2 2.8-2.8z" fill="#8E75D8" />
    </g>
  );
}

/** Grok：黑色小黑洞，一道斜光绕着转。 */
function Grok() {
  return (
    <g>
      <circle cx="16" cy="16" fill="#111" r="11" stroke="#fff" strokeOpacity="0.28" strokeWidth="1" />
      <g className="l-orbit">
        <ellipse cx="16" cy="16" fill="none" rx="13.5" ry="4.2" stroke="#9AA4B2" strokeWidth="1.4" transform="rotate(-35 16 16)" />
        <circle cx="27" cy="9" fill="#fff" r="1.4" />
      </g>
      <path d="M10.5 22.5 21.8 9.2" stroke="#fff" strokeLinecap="round" strokeWidth="2.4" />
      <g className="l-eyes" fill="#fff">
        <circle cx="12.4" cy="13.2" r="1.1" />
        <circle cx="18.2" cy="18.8" r="1.1" />
      </g>
    </g>
  );
}

/** Kimi：黑色圆角块里一个白色 K，右上角的蓝色小月亮一跳一跳。 */
function Kimi() {
  return (
    <g>
      <rect fill="#16181D" height="22" rx="6" stroke="#fff" strokeOpacity="0.28" strokeWidth="1" width="22" x="4" y="6" />
      <path d="M10 11v12M10 18l7-6.5M12.6 16.2 17.6 23" fill="none" stroke="#fff" strokeLinecap="round" strokeWidth="2.6" />
      <circle className="l-moon" cx="25.5" cy="6.5" fill="#1783FF" r="3.2" />
    </g>
  );
}

/** 通义千问：紫色六边形的三道折线，一顿一顿地转。 */
function Qwen() {
  const arm = "M16 4.5 25.6 10v4.2L16 8.7 9.8 12.3 6.2 10.2z";
  return (
    <g>
      <g className="l-step-spin" fill="#6950EF">
        <path d={arm} />
        <path d={arm} opacity="0.85" transform="rotate(120 16 16)" />
        <path d={arm} opacity="0.7" transform="rotate(240 16 16)" />
      </g>
      <circle cx="16" cy="16" fill="#EFEBFF" r="4.4" />
      <Eyes cx={16} cy={16} fill="#3B2A9E" gap={1.5} />
    </g>
  );
}

/** 智谱 GLM：蓝色方块里一道白色 Z，像闪电一样闪。 */
function Glm() {
  return (
    <g>
      <rect className="l-breathe" fill="#3859FF" height="22" rx="6" width="22" x="5" y="5" />
      <path className="l-flash" d="M11 11h10l-10 10h10" fill="none" stroke="#fff" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2.6" />
      <circle cx="23.6" cy="8.4" fill="#9DB1FF" r="1.4" />
    </g>
  );
}

/** MiniMax：一排会跳的声波柱，红到粉的渐变。 */
function MiniMax() {
  const bars = [
    { x: 6, h: 8 },
    { x: 10.5, h: 14 },
    { x: 15, h: 20 },
    { x: 19.5, h: 12 },
    { x: 24, h: 7 },
  ];
  return (
    <g>
      <defs>
        <linearGradient id="wb-mm" x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor="#FF4F6E" />
          <stop offset="1" stopColor="#E2167E" />
        </linearGradient>
      </defs>
      {bars.map((bar, i) => (
        <rect
          className="l-bar"
          fill="url(#wb-mm)"
          height={bar.h}
          key={bar.x}
          rx="1.6"
          style={{ animationDelay: `${-i * 0.18}s` }}
          width="3.2"
          x={bar.x - 1.6}
          y={16 - bar.h / 2}
        />
      ))}
    </g>
  );
}

/** 腾讯混元：蓝色小球，里面一道 S 形的流转慢慢旋转。 */
function Hunyuan() {
  return (
    <g>
      <circle cx="16" cy="16" fill="#1F6BFF" r="11.5" />
      <g className="l-spin-slow">
        <path d="M16 4.5a5.75 5.75 0 0 1 0 11.5 5.75 5.75 0 0 0 0 11.5A11.5 11.5 0 0 1 16 4.5z" fill="#8FC2FF" />
        <circle cx="16" cy="10.2" fill="#1F6BFF" r="1.6" />
        <circle cx="16" cy="21.8" fill="#8FC2FF" r="1.6" />
      </g>
    </g>
  );
}

/** Meta Muse：蓝色无限符号，一个亮点沿着它跑。 */
function Muse() {
  const loop = "M16 16c-2.6-4.2-4.8-6-7.4-6-3.3 0-5.6 2.7-5.6 6s2.3 6 5.6 6c2.6 0 4.8-1.8 7.4-6s4.8-6 7.4-6c3.3 0 5.6 2.7 5.6 6s-2.3 6-5.6 6c-2.6 0-4.8-1.8-7.4-6z";
  return (
    <g fill="none" strokeLinecap="round">
      <path d={loop} stroke="#0866FF" strokeWidth="3.2" />
      <path className="l-trace" d={loop} pathLength={100} stroke="#9CC3FF" strokeDasharray="12 88" strokeWidth="3.2" />
    </g>
  );
}

/** OpenRouter：一条线分成三路，亮点沿着每一路跑出去（一个 Key 接多家）。 */
function OpenRouter() {
  const routes = ["M5 16h6c3 0 4-7 8-7h6", "M5 16h20", "M5 16h6c3 0 4 7 8 7h6"];
  return (
    <g fill="none" strokeLinecap="round" strokeLinejoin="round">
      {routes.map((d) => (
        <path d={d} key={d} stroke="#6467F2" strokeWidth="2.4" />
      ))}
      {routes.map((d, i) => (
        <path
          className="l-trace"
          d={d}
          key={`t${d}`}
          pathLength={100}
          stroke="#C7C8FF"
          strokeDasharray="14 86"
          strokeWidth="2.4"
          style={{ animationDelay: `${-i * 0.5}s` }}
        />
      ))}
      <circle cx="5" cy="16" fill="#6467F2" r="2.6" stroke="none" />
      <g fill="#6467F2" stroke="none">
        <circle cx="26.5" cy="9" r="2" />
        <circle cx="26.5" cy="16" r="2" />
        <circle cx="26.5" cy="23" r="2" />
      </g>
    </g>
  );
}

const ART: Readonly<Record<LogoKind, () => React.ReactElement>> = {
  claude: Claude,
  deepseek: DeepSeek,
  openai: OpenAI,
  gemini: Gemini,
  grok: Grok,
  kimi: Kimi,
  qwen: Qwen,
  glm: Glm,
  minimax: MiniMax,
  hunyuan: Hunyuan,
  muse: Muse,
  openrouter: OpenRouter,
};
