import type { Metadata } from "next";
import { SiteHeader } from "@/components/site/SiteHeader";
import { Footer } from "@/components/site/Footer";
import { Learn } from "@/components/learn/Learn";

export const metadata: Metadata = {
  title: "Start here",
  description: "Kyma in nine short lessons for people who have never traded: daily markets, prices, streaks, Bank, costs and risks.",
};

export default function LearnPage() {
  return (
    <>
      <SiteHeader heroGrid={false} />
      <main id="main">
        <Learn />
      </main>
      <Footer />
    </>
  );
}
