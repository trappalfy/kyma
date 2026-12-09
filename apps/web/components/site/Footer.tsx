import Link from "next/link";
import { FOOTER } from "@/lib/copy";
import { ENV } from "@/lib/env";

/** Footer (ink): giant KYMA across the full width in cyan, links, risk line (brief §7.3, §11). */
export function Footer() {
  const links: { label: string; href: string; ext?: boolean }[] = [
    { label: "Docs", href: "/docs" },
    { label: "Start here", href: "/learn" },
    { label: "Status", href: "/status" },
    ...(ENV.xUrl ? [{ label: "X", href: ENV.xUrl, ext: true }] : []),
    { label: "Terms", href: "/terms" },
    { label: "Privacy", href: "/privacy" },
  ];
  return (
    <footer data-theme="ink" className="on-ink overflow-hidden bg-ink text-cy">
      <div className="grid grid-cols-[minmax(0,1fr)] gap-10 border-b hairline-ink px-5 py-14 sm:px-8 lg:grid-cols-[minmax(0,560px)_minmax(0,1fr)_minmax(0,1fr)]">
        <div className="grid content-start gap-2 text-[17px] text-foam">
          <p>{FOOTER.wave}</p>
          <p>{FOOTER.built}</p>
          <p className="text-foam/60">{FOOTER.legs}</p>
        </div>
        <nav aria-label="Footer">
          <ul className="grid grid-cols-2 gap-x-6 gap-y-2 text-[17px]">
            {links.map((l) => (
              <li key={l.label}>
                {l.ext ? (
                  <a href={l.href} target="_blank" rel="noreferrer" className="underline-offset-4 hover:underline">
                    {l.label}
                  </a>
                ) : (
                  <Link href={l.href} className="underline-offset-4 hover:underline">
                    {l.label}
                  </Link>
                )}
              </li>
            ))}
          </ul>
        </nav>
        <p className="max-w-[28rem] text-[14px] leading-relaxed text-foam/70">{FOOTER.risk}</p>
      </div>
      <div aria-hidden className="display select-none px-2 pt-6 text-center text-[30.5vw] leading-[0.78] text-cy">
        Kyma
      </div>
    </footer>
  );
}
