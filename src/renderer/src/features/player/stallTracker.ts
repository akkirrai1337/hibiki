// How often the picture stops for want of data, to tell a line that cannot carry this quality from a
// single hiccup. Fed by useLowerQualityOffer, which leaves out the waits that are no fault of the line
// (the start, a seek, a switch of stream).

const WINDOW_MS = 2 * 60 * 1000;
/** A wait shorter than this is hardly noticed. */
const MIN_STALL_MS = 500;
const STALLS = 3;
const STALLED_MS = 10_000;

export class StallTracker {
  private stalls: Array<{ from: number; to: number | null }> = [];

  start(now: number): void {
    if (this.stalls.at(-1)?.to === null) return;
    this.stalls.push({ from: now, to: null });
  }

  end(now: number): void {
    const last = this.stalls.at(-1);
    if (last?.to === null) last.to = now;
  }

  /** The wait under way was no fault of the line after all. */
  forget(): void {
    if (this.stalls.at(-1)?.to === null) this.stalls.pop();
  }

  reset(): void {
    this.stalls = [];
  }

  /** Three waits, or ten seconds of them, within the last two minutes. */
  tooMany(now: number): boolean {
    this.stalls = this.stalls.filter((stall) => (stall.to ?? now) > now - WINDOW_MS);
    const lengths = this.stalls.map((stall) => (stall.to ?? now) - stall.from).filter((ms) => ms >= MIN_STALL_MS);
    return lengths.length >= STALLS || lengths.reduce((sum, ms) => sum + ms, 0) >= STALLED_MS;
  }
}
