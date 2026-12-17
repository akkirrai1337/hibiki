// The onboarding's backdrop: slow rings spreading from one point, like an echo (hibiki is "echo").
// Drawn in the accent, so picking one on the theme step recolors it at once. It stays mounted across
// the steps and only glides: bright and centered behind the logo on the welcome, then off to a corner
// and quieter while there is something to read.
import { motion } from "motion/react";

const RINGS = 4;
const DURATION_S = 9;

export function EchoBackground({ focus, strength }: { focus: { x: string; y: string }; strength: number }) {
  return (
    <motion.div
      aria-hidden
      className="pointer-events-none absolute inset-0 overflow-hidden"
      initial={{ opacity: 0 }}
      animate={{ opacity: strength }}
      transition={{ duration: 0.9, ease: "easeOut" }}
    >
      <motion.div
        className="absolute h-0 w-0"
        initial={false}
        animate={{ left: focus.x, top: focus.y }}
        transition={{ duration: 0.9, ease: [0.2, 0.8, 0.2, 1] }}
      >
        <div
          className="absolute left-0 top-0 h-[70vmax] w-[70vmax] -translate-x-1/2 -translate-y-1/2 rounded-full"
          style={{ background: "radial-gradient(closest-side, rgb(var(--color-accent) / .16), transparent)" }}
        />
        {Array.from({ length: RINGS }, (_, i) => (
          <span
            key={i}
            className="echo-ring h-[150vmax] w-[150vmax]"
            style={{ animationDelay: `${(-i * DURATION_S) / RINGS}s`, ["--echo-still" as string]: `${0.2 + i * 0.2}` }}
          />
        ))}
      </motion.div>
    </motion.div>
  );
}
