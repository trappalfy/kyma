import { SiteHeader } from "@/components/site/SiteHeader";
import { Footer } from "@/components/site/Footer";

export const metadata = { title: "Privacy" };

// [OWNER] Legal text is the owner's decision (brief §6). This page is a placeholder until it is provided.
export default function Page() {
  return (
    <>
      <SiteHeader heroGrid={false} />
      <main id="main" data-theme="foam" className="min-h-[70vh] bg-foam px-5 pb-24 pt-[120px] text-ink sm:px-8">
        <h1 className="display text-[clamp(64px,10vw,140px)]">Privacy</h1>
        <p className="mt-6 max-w-[40rem] text-[18px]">This page is being prepared. Until it is published, nothing here creates terms between you and Kyma.</p>
        <p className="mt-4 max-w-[40rem] text-[16px] text-ink/70">Kyma is software. Outcome markets carry risk, including the loss of your whole stake. Not financial advice.</p>
      </main>
      <Footer />
    </>
  );
}
