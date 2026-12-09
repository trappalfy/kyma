"use client";

/**
 * The Kyma mark as five legs (brief §7.2). Legs fill with black from the bottom up like rising water
 * (wavy edge, ~550 ms per leg, ease-out). A missed leg gets a thin --miss outline; later legs stay outlined.
 * SVG + WAAPI only. Respects prefers-reduced-motion (jumps to the end state) and pauses off screen.
 */
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { MARK_LEGS, MARK_VIEWBOX } from "@kyma/ui";

export type LegVisual = "hit" | "miss" | "live" | "next" | "void";

export interface FiveLegsMarkProps {
  legs: LegVisual[]; // length 5, top to bottom
  /** 0..1 water level for a "live" leg */
  liveLevel?: number;
  /** change to replay the fill sequence */
  playKey?: string | number;
  /** delay between legs, ms */
  stepMs?: number;
  /** called when leg i starts filling (to sync the strip) */
  onStep?: (i: number) => void;
  onDone?: () => void;
  /** skeleton: all outlines, nothing animates */
  skeleton?: boolean;
  wobbleOnHover?: boolean;
  className?: string;
  title?: string;
  /** stroke color for outlines */
  ink?: string;
  fill?: string;
  /** dim legs that are not part of the streak */
  dimVoid?: boolean;
}

const WAVE_LEN = 200;
const WAVE_AMP = 9;

function bboxOf(d: string) {
  const nums = d.match(/-?\d+(\.\d+)?/g)!.map(Number);
  let minY = Infinity;
  let maxY = -Infinity;
  let minX = Infinity;
  let maxX = -Infinity;
  for (let i = 0; i + 1 < nums.length; i += 2) {
    minX = Math.min(minX, nums[i]!);
    maxX = Math.max(maxX, nums[i]!);
    minY = Math.min(minY, nums[i + 1]!);
    maxY = Math.max(maxY, nums[i + 1]!);
  }
  return { minX, maxX, minY, maxY };
}

const BOXES = MARK_LEGS.map(bboxOf);

/** A long wave whose crest sits at y = 0; everything below is water. */
function wavePath(): string {
  let d = `M-400 0`;
  for (let x = -400; x < 1600; x += WAVE_LEN) {
    d += ` Q${x + WAVE_LEN / 4} ${-WAVE_AMP} ${x + WAVE_LEN / 2} 0 T${x + WAVE_LEN} 0`;
  }
  return d + " V1400 H-400 Z";
}
const WAVE = wavePath();

function usePrefersReducedMotion() {
  const [r, setR] = useState(false);
  useEffect(() => {
    const m = window.matchMedia("(prefers-reduced-motion: reduce)");
    setR(m.matches);
    const f = () => setR(m.matches);
    m.addEventListener("change", f);
    return () => m.removeEventListener("change", f);
  }, []);
  return r;
}

