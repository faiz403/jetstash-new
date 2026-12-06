import { describe, it, expect } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { routes, getRouteAirport, getRouteDestination } from '@/data/routes';
import { getFareSignalForRoute } from '@/lib/fare-signal';
import { getCustomerTripComFlightHandoffUrl } from '@/lib/booking-providers';
import { isPublicTripComFlightUrl } from '@/lib/tripcom-public-flight-routes';
import { buildTrackedFareAirportGroups } from '@/lib/tracked-fare-groups';
import { FARE_EVIDENCE_DATE, pinClockToFareEvidenceDate } from './fare-evidence-clock';

/**
 * Tracked Fares handoff parity fix (PR #141, August 2026).
 *
 * Root cause: lib/tracked-fare-groups.ts called
 * getTripComFlightHandoffUrl(route.slug) — route-slug only — while the
 * route guide (app/routes/[slug]/page.tsx) has always called
 * getTripComFlightHandoffUrl(route.slug, airport.slug, dest.slug), the
 * three-argument form that also consults the exact-pair
 * TRIPCOM_DESTINATION_URLS fallback map. The two-argument omission
 * silently lost 16 already-approved, dashboard-generated Trip.com
 * handoffs that the corresponding route guide correctly showed all
 * along. No new resolver, no new fallback tier, no manually-constructed
 * URL, no LON/aggregate broadening — this proves /tracked-fares now asks
 * the exact same question the route guide already asks, and gets the
 * exact same answer.
 *
 * The durable assertion is semantic parity (below), not a hardcoded
 * route list — the 16-route reconciliation from the audit is asserted
 * separately, documented as current-dataset evidence, not encoded into
 * production logic.
 */

const routeGuideSrc = readFileSync(join(process.cwd(), 'app/routes/[slug]/page.tsx'), 'utf8');
const groupsSrc = readFileSync(join(process.cwd(), 'lib/tracked-fare-groups.ts'), 'utf8');

// Which routes have a current fare depends on the day, so the dataset is evaluated on a fixed one (see tests/fare-evidence-clock.ts).
const nowIso = FARE_EVIDENCE_DATE;
pinClockToFareEvidenceDate();

/** The exact resolver call the route guide makes for a given route — the ground truth every tracked-fare entry must match. */
function routeGuideHandoffUrl(routeSlug: string): string | null {
  const route = routes.find((r) => r.slug === routeSlug)!;
  const airport = getRouteAirport(route)!;
  const dest = getRouteDestination(route)!;
  return getCustomerTripComFlightHandoffUrl(route.slug, airport.slug, dest.slug, nowIso);
}

