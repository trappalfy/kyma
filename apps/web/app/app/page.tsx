import type { Metadata } from "next";
import { Builder } from "@/components/app/build/Builder";

export const metadata: Metadata = { title: "Build" };

export default function BuildPage() {
  return <Builder />;
}
