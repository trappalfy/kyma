import { SiteHeader } from "@/components/site/SiteHeader";
import { Hero } from "@/components/site/Hero";
import { HowItWorks } from "@/components/site/HowItWorks";
import { Board } from "@/components/site/Board";
import { NoHouse } from "@/components/site/NoHouse";
import { StreakMath } from "@/components/site/StreakMath";
import { HoldSell } from "@/components/site/HoldSell";
import { Faq } from "@/components/site/Faq";
import { Footer } from "@/components/site/Footer";
import { RevealHeadings } from "@/components/motion/Live";

export default function Home() {
  return (
    <>
      <SiteHeader />
      <main id="main">
        <Hero />
        <HowItWorks />
        <Board />
        <NoHouse />
        <StreakMath />
        <HoldSell />
        <Faq />
      </main>
      <RevealHeadings />
      <Footer />
    </>
  );
}
