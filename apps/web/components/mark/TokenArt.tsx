import { MARK_LEGS_CHAIN } from "@kyma/ui";

/**
 * Client copy of the on-chain KymaArt rules (brief §4.2), used where the token image is shown before
 * tokenURI is available: hit = filled ink, current = water level, future = outline, unused = 15% opacity,
 * busted = outline --miss. Cyan background, mono line at the bottom.
 */
export type TokenLeg = "hit" | "miss" | "live" | "next" | "unused";

export function TokenArt({
  legs,
  liveLevel = 0.5,
  label,
  className,
}: {
  legs: TokenLeg[];
  liveLevel?: number;
  label: string;
  className?: string;
}) {
  const W = 1000;
  const H = 1000;
  const scale = 0.62;
  const ox = (W - 1000 * scale) / 2;
  const oy = 70;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className={className} role="img" aria-label={label}>
      <rect width={W} height={H} fill="#06EEF0" />
      <defs>
        {MARK_LEGS_CHAIN.map((d, i) => (
          <clipPath key={i} id={`ta-${i}-${label.length}`}>
            <path d={d} />
          </clipPath>
        ))}
      </defs>
      <g transform={`translate(${ox} ${oy}) scale(${scale})`}>
        {MARK_LEGS_CHAIN.map((d, i) => {
          const s = legs[i] ?? "unused";
          const nums = d.match(/-?\d+(\.\d+)?/g)!.map(Number);
          const ys = nums.filter((_, k) => k % 2 === 1);
          const minY = Math.min(...ys);
          const maxY = Math.max(...ys);
          const level = maxY - (maxY - minY) * Math.min(Math.max(liveLevel, 0.05), 0.95);
          return (
            <g key={i} opacity={s === "unused" ? 0.15 : 1}>
              {s === "hit" && <path d={d} fill="#0A0A0B" />}
              {s === "live" && (
                <g clipPath={`url(#ta-${i}-${label.length})`}>
                  <rect x={0} y={level} width={1000} height={maxY - level + 2} fill="#0A0A0B" />
                </g>
              )}
              {s !== "hit" && (
                <path d={d} fill="none" stroke={s === "miss" ? "#FF4D2E" : "#0A0A0B"} strokeWidth={s === "miss" ? 7 : 5} />
              )}
            </g>
          );
        })}
      </g>
      <line x1="60" x2="940" y1="880" y2="880" stroke="rgba(10,10,11,.42)" strokeWidth="2" />
      <text x="60" y="935" fontFamily="Azeret Mono Variable, Azeret Mono, monospace" fontSize="34" letterSpacing="2" fill="#0A0A0B">
        {label}
      </text>
    </svg>
  );
}
