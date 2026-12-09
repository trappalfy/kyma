"use client";

import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";

/** On-this-page TOC (h2/h3) and a find-on-page search that highlights matches in the article. */
export function DocsTools() {
  const path = usePathname();
  const [toc, setToc] = useState<{ id: string; text: string; level: number }[]>([]);
  const [q, setQ] = useState("");
  const [count, setCount] = useState<number | null>(null);

  useEffect(() => {
    const art = document.getElementById("doc-article");
    if (!art) return;
    setToc(
      Array.from(art.querySelectorAll<HTMLElement>("h2[id], h3[id]")).map((h) => ({
        id: h.id,
        text: h.textContent ?? "",
        level: h.tagName === "H2" ? 2 : 3,
      })),
    );
    setQ("");
    setCount(null);
  }, [path]);

  useEffect(() => {
    const art = document.getElementById("doc-article");
    const CSSH = (globalThis as unknown as { CSS?: { highlights?: Map<string, unknown> } }).CSS;
    const HighlightCtor = (globalThis as unknown as { Highlight?: new (...r: Range[]) => unknown }).Highlight;
    if (!art) return;
    CSSH?.highlights?.delete("doc-search");
    const term = q.trim().toLowerCase();
    if (term.length < 2) {
      setCount(null);
      return;
    }
    const ranges: Range[] = [];
    const walker = document.createTreeWalker(art, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const text = n.textContent?.toLowerCase() ?? "";
      let i = text.indexOf(term);
      while (i >= 0) {
        const r = document.createRange();
        r.setStart(n, i);
        r.setEnd(n, i + term.length);
        ranges.push(r);
        i = text.indexOf(term, i + term.length);
      }
    }
    setCount(ranges.length);
    if (CSSH?.highlights && HighlightCtor) CSSH.highlights.set("doc-search", new HighlightCtor(...ranges));
    ranges[0]?.startContainer.parentElement?.scrollIntoView({ block: "center", behavior: "smooth" });
  }, [q]);

  return (
    <aside className="hidden border-l border-[var(--line-soft)] lg:block">
      <div className="sticky top-[72px] grid gap-8 px-5 py-8">
        <label className="grid gap-2">
          <span className="caption">Find on this page</span>
          <input type="search" value={q} onChange={(e) => setQ(e.target.value)} className="field h-10 text-[15px]" placeholder="Search" />
          {count !== null && <span className="caption text-ink/60">{count} {count === 1 ? "match" : "matches"}</span>}
        </label>
        {toc.length > 0 && (
          <nav aria-label="On this page">
            <p className="caption mb-3">On this page</p>
            <ul className="grid gap-1.5 text-[14px]">
              {toc.map((t) => (
                <li key={t.id} className={t.level === 3 ? "pl-3 text-ink/70" : ""}>
                  <a href={`#${t.id}`} className="hover:underline">
                    {t.text}
                  </a>
                </li>
              ))}
            </ul>
          </nav>
        )}
      </div>
      <style>{`::highlight(doc-search){background:#06EEF0;color:#0A0A0B}`}</style>
    </aside>
  );
}
