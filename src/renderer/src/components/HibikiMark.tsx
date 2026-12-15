// The app's micro mark: the "h" of hibiki with an echo arc, drawn as strokes in currentColor so it
// scales to any size and takes the colour around it. The published icon is a raster image wrapped
// in an SVG; this is the vector version used where a tiny, sharp placeholder is needed.
export function HibikiMark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2.2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={className}
    >
      <path d="M7.5 4.5v15" />
      <path d="M7.5 13c0-2.2 1.8-4 4-4s4 1.8 4 4v6.5" />
      <path d="M18.5 8.5c1.1 1 1.8 2.4 1.8 4s-.7 3-1.8 4" />
    </svg>
  );
}
