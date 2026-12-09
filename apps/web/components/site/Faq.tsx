import { FAQ } from "@/lib/copy";

/** FAQ (foam): accordion in frames, native <details> so it works without JS. */
export function Faq() {
  return (
    <section id="faq" data-theme="foam" className="scroll-mt-[72px] border-t hairline-soft bg-foam text-ink">
      <div className="grid grid-cols-[minmax(0,1fr)] lg:grid-cols-[minmax(0,560px)_minmax(0,1fr)]">
        <div className="px-5 pb-6 pt-16 sm:px-8 lg:border-r lg:hairline-soft lg:py-24">
          <h2 className="display text-[clamp(56px,8vw,112px)]">FAQ</h2>
        </div>
        <div className="px-5 pb-16 sm:px-8 lg:px-12 lg:py-24">
          <div className="grid gap-[-1px]">
            {FAQ.map(([q, a]) => (
              <details key={q} className="group -mt-px border border-ink bg-white open:bg-foam-2">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-6 px-5 py-4 text-[18px] font-medium [&::-webkit-details-marker]:hidden">
                  {q}
                  <svg width="14" height="14" viewBox="0 0 14 14" aria-hidden className="shrink-0 transition-transform group-open:rotate-45">
                    <path d="M7 0v14M0 7h14" stroke="currentColor" strokeWidth="1.5" />
                  </svg>
                </summary>
                <p className="max-w-[44rem] px-5 pb-5 text-[16px] leading-relaxed text-ink/80">{a}</p>
              </details>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
