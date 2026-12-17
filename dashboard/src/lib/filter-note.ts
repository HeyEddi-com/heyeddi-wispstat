export interface FilterInfo {
  partial: boolean;
  covered_from: string | null;
  capped?: boolean;
}

/** One line under a filtered report that says what the numbers cover. Empty when nothing needs saying. */
export function filterNote(filter: FilterInfo | undefined): string {
  if (!filter) return '';
  const parts: string[] = [];
  if (filter.partial) {
    parts.push(`Filtered counts start ${filter.covered_from ?? 'later than this range'}. Country, device, channel and page filters reach back further than the others.`);
  }
  if (filter.capped) {
    parts.push('Days older than about 3 days keep only the 10 biggest values, so a small value can read low.');
  }
  return parts.join(' ');
}
