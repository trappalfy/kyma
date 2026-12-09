import type { MDXComponents } from "mdx/types";
import Link from "next/link";

/** Typography for Docs MDX. Sharp corners, 1px lines, tabular numbers. */
export function useMDXComponents(components: MDXComponents): MDXComponents {
  return {
    h1: (p) => <h1 className="display mb-8 text-[clamp(48px,6vw,88px)]" {...p} />,
    h2: (p) => <h2 className="mb-4 mt-14 scroll-mt-24 border-t border-ink pt-6 text-[28px] font-semibold tracking-[-0.01em]" {...p} />,
    h3: (p) => <h3 className="mb-3 mt-8 scroll-mt-24 text-[20px] font-semibold" {...p} />,
    p: (p) => <p className="my-4 max-w-[44rem] text-[17px] leading-[1.65]" {...p} />,
    ul: (p) => <ul className="my-4 max-w-[44rem] list-disc space-y-2 pl-6 text-[17px] leading-[1.6] marker:text-ink/50" {...p} />,
    ol: (p) => <ol className="my-4 max-w-[44rem] list-decimal space-y-2 pl-6 text-[17px] leading-[1.6]" {...p} />,
    li: (p) => <li className="pl-1" {...p} />,
    a: ({ href = "", ...p }) =>
      href.startsWith("/") || href.startsWith("#") ? (
        <Link href={href} className="text-sea underline underline-offset-4 hover:text-deep" {...p} />
      ) : (
        <a href={href} target="_blank" rel="noreferrer" className="text-sea underline underline-offset-4 hover:text-deep" {...p} />
      ),
    code: (p) => <code className="bg-foam-2 px-1 py-0.5 font-mono text-[0.88em]" {...p} />,
    pre: (p) => <pre className="my-5 max-w-[48rem] overflow-x-auto border border-ink bg-white p-4 font-mono text-[14px] leading-relaxed [&_code]:bg-transparent [&_code]:p-0" {...p} />,
    table: (p) => (
      <div className="my-6 max-w-[52rem] overflow-x-auto">
        <table className="w-full border-collapse text-left text-[15px] tnum" {...p} />
      </div>
    ),
    th: (p) => <th className="caption border-b border-ink px-3 py-2 font-normal" {...p} />,
    td: (p) => <td className="border-b border-[var(--line-soft)] px-3 py-2 align-top" {...p} />,
    blockquote: (p) => <blockquote className="my-6 max-w-[44rem] border-l-2 border-ink bg-white px-5 py-3 [&>p]:my-1" {...p} />,
    hr: () => <hr className="my-10 border-[var(--line-soft)]" />,
    strong: (p) => <strong className="font-semibold" {...p} />,
    ...components,
  };
}
