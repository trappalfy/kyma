import Link from "next/link";
import { SiteHeader } from "@/components/site/SiteHeader";
import { Footer } from "@/components/site/Footer";

export const metadata = { title: "Not available in your region", robots: { index: false } };

/** Shown at /app/* (HTTP 451) to visitors from a restricted region; see proxy.ts and lib/geo.ts. */
export default function RestrictedPage() {
  return (
    <>
      <SiteHeader heroGrid={false} />
      <main id="main" data-theme="foam" className="min-h-[70vh] bg-foam px-5 pb-24 pt-[120px] text-ink sm:px-8">
        <h1 className="display max-w-[14ch] text-[clamp(56px,9vw,128px)]">Not available in your region</h1>
        <p className="mt-6 max-w-[40rem] text-[18px] leading-[1.6]">
          The Kyma app is not available where you are. Outcome markets are regulated differently from country to country, and Kyma
          does not offer the app in the regions listed in the Terms.
        </p>
        <p className="mt-4 max-w-[40rem] text-[17px] leading-[1.6] text-ink/75">
          You can still read how Kyma works. Please do not use a VPN or similar tools to get around this check: the Terms do not
          allow it.
        </p>
        <div className="mt-10 flex flex-wrap gap-3">
          <Link href="/terms#who-can-use-kyma" className="btn btn-primary">
            Read the Terms
          </Link>
          <Link href="/docs" className="btn btn-secondary">
            Read the docs
          </Link>
        </div>
      </main>
      <Footer />
    </>
  );
}
