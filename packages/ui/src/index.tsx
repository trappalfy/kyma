import type { CSSProperties, SVGProps } from "react";
import { MARK_LEGS, MARK_VIEWBOX } from "./mark-paths";

export { MARK_LEGS, MARK_LEGS_CHAIN, MARK_VIEWBOX, MARK_WIDTH, MARK_HEIGHT } from "./mark-paths";

/** Static Kyma mark (all five shapes). No glow, no shadow, no gradient (brief §9.5). */
export function KymaMark({ title = "Kyma", color = "currentColor", ...rest }: SVGProps<SVGSVGElement> & { title?: string; color?: string }) {
  return (
    <svg viewBox={MARK_VIEWBOX} role="img" aria-label={title} {...rest}>
      <g fill={color}>
        {MARK_LEGS.map((d, i) => (
          <path key={i} d={d} />
        ))}
      </g>
    </svg>
  );
}

/** Arrow icon used inside buttons (text never contains arrows, brief §11). */
export function ArrowIcon({ size = 16, style }: { size?: number; style?: CSSProperties }) {
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" fill="none" aria-hidden="true" style={style}>
      <path d="M2 8h11.5M9 3.5 13.5 8 9 12.5" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

export function MenuIcon({ size = 22 }: { size?: number }) {
  return (
    <svg width={size} height={size * 0.5} viewBox="0 0 22 11" fill="none" aria-hidden="true">
      <path d="M0 2h22M0 9h22" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  );
}

/** Up = filled black chip with a triangle up; Down = black outline chip with a triangle down (brief §9.2). */
export function SideChip({ side, size = "md", label }: { side: "up" | "down"; size?: "sm" | "md"; label?: string }) {
  const h = size === "sm" ? 22 : 28;
  const up = side === "up";
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 6,
        height: h,
        padding: size === "sm" ? "0 6px" : "0 9px",
        border: "1px solid currentColor",
        background: up ? "var(--ink)" : "transparent",
        color: up ? "var(--cy)" : "inherit",
        fontFamily: "var(--font-mono)",
        fontSize: size === "sm" ? 10 : 12,
        letterSpacing: "0.06em",
        textTransform: "uppercase",
        lineHeight: 1,
        whiteSpace: "nowrap",
      }}
    >
      <TriangleIcon dir={side} size={size === "sm" ? 7 : 8} />
      {label ?? (up ? "Up" : "Down")}
    </span>
  );
}

export function TriangleIcon({ dir, size = 8 }: { dir: "up" | "down"; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 8 8" aria-hidden="true">
      <path d={dir === "up" ? "M4 0.5L7.5 7H0.5Z" : "M4 7.5L0.5 1H7.5Z"} fill="currentColor" />
    </svg>
  );
}
