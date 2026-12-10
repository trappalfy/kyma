import type { Metadata } from "next";
import { FiveLegsMark } from "@/components/mark/FiveLegsMark";
import { ENV } from "@/lib/env";

export const metadata: Metadata = {
  title: "In development",
  robots: { index: false, follow: false },
};

/** Shown on every page while the pre-launch gate is on (proxy.ts, lib/access.ts). */
export default function SoonPage() {
  return (
    <main id="main" data-theme="cy" className="flex min-h-svh flex-col bg-cy px-5 text-ink sm:px-8">
      <div className="flex items-center justify-between border-b hairline py-5">
        <span className="display text-[28px]">Kyma</span>
        <span className="caption">kyma.fun</span>
      </div>

      <div className="grid flex-1 grid-cols-1 items-center gap-10 py-14 lg:grid-cols-[minmax(0,1fr)_minmax(0,360px)]">
        <div>
          <h1 className="display text-[clamp(56px,12vw,168px)]">
            <span className="block">Kyma is in</span>
            <span className="block">development</span>
          </h1>
          <p className="mt-8 max-w-[34rem] text-[20px] leading-[1.35] lg:text-[24px]">
            Chain Hyperliquid&apos;s daily outcome markets into one five-leg streak. We are building it now and the app opens soon.
          </p>
          {ENV.xUrl ? (
            <div className="mt-8">
              <a href={ENV.xUrl} className="btn btn-primary min-w-52" rel="noopener noreferrer" target="_blank">
                Follow Kyma on X
              </a>
            </div>
          ) : null}
        </div>
        <FiveLegsMark
          legs={["hit", "hit", "hit", "live", "next"]}
          liveLevel={0.4}
          stepMs={420}
          className="mx-auto h-auto w-40 sm:w-56 lg:w-full"
          title="Kyma mark, three legs filled and the fourth filling"
        />
      </div>

      <div className="border-t hairline py-5">
        <p className="caption">Opening soon</p>
      </div>
    </main>
  );
}
