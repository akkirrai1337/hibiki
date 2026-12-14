import type { Episode } from "@shared/types";

// "1-4, 7, 9-10": the episodes about to be saved, by number, runs folded.
export function episodeRanges(episodes: readonly Episode[]): string {
  const numbers = [...new Set(episodes.map((ep) => ep.number))].sort((a, b) => a - b);
  const runs: string[] = [];
  for (let i = 0; i < numbers.length; i++) {
    let j = i;
    while (j + 1 < numbers.length && numbers[j + 1] === numbers[j] + 1) j++;
    runs.push(j > i ? `${numbers[i]}–${numbers[j]}` : `${numbers[i]}`);
    i = j;
  }
  return runs.join(", ");
}