export function FiveLegsMark({
  legs,
  liveLevel = 0.5,
  playKey,
  stepMs = 560,
  onStep,
  onDone,
  skeleton,
  wobbleOnHover = true,
  className,
  title = "Kyma mark: five legs of a streak",
  ink = "var(--ink)",
  fill = "var(--ink)",
  dimVoid = false,
}: FiveLegsMarkProps) {
  const uid = useId().replace(/:/g, "");
  const svgRef = useRef<SVGSVGElement>(null);
  const waterRefs = useRef<(SVGGElement | null)[]>([]);
  const outlineRefs = useRef<(SVGPathElement | null)[]>([]);
  const reduced = usePrefersReducedMotion();
  const [visible, setVisible] = useState(false);
  const [hover, setHover] = useState(false);
  const anims = useRef<Animation[]>([]);
  const timers = useRef<number[]>([]);

  // target water level per leg: 1 = full, 0 = empty
  const targets = useMemo(
    () => legs.map((s) => (skeleton ? 0 : s === "hit" ? 1 : s === "live" ? Math.min(Math.max(liveLevel, 0.08), 0.92) : 0)),
    [legs, liveLevel, skeleton],
  );

  useEffect(() => {
    const el = svgRef.current;
    if (!el) return;
    const io = new IntersectionObserver((es) => setVisible(es.some((e) => e.isIntersecting)), { threshold: 0.15 });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  // translateY for a level: level 0 → crest below the shape, level 1 → crest above it
  const yFor = (i: number, level: number) => {
    const b = BOXES[i]!;
    const bottom = b.maxY + WAVE_AMP + 2;
    const top = b.minY - WAVE_AMP - 2;
    return bottom + (top - bottom) * level;
  };

  // Play the sequence when visible or when playKey changes.
  useEffect(() => {
    anims.current.forEach((a) => a.cancel());
    anims.current = [];
    timers.current.forEach((t) => window.clearTimeout(t));
    timers.current = [];
    const groups = waterRefs.current;
    // start state: empty
    groups.forEach((g, i) => g?.setAttribute("transform", `translate(0 ${yFor(i, 0)})`));
    outlineRefs.current.forEach((p, i) => {
      if (!p) return;
      p.style.stroke = ink;
      p.style.opacity = legs[i] === "void" && dimVoid ? "0.15" : "1";
    });
    if (skeleton) return;

    const finish = () => {
      groups.forEach((g, i) => g?.setAttribute("transform", `translate(0 ${yFor(i, targets[i]!)})`));
      outlineRefs.current.forEach((p, i) => {
        if (p && legs[i] === "miss") p.style.stroke = "var(--miss)";
      });
    };

    if (reduced) {
      finish();
      legs.forEach((_, i) => onStep?.(i));
      onDone?.();
      return;
    }
    if (!visible) return;

    let step = 0;
    legs.forEach((state, i) => {
      if (state === "void" || state === "next") return;
      const at = step * stepMs;
      step++;
      timers.current.push(
        window.setTimeout(() => {
          onStep?.(i);
          const g = groups[i];
          if (state === "miss") {
            const p = outlineRefs.current[i];
            if (p) {
              p.style.transition = "stroke 240ms ease-out";
              p.style.stroke = "var(--miss)";
            }
            return;
          }
          if (!g) return;
          const from = yFor(i, 0);
          const to = yFor(i, targets[i]!);
          const a = g.animate([{ transform: `translate(0px, ${from}px)` }, { transform: `translate(0px, ${to}px)` }], {
            duration: stepMs,
            easing: "cubic-bezier(0.22, 0.61, 0.36, 1)",
            fill: "forwards",
          });
          anims.current.push(a);
          a.onfinish = () => g.setAttribute("transform", `translate(0 ${to})`);
        }, at),
      );
    });
    timers.current.push(window.setTimeout(() => onDone?.(), step * stepMs + 80));
    return () => {
      timers.current.forEach((t) => window.clearTimeout(t));
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playKey, visible, reduced, skeleton, targets.join(","), legs.join(",")]);

  const animateWobble = wobbleOnHover && hover && !reduced;

  return (
    <svg
      ref={svgRef}
      viewBox={MARK_VIEWBOX}
      className={className}
      role="img"
      aria-label={title}
      onPointerEnter={() => setHover(true)}
      onPointerLeave={() => setHover(false)}
      style={{ overflow: "visible" }}
    >
      <defs>
        {MARK_LEGS.map((d, i) => (
          <clipPath id={`${uid}-c${i}`} key={i}>
            <path d={d} />
          </clipPath>
        ))}
        <filter id={`${uid}-wob`} x="-5%" y="-5%" width="110%" height="110%">
          <feTurbulence type="fractalNoise" baseFrequency="0.004 0.009" numOctaves="1" seed="3" result="n">
            {animateWobble && <animate attributeName="baseFrequency" dur="6s" values="0.004 0.009;0.006 0.011;0.004 0.009" repeatCount="indefinite" />}
          </feTurbulence>
          <feDisplacementMap in="SourceGraphic" in2="n" scale={animateWobble ? 6 : 0} xChannelSelector="R" yChannelSelector="G" />
        </filter>
      </defs>
      <g filter={wobbleOnHover ? `url(#${uid}-wob)` : undefined}>
        {MARK_LEGS.map((d, i) => (
          <g key={i} opacity={legs[i] === "void" && dimVoid ? 0.15 : 1}>
            <g clipPath={`url(#${uid}-c${i})`}>
              <g ref={(el) => void (waterRefs.current[i] = el)} transform={`translate(0 ${yFor(i, 0)})`}>
                <path
                  d={WAVE}
                  fill={fill}
                  style={{
                    animation: reduced ? "none" : "wave-drift 4.2s linear infinite",
                    animationPlayState: visible ? "running" : "paused",
                  }}
                />
              </g>
            </g>
            <path
              ref={(el) => void (outlineRefs.current[i] = el)}
              d={d}
              fill="none"
              stroke={ink}
              strokeWidth={1.4}
              vectorEffect="non-scaling-stroke"
              strokeLinejoin="round"
            />
          </g>
        ))}
      </g>
    </svg>
  );
}
