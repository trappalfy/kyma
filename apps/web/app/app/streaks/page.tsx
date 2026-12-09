import type { Metadata } from "next";
import { MyStreaks } from "@/components/app/streaks/MyStreaks";

export const metadata: Metadata = { title: "My streaks" };

export default function StreaksPage() {
  return <MyStreaks />;
}
