import { useEffect, useRef, useState } from "react";
import { cn } from "@/lib/cn";

/** How far the page has to be scrolled one way before the row answers: a resting thumb trembles. */
const TURN_PX = 12;

/**
 * A row near the top of a page that scrolls away with it, and comes back over the content as soon as
 * the page is scrolled up a little - without going all the way to the top for it. Put it directly in
 * the page's root: it can stick only as far down as its parent goes.
 *
 * `rest`: in its place in the page, scrolling with it. `shown` / `hidden`: past its place, stuck to
 * the top or slid out above it. It keeps the same room in the page in all three, so nothing moves.
 */
export function RevealOnScrollUp({ className, barClassName, children }: {
  /** The margins: the row's room in the page. */
  className?: string;
  /** How the bar reaches the page's edges - its negative margins and the paddings that undo them. */
  barClassName?: string;
  children: React.ReactNode;
}) {
  const place = useRef<HTMLDivElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<"rest" | "shown" | "hidden">("rest");

  useEffect(() => {
    const box = place.current?.closest<HTMLElement>("[data-page-scroll]");
    if (!box) return;
    let last = box.scrollTop;
    // Where the page last turned around: the distance is counted from there.
    let turned = last;
    let down = true;
    const onScroll = () => {
      // Behind another tab nothing has a size or a position.
      if (!place.current || !bar.current || box.clientHeight === 0) return;
      const top = box.scrollTop;
      if (top === last) return;
      if (top > last !== down) {
        down = top > last;
        turned = last;
      }
      last = top;
      const start = place.current.offsetTop;
      if (top <= start) setState("rest");
      else if (Math.abs(top - turned) >= TURN_PX) {
        // Out of its place it goes by itself, with the page; only then is it ready to be called back.
        if (!down) setState("shown");
        // A menu open in the row hangs from it: the row stays while it does.
        else if (bar.current.querySelector('[aria-expanded="true"]')) return;
        else setState((now) => (now === "rest" && top < start + bar.current!.offsetHeight ? now : "hidden"));
      }
    };
    box.addEventListener("scroll", onScroll, { passive: true });
    return () => box.removeEventListener("scroll", onScroll);
  }, []);

  return (
    <>
      <div ref={place} aria-hidden />
      <div
        ref={bar}
        inert={state === "hidden"}
        className={cn(
          className,
          "z-20",
          state === "rest" ? "relative" : "sticky top-2.5 transition-transform duration-200 ease-out motion-reduce:transition-none",
          state === "hidden" && "-translate-y-[calc(100%+var(--safe-top,0px)+1.5rem)]",
        )}
      >
        {/* Over the content it needs a ground of its own, up to the very edge of the screen - under the
            phone's status bar too. */}
        {state !== "rest" && <div aria-hidden className={cn("absolute -bottom-2.5 -top-[calc(var(--safe-top,0px)+0.625rem)] border-b border-border bg-bg/85 backdrop-blur-xl", barClassName)} />}
        <div className="relative">{children}</div>
      </div>
    </>
  );
}
