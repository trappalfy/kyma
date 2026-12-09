import { SiteHeader } from "@/components/site/SiteHeader";
import { Footer } from "@/components/site/Footer";
import { StatusBoard } from "@/components/status/StatusBoard";

export const metadata = { title: "Status" };

export default function StatusPage() {
  return (
    <>
      <SiteHeader heroGrid={false} />
      <main id="main" data-theme="foam" className="min-h-screen bg-foam px-5 pb-24 pt-[120px] text-ink sm:px-8">
        <h1 className="display text-[clamp(64px,10vw,140px)]">Status</h1>
        <p className="mt-4 max-w-[40rem] text-[18px]">Live checks of the data Kyma runs on. Everything here is read from HyperCore, HyperEVM and Elysium mainnet.</p>
        <StatusBoard />
      </main>
      <Footer />
    </>
  );
}
