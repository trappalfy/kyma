"use client";

import { TriangleIcon } from "@kyma/ui";
import { useBoard } from "@/lib/api";
import { Flash } from "@/components/motion/Live";

/**
 * Today's four markets in one line for the site header: what Up costs now on each.
 * Prices take a quick water flash when they move. Colours follow the header (currentColor), so it works on every theme.
 */
export function LiveStrip() {
  const { data } = useBoard();
  if (!data?.markets.length) return null;
  return (
    <div className="caption flex min-w-0 items-center gap-4 whitespace-nowrap" aria-label="Today's markets, live">
      <span className="flex items-center gap-2">
        <span className="live-dot" aria-hidden />
        Live
      </span>
      {data.markets.map((m) => (
        <span key={m.asset} className="flex items-center gap-1.5">
          <span className="opacity-60">{m.asset}</span>
          <TriangleIcon dir="up" size={7} />
          <Flash value={m.up.ask}>
            <span className="tnum">{m.up.ask ? Number(m.up.ask).toFixed(2) : "n/a"}</span>
          </Flash>
        </span>
      ))}
    </div>
  );
}
