# Qatar reviewer journey and public Trip.com route links

## Why the original links were paused
The affiliate pause from PR #360 went live on 4 November 2026 at 15:34 UTC while clarification of the updated Trip.com agreement was outstanding. PR #361 aligned the copy to the existing Google Flights fallback. PR #381 preserved the original dashboard-generated URLs; it did not lift the pause.

On 6 December, 157 sitemap URLs returned HTTP 200. The 89 route pages all linked to the same Google Flights landing URL; 62 had the verification-pending badge, and the published fare index showed 11 of 89 with a fare observed in the previous 60 days. These are pre-change observations, not post-release results.

## Change and limits
- A plain public Trip.com destination is separate from an affiliate URL. The curated allowlist contains one queryless consumer route page per current airport pair, evidenced by first-party indexed titles and codes. It does not assert a current fare, nonstop service, specific currency, baggage allowance or that dates are prefilled. No publisher IDs or advertising conversions on these public links. Existing routing/service gates still apply; an unmapped or unsafe pair falls back or shows no link as appropriate.
- The existing affiliate pause is not lifted and the original affiliate URLs and partner terms are not amended. Flight affiliate earnings are not established by a public booking link. The separate non-flight affiliate disclosures remain where applicable.
- The Manchester–Doha direct service evidence was refreshed from Manchester Airport’s official Qatar Airways page and its 6 December departure and arrival boards. No repeating timetable, duration or fare was inferred. The three other Doha service reviews remain pending.
- The homepage Doha example leads to the Doha destination walkthrough, Manchester route guide, Travel Ready and an explicitly hypothetical Arrive By example. About separates the live MVP from a proposed Qatar pilot.
- Live Arrive By availability and form mail delivery are not established by UI tests. No billing calls or real form submissions were made. The £615 MAN–DOH Trip.com listing was not promoted to JetStash's fare history on search-row evidence alone.

## Acceptance
Verify the quality checks on the exact candidate, open a preview only after approved push, and verify its affiliate pause scope and rendered URLs before opening customer handoffs. Recheck Manchester, Birmingham, Heathrow and Gatwick airport pairs, continuity of the date disclaimer, cross-device first journey and exact matching no-commission disclosure. Do not click legacy affiliate URLs or exercise paid integrations without authorised scope. No Production change is implied by this note.
