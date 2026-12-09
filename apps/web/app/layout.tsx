import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import localFont from "next/font/local";
import "./globals.css";
import { QueryProvider } from "@/components/providers/QueryProvider";
import { META } from "@/lib/copy";
import { ENV } from "@/lib/env";

export const metadata: Metadata = {
  metadataBase: new URL(ENV.siteUrl),
  title: { default: META.title, template: "%s · Kyma" },
  description: META.description,
  openGraph: { title: META.title, description: META.description, url: ENV.siteUrl, siteName: "Kyma", type: "website" },
  twitter: { card: "summary_large_image", title: META.title, description: META.description },
};

// Self-hosted variable fonts (OFL, from Fontsource), latin subset. next/font preloads them and sizes the fallback
// to the same metrics, so text does not jump when the font arrives.
const display = localFont({
  src: "./fonts/big-shoulders-display-latin-wght-normal.woff2",
  weight: "100 900",
  variable: "--ff-display",
  fallback: ["Arial Narrow", "sans-serif"],
  adjustFontFallback: "Arial",
});
const sans = localFont({
  src: "./fonts/archivo-latin-wght-normal.woff2",
  weight: "100 900",
  variable: "--ff-sans",
  fallback: ["system-ui", "sans-serif"],
  adjustFontFallback: "Arial",
});
const mono = localFont({
  src: "./fonts/azeret-mono-latin-wght-normal.woff2",
  weight: "100 900",
  variable: "--ff-mono",
  fallback: ["ui-monospace", "monospace"],
  adjustFontFallback: false,
});

export const viewport: Viewport = { themeColor: "#06EEF0", width: "device-width", initialScale: 1 };

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={`${display.variable} ${sans.variable} ${mono.variable}`}>
      <body>
        <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[60] focus:bg-ink focus:px-4 focus:py-2 focus:text-cy">
          Skip to content
        </a>
        <QueryProvider>{children}</QueryProvider>
      </body>
    </html>
  );
}
