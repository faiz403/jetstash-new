import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { standoutFareObservations, type StandoutFareObservation } from '@/data/standout-fare-observations';
import { getStandoutFareCabin, getCurrentStandoutFares, isValidStandoutFare } from '@/lib/standout-fares';
import { routes } from '@/data/routes';
import sitemap from '@/app/sitemap';
import { footerNav } from '@/lib/site-config';

const first = standoutFareObservations[0];
const active = new Date('2026-12-07T11:01:00Z');
const snapshot = (overrides: Partial<StandoutFareObservation>) => ({ ...first, ...overrides });

describe('Standout Fares', () => {
  it('keeps exact dates, sources and public Trip.com handoffs separate from tracked routes', () => {
    expect(standoutFareObservations.every((deal) => isValidStandoutFare(deal))).toBe(true);
    expect(standoutFareObservations.every((deal) => deal.source.url !== deal.tripComUrl)).toBe(true);
    expect(getCurrentStandoutFares(active).map(({ totalPence }) => totalPence)).toEqual([1394, 1467]);
    expect(routes).toHaveLength(89);
    expect(routes.some(({ slug }) => /pozna|knock/.test(slug))).toBe(false);
    expect(sitemap().some(({ url }) => url.endsWith('/standout-fares'))).toBe(true);
    expect(footerNav.specialist).toContainEqual({ label: 'Standout Fares', href: '/standout-fares' });
  });

  it('redirects legacy Deals and keeps the time-limited picks separate from tracked routes', async () => {
    const config = readFileSync('next.config.js', 'utf8');
    expect(config).toContain("{ source: '/deals', destination: '/standout-fares', permanent: true }");
    const urls = sitemap().map(({ url }) => new URL(url).pathname);
    expect(urls.filter((url) => url === '/standout-fares')).toHaveLength(1);
    expect(urls).not.toContain('/deals');
    expect(urls).not.toContain('/crazy-deals');
    expect(urls).toContain('/tracked-fares');
    expect(urls).toContain('/travel-club');
    const page = readFileSync('app/standout-fares/page.tsx', 'utf8');
    expect(page).not.toMatch(/DealsExplorer|dealsListSchema|curatedRouteCards/);
    expect(page).toContain('href="/tracked-fares"');
    expect(page).toContain('getCurrentStandoutFares(new Date())');
  });

  it('does not show upcoming observations, expired listings, or same-day departures', () => {
    expect(getCurrentStandoutFares(new Date('2026-12-07T10:59:59Z'))).toEqual([]);
    expect(getCurrentStandoutFares(new Date('2026-12-09T10:59:59Z'))).toHaveLength(2);
    expect(getCurrentStandoutFares(new Date('2026-12-09T11:00:00Z'))).toEqual([]);
    expect(getCurrentStandoutFares(active, [snapshot({ departureDate: '2026-12-07' })])).toEqual([]);
    expect(getCurrentStandoutFares(new Date('2027-06-01T23:45:00Z'), [snapshot({
      departureDate: '2027-06-02',
      checkedAt: '2027-06-01T12:00:00Z',
      reviewBy: '2027-06-03T12:00:00Z',
    })])).toEqual([]);
  });

  it.each([
    { tripComUrl: first.tripComUrl + '?aid=123' },
    { tripComUrl: 'https://uk.trip.com/flights/airport-man-poz/' },
    { tripComUrl: 'https://redirect.example/flight' },
    { departureDate: '2026-02-30' },
    { departureDate: '2026-12-30', returnDate: '2026-12-29' },
    { totalPence: 0 },
    { totalPence: 1499.5 },
    { checkedAt: '2026-12-08T25:01:00Z' },
    { reviewBy: '2026-12-09T11:00:01Z' },
    { source: { ...first.source, url: 'javascript:alert(1)' } },
  ])('rejects malformed evidence or an unsafe handoff: %o', (overrides) => {
    expect(isValidStandoutFare(snapshot(overrides))).toBe(false);
  });

  it('requires an exact quote for premium cabins and never labels a mixed itinerary business', () => {
    expect(isValidStandoutFare(snapshot({ segmentCabins: ['first'] }))).toBe(false);
    const receipt = { ...first.source, evidence: 'checkout-quote' as const };
    const premium = snapshot({ source: receipt, returnDate: '2027-01-04', segmentCabins: ['business', 'business'] });
    const mixed = snapshot({ source: receipt, returnDate: '2027-01-04', segmentCabins: ['business', 'economy'] });
    expect(isValidStandoutFare(premium)).toBe(true);
    expect(getStandoutFareCabin(premium)).toBe('business');
    expect(isValidStandoutFare(mixed)).toBe(true);
    expect(getStandoutFareCabin(mixed)).toBe('mixed');
    expect(isValidStandoutFare(snapshot({ returnDate: '2027-01-04', segmentCabins: ['economy'] }))).toBe(false);
  });

  it('takes the newest observation for a matching trip, not a cheaper stale amount', () => {
    const newer = snapshot({
      id: 'recheck',
      checkedAt: '2026-12-07T11:30:00Z',
      reviewBy: '2026-12-07T12:00:00Z',
      totalPence: 1999,
    });
    expect(getCurrentStandoutFares(new Date('2026-12-07T11:45:00Z'), [first, newer])).toEqual([newer]);
    expect(getCurrentStandoutFares(new Date('2026-12-07T12:00:00Z'), [first, newer])).toEqual([]);
  });
});
