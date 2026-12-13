import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { motion } from "motion/react";
import { ArrowDown } from "lucide-react";
import { downloadLanded, downloadsTarget, onDownloadFlight, type DownloadFlight } from "@/lib/downloadFly";

const FLIGHT_S = 0.75;

/**
 * Started downloads flying to the indicator: the title's poster (or an arrow) leaves the button that
 * started it, arcs up into the downloads indicator and shrinks into it. Mounted once, at the root.
 */
export function DownloadFlyLayer() {
  const [flights, setFlights] = useState<Array<DownloadFlight & { to: { x: number; y: number } }>>([]);
  useEffect(() => onDownloadFlight((flight) => {
    // A frame later: the indicator may only now be appearing for this very download.
    requestAnimationFrame(() => {
      const to = downloadsTarget();
      if (!to) return;
      setFlights((current) => [...current, { ...flight, to }]);
    });
  }), []);
  return createPortal(
    <div aria-hidden className="pointer-events-none fixed inset-0 z-[60]">
      {flights.map((flight) => {
        const dx = flight.to.x - flight.from.x;
        const dy = flight.to.y - flight.from.y;
        // The arc: a third of the way, bowed upwards, kept on screen however high the indicator is.
        const midY = Math.max(24, flight.from.y + dy * 0.35 - 70);
        return (
          <motion.div
            key={flight.id}
            className="absolute left-0 top-0 -ml-6 -mt-9 flex h-[72px] w-12 items-center justify-center overflow-hidden rounded-lg bg-accent text-accent-fg shadow-[0_10px_30px_rgba(0,0,0,.5)] ring-1 ring-white/20"
            initial={{ x: flight.from.x, y: flight.from.y, scale: 1, opacity: 0 }}
            animate={{
              x: [flight.from.x, flight.from.x + dx * 0.5, flight.to.x],
              y: [flight.from.y, midY, flight.to.y],
              scale: [1, 0.8, 0.25],
              opacity: [0, 1, 0.9],
            }}
            transition={{ duration: FLIGHT_S, ease: [0.45, 0, 0.3, 1], times: [0, 0.45, 1] }}
            onAnimationComplete={() => {
              downloadLanded();
              setFlights((current) => current.filter((f) => f.id !== flight.id));
            }}
          >
            {flight.imageUrl ? <img src={flight.imageUrl} alt="" className="h-full w-full object-cover" /> : <ArrowDown className="h-6 w-6" strokeWidth={2.5} />}
          </motion.div>
        );
      })}
    </div>,
    document.body,
  );
}
