/**
 * UTM argument totals. Source, medium, campaign, content, and term.
 */

export interface UtmArgRow {
  source: string;
  medium: string;
  campaign: string;
  content: string;
  term: string;
  visitors: number;
  pv: number;
}

export interface UtmLinkFields {
  utm_source?: string | null;
  utm_medium?: string | null;
  utm_campaign?: string | null;
  utm_content?: string | null;
  utm_term?: string | null;
}

function clean(value: string | null | undefined): string {
  return (value || '').trim().toLowerCase();
}

export function mergeUtmArgs(rows: UtmArgRow[]): UtmArgRow[] {
  const merged = new Map<string, UtmArgRow>();
  for (const row of rows) {
    const source = clean(row.source);
    const medium = clean(row.medium);
    const campaign = clean(row.campaign);
    const content = clean(row.content);
    const term = clean(row.term);
    if (!source && !medium && !campaign && !content && !term) continue;
    const key = [source, medium, campaign, content, term].join('\t');
    const current = merged.get(key) || { source, medium, campaign, content, term, visitors: 0, pv: 0 };
    current.visitors += row.visitors || 0;
    current.pv += row.pv || 0;
    merged.set(key, current);
  }
  return [...merged.values()].sort((a, b) => b.visitors - a.visitors || b.pv - a.pv);
}

export function linkTraffic(link: UtmLinkFields, rows: UtmArgRow[]): { visitors: number; pv: number } {
  const want = {
    source: clean(link.utm_source),
    medium: clean(link.utm_medium),
    campaign: clean(link.utm_campaign),
    content: clean(link.utm_content),
    term: clean(link.utm_term),
  };
  if (!want.source && !want.medium && !want.campaign && !want.content && !want.term) {
    return { visitors: 0, pv: 0 };
  }
  return rows.reduce((sum, row) => {
    if (want.source && clean(row.source) !== want.source) return sum;
    if (want.medium && clean(row.medium) !== want.medium) return sum;
    if (want.campaign && clean(row.campaign) !== want.campaign) return sum;
    if (want.content && clean(row.content) !== want.content) return sum;
    if (want.term && clean(row.term) !== want.term) return sum;
    return { visitors: sum.visitors + (row.visitors || 0), pv: sum.pv + (row.pv || 0) };
  }, { visitors: 0, pv: 0 });
}
