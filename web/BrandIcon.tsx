import type { AgentRole } from "../shared/types";
import { providerForRole, PROVIDER_LABEL, type ProviderKey } from "../shared/usage";
import { BRAND_ICONS, type BrandKey } from "./brand-icons";
import { customIconUrl, useIconPrefs } from "./icon-prefs";
import { LogoArt, hasLogoArt } from "./LogoArt";

export type BrandState = "working" | "waiting" | "error" | "idle";

const SIZE = { mini: 20, xs: 28, sm: 40, md: 48 } as const;

export function brandKeyFor(provider: ProviderKey): BrandKey | null {
  return provider in BRAND_ICONS ? (provider as BrandKey) : null;
}

/** 太暗的品牌色（如 Kimi 的纯黑）在深色模式看不见，改用正文色。 */
function isNearBlack(hex: string): boolean {
  const n = Number.parseInt(hex.slice(1), 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b < 48;
}

/**
 * 一家 AI 的小图标：浅色底 + 品牌图形。
 * 正在干活时图形轻轻“呼吸”，告诉你它在动；系统开了“减少动态效果”就保持静止。
 */
export function ProviderIcon(props: {
  readonly provider: ProviderKey;
  readonly size?: keyof typeof SIZE;
  readonly state?: BrandState;
  readonly label?: string;
  /** 不用自己上传的图（设置页预览「默认样子」时用）。 */
  readonly plain?: boolean;
}) {
  const prefs = useIconPrefs();
  const px = SIZE[props.size ?? "xs"];
  const custom = props.plain ? undefined : prefs.customIcons[props.provider];
  const art = !custom && hasLogoArt(props.provider);
  const key = brandKeyFor(props.provider);
  const icon = key ? BRAND_ICONS[key] : null;
  const dark = icon ? isNearBlack(icon.hex) : false;
  const tint = icon && !dark ? icon.hex : "var(--color-ink)";
  return (
    <span
      aria-label={props.label}
      className="wb-brand relative inline-grid shrink-0 place-items-center rounded-full"
      data-state={props.state ?? "idle"}
      role={props.label ? "img" : undefined}
      style={{
        width: px,
        height: px,
        background: `color-mix(in oklab, ${tint} 13%, var(--color-elevated))`,
      }}
      title={props.label}
    >
      {custom ? (
        <img alt="" className="wb-brand-img" draggable={false} src={customIconUrl(props.provider, custom)} />
      ) : art && hasLogoArt(props.provider) ? (
        <LogoArt kind={props.provider} px={px} state={props.state} />
      ) : icon ? (
        <svg
          aria-hidden="true"
          className="wb-brand-glyph"
          fill={dark ? "currentColor" : icon.hex}
          height={Math.round(px * 0.52)}
          style={dark ? { color: "var(--color-ink)" } : undefined}
          viewBox="0 0 24 24"
          width={Math.round(px * 0.52)}
        >
          <path d={icon.path} />
        </svg>
      ) : (
        <span aria-hidden="true" className="wb-brand-glyph text-[0.733rem] font-semibold text-ink">
          {PROVIDER_LABEL[props.provider].slice(0, 1)}
        </span>
      )}
    </span>
  );
}

/** 员工头像：用这位员工所用那家 AI 的二创 logo。 */
export function RoleBadge(props: {
  readonly role: Pick<AgentRole, "runner"> & { readonly model?: string };
  readonly state: BrandState;
  readonly size?: "mini" | "xs" | "sm" | "md";
}) {
  return <ProviderIcon provider={providerForRole(props.role)} size={props.size ?? "xs"} state={props.state} />;
}
