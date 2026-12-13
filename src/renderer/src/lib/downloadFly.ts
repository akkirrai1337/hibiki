/**
 * A started download's flight to the downloads indicator: the dialog sends the picture it started
 * from and where it was on screen, the indicator says where it is and gives a little bump when it
 * lands. Nothing but listeners - the flying picture itself is DownloadFlyLayer.
 */
export interface DownloadFlight {
  id: number;
  from: { x: number; y: number };
  imageUrl: string | null;
}

type Listener<T> = (value: T) => void;
const flightListeners = new Set<Listener<DownloadFlight>>();
const landingListeners = new Set<Listener<void>>();
let nextId = 1;

export function flyToDownloads(from: DOMRect, imageUrl: string | null): void {
  const flight = { id: nextId++, from: { x: from.left + from.width / 2, y: from.top + from.height / 2 }, imageUrl };
  for (const listener of flightListeners) listener(flight);
}

export function onDownloadFlight(listener: Listener<DownloadFlight>): () => void {
  flightListeners.add(listener);
  return () => flightListeners.delete(listener);
}

export function downloadLanded(): void {
  for (const listener of landingListeners) listener();
}

export function onDownloadLanded(listener: Listener<void>): () => void {
  landingListeners.add(listener);
  return () => landingListeners.delete(listener);
}

/** Where the indicator is: its slot is always mounted, even while the indicator is hidden. */
export function downloadsTarget(): { x: number; y: number } | null {
  const slots = [...document.querySelectorAll<HTMLElement>("[data-downloads-anchor]")];
  const slot = slots.find((el) => el.offsetParent !== null || getComputedStyle(el).position === "fixed");
  if (!slot) return null;
  const rect = slot.getBoundingClientRect();
  // A hidden indicator's slot is empty: a line at its vertical centre, from which it grows leftwards.
  return { x: rect.width ? rect.left + rect.width / 2 : rect.right - 16, y: rect.top + rect.height / 2 };
}
