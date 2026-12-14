/**
 * Events the tracker sends on its own (heat clicks, scroll depth, outbound links, downloads,
 * form submits). They are stored as kind 2 so they do not count as custom events, fill the
 * event breakdown, or match goals.
 */
export const KIND_PAGEVIEW = 0;
export const KIND_EVENT = 1;
export const KIND_AUTO = 2;

const AUTO = /^(hm\.\d{1,2}\.\d{1,2}(\.[mtd])?|scroll\.(25|50|75|100)|outbound:.*|file_download:.*|form_submit)$/;

export function isAutoEvent(name: string | null | undefined): boolean {
  return !!name && AUTO.test(name);
}
