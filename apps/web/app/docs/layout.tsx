import type { ReactNode } from "react";
import { SiteHeader } from "@/components/site/SiteHeader";
import { Footer } from "@/components/site/Footer";
import { DocsSidebar } from "@/components/docs/DocsSidebar";
import { DocsTools } from "@/components/docs/DocsTools";

export const metadata = { title: "Docs" };

export default function DocsLayout({ children }: { children: ReactNode }) {
  return (
    <>
      <SiteHeader heroGrid={false} />
      <div data-theme="foam" className="min-h-screen bg-foam pt-[72px] text-ink">
        <div className="grid grid-cols-[minmax(0,1fr)] lg:grid-cols-[260px_minmax(0,1fr)_240px]">
          <DocsSidebar />
          <main id="main" className="min-w-0 px-5 py-12 sm:px-10 lg:px-14">
            <article id="doc-article">{children}</article>
          </main>
          <DocsTools />
        </div>
      </div>
      <Footer />
    </>
  );
}
