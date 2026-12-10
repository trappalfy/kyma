import type { ReactNode } from "react";
import { SiteHeader } from "@/components/site/SiteHeader";
import { Footer } from "@/components/site/Footer";

/** Shell for /terms and /privacy: the site header, a big title, the last-updated date, then the MDX text. */
export function LegalPage({ title, updated, children }: { title: string; updated: string; children: ReactNode }) {
  return (
    <>
      <SiteHeader heroGrid={false} />
      <main id="main" data-theme="foam" className="min-h-[70vh] bg-foam px-5 pb-24 pt-[120px] text-ink sm:px-8">
        <h1 className="display text-[clamp(64px,10vw,140px)]">{title}</h1>
        <p className="mt-4 text-[15px] text-ink/70">Last updated {updated}</p>
        <article className="mt-8">{children}</article>
      </main>
      <Footer />
    </>
  );
}
