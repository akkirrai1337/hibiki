import { isMobile } from "@/lib/mobile";

/** The header as it will stand once the title is known (see Overview): name, facts, description, actions. */
export function DetailSkeleton() {
  const bar = "rounded bg-text/[.07]";
  return <div className={isMobile ? "animate-pulse px-4 pb-12 pt-[11.5rem]" : "max-w-[42rem] animate-pulse px-8 pb-12 pt-36"}>
    <div className={`${bar} h-8 w-3/4 mobile:h-7`} />
    <div className={`${bar} mt-4 h-3 w-2/5`} />
    <div className={`${bar} mt-4 h-3 w-1/2`} />
    <div className="mt-6 space-y-3"><div className={`${bar} h-3 w-full`} /><div className={`${bar} h-3 w-full`} /><div className={`${bar} h-3 w-2/3`} /></div>
    {!isMobile && <div className="mt-8 flex gap-2.5"><div className="h-12 w-40 rounded-full bg-text/[.08]" /><div className="h-12 w-12 rounded-full bg-text/[.06]" /></div>}
    <div className={`${bar} mt-10 h-5 w-32`} />
    <div className="mt-4 grid grid-cols-4 gap-2">{Array.from({ length: 8 }, (_, i) => <div key={i} className="h-[76px] rounded-xl bg-text/[.06]" />)}</div>
  </div>;
}
