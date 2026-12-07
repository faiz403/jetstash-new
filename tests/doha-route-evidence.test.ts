import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { getFareSignalForRoute } from '@/lib/fare-signal';
import { getRouteBySlug } from '@/data/routes';
import { getDohaRouteCitation } from '@/lib/doha-route-evidence';

describe('Doha flagship source line', () => {
  it('shows the dated source on both exact routes while their checks are current', () => {
    const man = getDohaRouteCitation(getRouteBySlug('manchester-doha')!, '2026-12-07');
    const lhr = getDohaRouteCitation(getRouteBySlug('london-heathrow-doha')!, '2026-12-07');
    expect(man).toMatchObject({ publisher: 'Manchester Airport official Qatar Airways operator page', accessedAt: '2026-12-06' });
    expect(lhr).toMatchObject({ publisher: 'Qatar Airways published winter timetable', accessedAt: '2026-12-06' });
    expect(man?.url).toContain('manchesterairport.co.uk');
    expect(lhr?.url).toContain('qatarairways.com');
  });

  it('hides sources for pending, expired and unrelated route claims', () => {
    expect(getDohaRouteCitation(getRouteBySlug('london-heathrow-doha')!, '2027-01-06')).toBeNull();
    expect(getDohaRouteCitation(getRouteBySlug('manchester-doha')!, '2027-03-07')).toBeNull();
    expect(getDohaRouteCitation(getRouteBySlug('manchester-doha')!, '2026-12-05')).toBeNull();
    expect(getDohaRouteCitation(getRouteBySlug('birmingham-doha')!, '2026-12-06')).toBeNull();
    expect(getDohaRouteCitation(getRouteBySlug('birmingham-doha')!, '2027-03-08')).toBeNull();
    expect(getDohaRouteCitation(getRouteBySlug('manchester-dubai')!, '2026-12-07')).toBeNull();
  });

  it.each(['birmingham-doha', 'london-gatwick-doha'])('exposes the new dated service source for %s without inventing a fare', (slug) => {
    expect(getDohaRouteCitation(getRouteBySlug(slug)!, '2026-12-07')).toMatchObject({
      accessedAt: '2026-12-07',
      url: expect.stringContaining('qatarairways.com'),
    });
    const fare = getFareSignalForRoute(slug, '2026-12-07');
    expect(fare.observation?.observedDate).not.toBe('2026-12-07');
    if (fare.observation) expect(fare.observation.observedDate < '2026-12-07').toBe(true);
  });

  it.each([
    ['manchester-doha', 649.93],
    ['london-heathrow-doha', 589.98],
  ])('selects the current exact-pair fare for %s without claiming a live quote', (slug, price) => {
    const fare = getFareSignalForRoute(slug, '2026-12-07');
    expect(fare.state).toBe('current');
    expect(fare.observation).toMatchObject({
      price, observedDate: '2026-12-07', departureDate: '2027-02-03', returnDate: '2027-02-10', directness: 'direct',
    });
    expect(getFareSignalForRoute(slug, '2026-12-06').observation?.price).not.toBe(price);
  });

  it('names Heathrow in the route heading without changing the provider handoff', () => {
    const page = readFileSync('app/routes/[slug]/page.tsx', 'utf8');
    expect(page).toContain("route.slug === 'london-heathrow-doha' ? airport.name : airport.city");
    expect(page).toContain('{headingOrigin} to {dest.city}');
    expect(page).toContain('formatRouteStatusDate(dohaSource.accessedAt)');
  });
});
