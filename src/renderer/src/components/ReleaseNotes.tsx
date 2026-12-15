/**
 * A release body is GitHub markdown; the app shows it as text - headings, bullets and paragraphs -
 * with the link and emphasis syntax taken out rather than shown raw.
 */
export function ReleaseNotes({ text, fallback }: { text: string; fallback: string }) {
  const lines = text
    .replace(/\r\n/g, "\n")
    .split("\n")
    .map((line) => line.replace(/!\[[^\]]*]\([^)]*\)/g, "").replace(/\[([^\]]+)]\([^)]*\)/g, "$1").replace(/(\*\*|__|`)/g, "").trimEnd())
    .filter((line, index, all) => line.trim() !== "" || (index > 0 && all[index - 1].trim() !== ""));

  if (lines.every((line) => line.trim() === "")) return <p className="mt-2 text-[14px] leading-relaxed text-muted">{fallback}</p>;

  return (
    <div className="mt-2 select-text space-y-1.5 text-[14px] leading-relaxed text-text/85">
      {lines.map((line, index) => {
        const heading = /^#{1,6}\s+(.*)$/.exec(line);
        if (heading) return <p key={index} className="pt-1.5 text-[14px] font-bold text-text">{heading[1]}</p>;
        const bullet = /^\s*[-*+]\s+(.*)$/.exec(line);
        if (bullet) {
          return (
            <p key={index} className="flex gap-2.5">
              <span className="mt-[0.6em] h-1 w-1 shrink-0 rounded-full bg-text/50" />
              <span className="min-w-0">{bullet[1]}</span>
            </p>
          );
        }
        if (line.trim() === "") return <div key={index} className="h-1" />;
        return <p key={index}>{line}</p>;
      })}
    </div>
  );
}
