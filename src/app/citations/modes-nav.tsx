import Link from "next/link";

const MODES = [
  { key: "text", href: "/citations", label: "متنِ آزاد" },
  { key: "claims", href: "/citations/claims", label: "ارجاعِ ساختاریافته" },
  { key: "answer", href: "/citations/answer", label: "بازرسیِ پاسخِ مدل" },
] as const;

/** حالت‌های میزِ راستی‌آزمایی (لایهٔ ۲، لایهٔ ۱ی citation-verifier و بازرسیِ پاسخِ ارکستراتور)؛ سروری و بی‌حالت. */
export function CitationsModes({ current }: { current: "text" | "claims" | "answer" }) {
  return (
    <nav aria-label="حالتِ میزِ راستی‌آزمایی" className="flex gap-2 text-xs" data-testid="citations-modes">
      {MODES.map((m) => (
        <Link
          key={m.key}
          href={m.href}
          aria-current={m.key === current ? "page" : undefined}
          className={`rounded-lg border px-3 py-1.5 transition ${m.key === current ? "border-ink-900 bg-ink-900 text-white" : "border-ink-200 text-ink-800 hover:bg-ink-50"}`}
        >
          {m.label}
        </Link>
      ))}
    </nav>
  );
}
