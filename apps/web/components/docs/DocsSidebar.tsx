"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState } from "react";
import { DOCS_NAV } from "@/lib/docs-nav";

export function DocsSidebar() {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const current = DOCS_NAV.find((d) => `/docs${d.slug ? `/${d.slug}` : ""}` === path);
  return (
    <nav aria-label="Docs" className="border-b border-[var(--line-soft)] lg:sticky lg:top-[72px] lg:h-[calc(100vh-72px)] lg:overflow-y-auto lg:border-b-0 lg:border-r">
      <button type="button" className="flex w-full items-center justify-between px-5 py-4 text-left lg:hidden" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <span className="caption">Docs · {current?.title ?? "Pages"}</span>
        <span aria-hidden>{open ? "Close" : "Pages"}</span>
      </button>
      <ol className={`${open ? "block" : "hidden"} px-3 pb-4 lg:block lg:py-8`}>
        {DOCS_NAV.map((d, i) => {
          const href = `/docs${d.slug ? `/${d.slug}` : ""}`;
          const active = href === path;
          return (
            <li key={d.slug}>
              <Link
                href={href}
                onClick={() => setOpen(false)}
                aria-current={active ? "page" : undefined}
                className={`grid grid-cols-[32px_1fr] px-2 py-2 text-[15px] ${active ? "bg-ink text-cy" : "hover:bg-foam-2"}`}
              >
                <span className="caption pt-0.5 opacity-60">{String(i + 1).padStart(2, "0")}</span>
                <span>{d.title}</span>
              </Link>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
