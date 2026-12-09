import { NOHOUSE } from "@/lib/copy";
import { ArrowIcon } from "@kyma/ui";

/** S4 (ink): honest comparison, no competitor names (brief §7.3). The live-streak link appears only after launch. */
export function NoHouse({ liveStreakUrl }: { liveStreakUrl?: string | null }) {
  return (
    <section data-theme="ink" className="on-ink bg-ink text-cy">
      <div className="grid grid-cols-[minmax(0,1fr)] lg:grid-cols-[minmax(0,560px)_minmax(0,1fr)]">
        <div className="border-b hairline-ink px-5 py-16 sm:px-8 lg:border-b-0 lg:border-r lg:py-24">
          <h2 className="display text-[clamp(56px,8vw,112px)]">
            {NOHOUSE.title.map((t) => (
              <span key={t} className="block">
                {t}
              </span>
            ))}
          </h2>
          <div className="mt-10 grid max-w-[30rem] gap-5 text-[18px] leading-snug text-foam">
            <p>{NOHOUSE.p1}</p>
            <p>{NOHOUSE.p2}</p>
          </div>
          {liveStreakUrl && (
            <a href={liveStreakUrl} target="_blank" rel="noreferrer" className="btn btn-secondary mt-10 min-w-56">
              {NOHOUSE.link}
              <ArrowIcon />
            </a>
          )}
        </div>
        <div className="overflow-x-auto px-5 py-16 sm:px-8 lg:px-12 lg:py-24">
          <table className="w-full min-w-[620px] border-collapse text-left">
            <caption className="sr-only">Kyma compared with pot parlays and a bookmaker</caption>
            <thead>
              <tr>
                {NOHOUSE.cols.map((c, i) => (
                  <th key={i} scope="col" className={`caption border-b hairline-ink px-4 pb-4 font-normal ${i === 1 ? "text-cy" : "text-cy/60"}`}>
                    {c}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {NOHOUSE.rows.map((r) => (
                <tr key={r[0]} className="border-b hairline-ink align-top">
                  <th scope="row" className="w-[26%] px-4 py-5 text-[15px] font-normal text-cy/70">
                    {r[0]}
                  </th>
                  <td className="w-[26%] bg-cy px-4 py-5 text-[17px] font-semibold text-ink">{r[1]}</td>
                  <td className="px-4 py-5 text-[16px] text-foam/80">{r[2]}</td>
                  <td className="px-4 py-5 text-[16px] text-foam/80">{r[3]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
