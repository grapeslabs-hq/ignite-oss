// How big a plan the server keeps. The engine compares holdings with each other and walks every item of a what-if's
// parents, and an adviser link is worked out on the server: a made-up plan with thousands of entries would hold up
// every request. A real plan has a few dozen entries.

/** Over the whole plan, entries removed by a what-if included. */
export const MAX_ENTRIES = Object.freeze({ holdings: 300, flows: 1500, oneOffs: 1500 })

/** Whether a plan document (with a `scenarios` array) holds more than the server keeps, or lists that are not lists. */
export function planTooBig(doc) {
  const count = (list) => (list === undefined || list === null ? 0 : Array.isArray(list) ? list.length : Infinity)
  return Object.entries(MAX_ENTRIES).some(([key, max]) =>
    doc.scenarios.reduce((n, s) => n + count(s?.[key]?.items) + count(s?.[key]?.removed), 0) > max)
}
