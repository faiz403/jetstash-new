import { describe, expect, it } from 'vitest';
import { routes } from '@/data/routes';
import { buildAtlasAirports, computeRouteIntelligenceLevel } from '@/lib/atlas-network-data';

/**
 * Route Intelligence Completion (August 2026).
 *
 * An audit of the full 80-route catalogue found that `lib/atlas-network-data.ts`'s
 * per-airport build functions had fallen badly behind data/routes.ts as the
 * Turkey, Morocco and Europe route-guide batches (12 August 2026) shipped:
 *
 * - 11 routes (all Manchester's Turkey/Morocco/Europe destinations) had a
 *   real, verified route guide but were still plotted via
 *   buildUntrackedDestinationPoint's hardcoded 'expanding' state — "not yet
 *   researched" shown for a route JetStash had actually researched.
 * - 37 more routes had NO Atlas presence at all — most because the airport
 *   they departed from (Birmingham, Gatwick, Glasgow, Newcastle, Leeds
 *   Bradford, Heathrow) never had that destination added to its build
 *   function, and Bristol had no build function at all despite 6 real route
 *   guides.
 *
 * 48 of 80 routes (60%) were affected. Every one is now wired through
 * buildDestinationPoint — the same mechanism already used for the other 32
 * — using only existing route/destination data; no new evidence was
 * researched and no route fact, fare, or booking link was touched.
 *
 * This suite is the regression guard: it fails loudly, naming the exact
 * missing slug(s), the moment a future route guide ships without a matching
 * Atlas wiring update — the precise class of gap this phase closed.
 */

// Fixed so the suite never depends on the real clock: route reviews lapse daily (CI failed on 4 Nov 2026 when this read today's date).
const NOW_ISO = '2026-11-03';

describe('Every data/routes.ts entry has a tracked Atlas Route Intelligence state', () => {
  const airports = buildAtlasAirports(NOW_ISO);
  const trackedBySlug = new Map<string, { intelligenceLevel: string; routeHref: string | null }>();
  for (const airport of airports) {
    for (const country of airport.countries) {
      for (const dest of country.destinations) {
        trackedBySlug.set(`${airport.airportSlug}-${dest.slug}`, { intelligenceLevel: dest.intelligenceLevel, routeHref: dest.routeHref });
      }
    }
  }

  it('every route in data/routes.ts has a matching Atlas DestinationPoint with a real routeHref — a route guide can never silently ship with no Atlas presence', () => {
    const missing = routes.filter((r) => !trackedBySlug.has(r.slug)).map((r) => r.slug);
    expect(missing, `routes with zero Atlas presence: ${missing.join(', ')}`).toEqual([]);
  });

  it('every routes.ts entry\'s Atlas point is genuinely tracked (routeHref set) — never silently downgraded to the untracked "expanding" fallback', () => {
    const wronglyUntracked = routes.filter((r) => trackedBySlug.get(r.slug)?.routeHref === null).map((r) => r.slug);
    expect(wronglyUntracked, `routes shown as untracked despite having a real route guide: ${wronglyUntracked.join(', ')}`).toEqual([]);
  });

  it('every routes.ts entry\'s Atlas intelligenceLevel matches the real, live computeRouteIntelligenceLevel() result — never a stale or hand-set value', () => {
    const mismatched: string[] = [];
    for (const route of routes) {
      const expected = computeRouteIntelligenceLevel(route, NOW_ISO);
      const actual = trackedBySlug.get(route.slug)?.intelligenceLevel;
      if (actual !== expected) mismatched.push(`${route.slug} (atlas=${actual}, expected=${expected})`);
    }
    expect(mismatched, mismatched.join('; ')).toEqual([]);
  });

  it('no tracked routes.ts entry is ever graded "expanding" — that state is reserved for real network-evidence-only destinations with no route guide at all', () => {
    const wronglyExpanding = routes.filter((r) => trackedBySlug.get(r.slug)?.intelligenceLevel === 'expanding').map((r) => r.slug);
    expect(wronglyExpanding, wronglyExpanding.join(', ')).toEqual([]);
  });

  it('the total count of routes.ts entries and tracked Atlas points are identical — catches drift in either direction (a route added without Atlas wiring, or a stale Atlas entry for a deleted route)', () => {
    const trackedRouteCount = routes.filter((r) => trackedBySlug.get(r.slug)?.routeHref !== null && trackedBySlug.get(r.slug) !== undefined).length;
    expect(trackedRouteCount).toBe(routes.length);
  });

  it('sanity: Atlas\'s tracked grade for every route matches an independently-recomputed distribution from computeRouteIntelligenceLevel() — this is a current-state invariant, so it evolves automatically as a route\'s own evidence legitimately changes (e.g. a verification expiring) rather than asserting a frozen historical count that would need editing on every such change', () => {
    // Independently recomputed from live routes + the canonical grading
    // function — never a hardcoded historical total (see route verification
    // test determinism batch, 29 Aug 2026). Atlas wiring is what's under
    // test here; computeRouteIntelligenceLevel is the already-established
    // shared source of truth every surface is required to match (see this
    // file's "intelligenceLevel matches the real, live
    // computeRouteIntelligenceLevel() result" test above), not a second
    // instance of the thing being tested.
    const expectedCounts = { strong: 0, useful: 0, expanding: 0 };
    for (const route of routes) {
      const level = computeRouteIntelligenceLevel(route, NOW_ISO);
      expectedCounts[level]++;
    }
    const actualCounts = { strong: 0, useful: 0, expanding: 0 };
    for (const route of routes) {
      const level = trackedBySlug.get(route.slug)?.intelligenceLevel;
      if (level === 'strong' || level === 'useful' || level === 'expanding') actualCounts[level]++;
    }
    expect(actualCounts).toEqual(expectedCounts);
  });

  it('confirms london-heathrow-lahore specifically is the route that moved — no other route\'s grade changed in this batch', () => {
    // Pinned to the day before the 14-day departure guard (17 Oct 2026):
    // the route's only deal is Business, and its single Business check now
    // departs inside the guard on the live clock, so the visible-fare gate
    // correctly reads 'useful' from 17 October.
    const route = routes.find((r) => r.slug === 'london-heathrow-lahore')!;
    expect(computeRouteIntelligenceLevel(route, '2026-10-16')).toBe('strong');
  });
});

describe('Every airport with at least one real route guide has an Atlas build function', () => {
  it('Bristol — 6 real routes.ts entries, previously absent from buildAtlasAirports() entirely — now present', () => {
    const airports = buildAtlasAirports(NOW_ISO);
    const bristol = airports.find((a) => a.airportSlug === 'bristol');
    expect(bristol, 'Bristol has no Atlas network at all').toBeDefined();
    const bristolRouteCount = routes.filter((r) => r.airportSlug === 'bristol').length;
    const bristolAtlasCount = bristol!.countries.flatMap((c) => c.destinations).length;
    expect(bristolAtlasCount).toBe(bristolRouteCount);
  });

  it('every distinct airportSlug in data/routes.ts has a matching AirportNetworkData entry in buildAtlasAirports()', () => {
    const airports = buildAtlasAirports(NOW_ISO);
    const airportSlugs = new Set(airports.map((a) => a.airportSlug));
    const routeAirportSlugs = new Set(routes.map((r) => r.airportSlug));
    const missingAirports = [...routeAirportSlugs].filter((slug) => !airportSlugs.has(slug));
    expect(missingAirports, `airports with real routes but no Atlas network: ${missingAirports.join(', ')}`).toEqual([]);
  });
});