describe('Source-level parity: /tracked-fares calls the resolver with the same arguments the route guide does', () => {
  it('app/routes/[slug]/page.tsx passes route.slug, airport.slug and dest.slug', () => {
    expect(routeGuideSrc).toMatch(/getCustomerTripComFlightHandoffUrl\(route\.slug, airport\.slug, dest\.slug\)/);
  });

  it('lib/tracked-fare-groups.ts now passes the same three arguments, not route.slug alone', () => {
    expect(groupsSrc).toMatch(/getCustomerTripComFlightHandoffUrl\(route\.slug, airport\.slug, dest\.slug\)/);
    expect(groupsSrc).not.toMatch(/getCustomerTripComFlightHandoffUrl\(route\.slug\)/);
  });

  it('uses the shared status-safe resolver without a local fallback tier or manual URL', () => {
    expect(groupsSrc).not.toMatch(/https?:\/\//);
    expect(groupsSrc).toContain("import { getCustomerTripComFlightHandoffUrl } from '@/lib/booking-providers'");
  });
});

describe('Semantic parity: every current tracked-fare entry resolves identically to its own route guide', () => {
  const nowIsoForGroups = nowIso;
  const airportGroups = buildTrackedFareAirportGroups(routes, undefined, nowIsoForGroups);
  const allEntries = airportGroups.flatMap((g) => g.entries);

  it('finds real entries to test against (guards against the scanner silently matching nothing)', () => {
    expect(allEntries.length).toBeGreaterThan(0);
  });

  it('every tracked-fare entry\'s tripComUrl exactly equals the route guide\'s own resolution for that route', () => {
    const mismatches = allEntries
      .filter((e) => e.tripComUrl !== routeGuideHandoffUrl(e.routeSlug))
      .map((e) => e.routeSlug);
    expect(mismatches, `routes with a parity mismatch: ${mismatches.join(', ')}`).toEqual([]);
  });

  it('existing direct route-slug handoff still works (e.g. manchester-dubai, in TRIPCOM_ROUTE_URLS)', () => {
    // Not manchester-lahore: since Fare Signal poor-itinerary suppression
    // (31 Aug 2026), it has no current Fare Signal at all and so no longer
    // appears on the tracked-fares listing — see tests/fare-signal.test.ts
    // for the full account. Not manchester-islamabad either, as of the 1
    // September 2026 Tuesday weekly batch: its only current evidence became
    // a poor-itinerary (self-transfer) observation, which the same
    // suppression rule now correctly excludes, so it dropped out of the
    // tracked-fares listing too — a genuine, evidence-driven consequence,
    // not a regression (see tests/route-watch-fare-trigger.test.ts and
    // tests/fare-signal-poor-itinerary-suppression.test.ts for the fuller
    // account). manchester-dubai is unaffected (its routine-weekly
    // observation is single-carrier, not self-transfer) and still has a
    // direct route-slug handoff entry.
    const entry = allEntries.find((e) => e.routeSlug === 'manchester-dubai');
    expect(entry?.tripComUrl).not.toBeNull();
    expect(entry?.tripComUrl).toBe(routeGuideHandoffUrl('manchester-dubai'));
  });

  it('a restored exact-pair fallback handoff now works (manchester-barcelona, only in TRIPCOM_DESTINATION_URLS)', () => {
    const entry = allEntries.find((e) => e.routeSlug === 'manchester-barcelona');
    expect(entry?.tripComUrl).not.toBeNull();
    expect(entry?.tripComUrl).toContain('MAN-BCN');
    expect(entry?.tripComUrl).toBe(routeGuideHandoffUrl('manchester-barcelona'));
  });

  it('tracked London entries preserve Heathrow or Gatwick instead of broadening to LON', () => {
    const londonEntries = allEntries.filter((entry) => entry.routeSlug.startsWith('london-'));
    expect(londonEntries.length).toBeGreaterThan(0);
    for (const entry of londonEntries) {
      const route = routes.find((candidate) => candidate.slug === entry.routeSlug)!;
      const code = getRouteAirport(route)!.code;
      expect(entry.tripComUrl).toMatch(new RegExp(code.toLowerCase() + '-', 'i'));
      expect(entry.tripComUrl).toBe(routeGuideHandoffUrl(entry.routeSlug));
    }
  });

  it('no handoff URL was broadened to a generic "LON" aggregate for any entry', () => {
    for (const e of allEntries) {
      if (e.tripComUrl) expect(e.tripComUrl).not.toMatch(/dcity=LON\b/);
    }
  });
});

describe('Current-dataset reconciliation (current-state invariant: recomputed independently from live routes on every run, never a hardcoded historical total — see route verification test determinism batch, 29 Aug 2026)', () => {
  it('every currently-tracked route (a real, current Fare Signal) appears exactly once, with the handoff/no-handoff split matching an independent recomputation', () => {
    // Independently recomputed from live routes via getFareSignalForRoute()
    // (the membership test) and routeGuideHandoffUrl() (the route guide's
    // own ground-truth resolver, already defined above) — neither is the
    // buildTrackedFareAirportGroups()/grouping logic actually under test
    // here. A legitimate route-verification expiry or renewal changes this
    // expectation automatically; it must never require editing this test.
    const currentlyTrackedSlugs = routes.filter((r) => getFareSignalForRoute(r.slug, nowIso).state === 'current').map((r) => r.slug);
    const expectedWithHandoff = currentlyTrackedSlugs.filter((slug) => routeGuideHandoffUrl(slug) !== null).length;
    const expectedNoHandoff = currentlyTrackedSlugs.length - expectedWithHandoff;

    const airportGroups = buildTrackedFareAirportGroups(routes, undefined, nowIso);
    const allEntries = airportGroups.flatMap((g) => g.entries);
    expect(allEntries).toHaveLength(currentlyTrackedSlugs.length);
    expect(allEntries.filter((e) => e.tripComUrl !== null)).toHaveLength(expectedWithHandoff);
    expect(allEntries.filter((e) => e.tripComUrl === null)).toHaveLength(expectedNoHandoff);
  });

  // The exact routes whose handoffs remain airport-exact after the portfolio audit.
  // for this fix, never read by production code.
  it('the 13 audit-named routes with exact-airport handoffs remain restored', () => {
    const airportGroups = buildTrackedFareAirportGroups(routes, undefined, nowIso);
    const bySlug = new Map(airportGroups.flatMap((g) => g.entries).map((e) => [e.routeSlug, e.tripComUrl]));
    const restoredExpected = [
      'manchester-barcelona', 'manchester-faro', 'manchester-athens',
      'birmingham-barcelona', 'birmingham-faro', 'birmingham-athens',
      'birmingham-dubai', 'birmingham-doha', 'birmingham-jeddah',
      'leeds-bradford-barcelona', 'leeds-bradford-faro',
      'bristol-barcelona', 'bristol-faro',
    ];
    expect(restoredExpected).toHaveLength(13);
    for (const slug of restoredExpected) {
      expect(bySlug.get(slug), `${slug} should now have a handoff`).not.toBeNull();
    }
  });

  it('each available public fallback is for the corresponding exact airport pair', () => {
    const bySlug = new Map(routes.map((route) => [route.slug, route]));
    for (const entry of buildTrackedFareAirportGroups(routes, undefined, nowIso).flatMap((group) => group.entries)) {
      if (!entry.tripComUrl || !isPublicTripComFlightUrl(entry.tripComUrl)) continue;
      const route = bySlug.get(entry.routeSlug)!;
      const url = new URL(entry.tripComUrl);
      const origin = getRouteAirport(route)!.code;
      const destination = getRouteDestination(route)!.iataCode;
      expect(url.pathname, entry.routeSlug).toMatch(new RegExp(origin + '-' + destination, 'i'));
    }
  });
});
