import { afterEach, describe, expect, it, vi } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { getRouteAirport, getRouteDestination, routes } from '@/data/routes';
import { TripComFlightDisclosure, TripComFlightLink } from '@/components/ui/tripcom-flight-link';
import {
  getCustomerTripComFlightHandoff,
  getCustomerTripComFlightHandoffUrl,
  getTripComFlightSearchNote,
  getTripComRouteUrl,
} from '@/lib/booking-providers';
import { getTripComHotelUrl } from '@/lib/hotel-booking-links';
import { TRIPCOM_PUBLIC_FLIGHT_ROUTES } from '@/lib/tripcom-public-flight-routes';

const ENV = 'NEXT_PUBLIC_TRIPCOM_AFFILIATE_PAUSED';
const NOW = '2026-12-06';
afterEach(() => vi.unstubAllEnvs());

describe('public Trip.com handoffs independent of the affiliate agreement', () => {
  it('has a queryless, exact-IATA provider page independently matched for every route', () => {
    const pairKeys = new Set<string>();
    for (const route of routes) {
      const pair = `${getRouteAirport(route)!.code}-${getRouteDestination(route)!.iataCode}`;
      pairKeys.add(pair);
      const url = new URL(TRIPCOM_PUBLIC_FLIGHT_ROUTES[pair]);
      expect(['uk.trip.com', 'www.trip.com']).toContain(url.hostname);
      expect(url.protocol).toBe('https:');
      expect(url.search).toBe('');
      expect(url.hash).toBe('');
      expect(url.pathname).toMatch(new RegExp(`^/flights/(?:airport-${pair.toLowerCase()}|[a-z0-9%-]+/airfares-${pair.toLowerCase()})/$`));
    }
    expect(Object.keys(TRIPCOM_PUBLIC_FLIGHT_ROUTES).sort()).toEqual([...pairKeys].sort());
  });

  it('keeps private tracking off and resolves each public Doha airport without broadening London', () => {
    vi.stubEnv(ENV, 'true');
    const origins = { manchester: 'man', birmingham: 'bhx', 'london-heathrow': 'lhr', 'london-gatwick': 'lgw' };
    for (const [slug, iata] of Object.entries(origins)) {
      const url = getCustomerTripComFlightHandoffUrl(`${slug}-doha`, slug, 'doha', NOW);
      expect(url).toMatch(new RegExp(`${iata}-doh/$`));
      expect(getTripComRouteUrl(`${slug}-doha`)).toBeNull();
    }
    expect(getTripComHotelUrl('not-an-evidence-id')).toBeNull();
    expect(getCustomerTripComFlightHandoffUrl('london-heathrow-doha', 'london-gatwick', 'doha', NOW)).toBeNull();
    expect(getCustomerTripComFlightHandoffUrl('unpublished-doha', 'manchester', 'doha', NOW)).toBeNull();
  });

  it('does not suggest a former nonstop route is operating', () => {
    vi.stubEnv(ENV, 'true');
    const handoff = getCustomerTripComFlightHandoff('manchester-delhi', 'manchester', 'delhi', NOW);
    expect(handoff?.url).toMatch(/man-del\/$/);
    expect(handoff?.kind).toBe('service-ended-connecting');
  });

  it('renders a plain anchor and no paid disclosure or carried-date claim for a public route', () => {
    vi.stubEnv(ENV, 'true');
    const href = getCustomerTripComFlightHandoffUrl('manchester-doha', 'manchester', 'doha', NOW)!;
    const html = renderToStaticMarkup(createElement(TripComFlightLink, {
      href, event: 'tripcom_click', children: 'Check Doha flights',
    }));
    const disclosure = renderToStaticMarkup(createElement(TripComFlightDisclosure, { href }));
    expect(html).toContain(`href="${href}"`);
    expect(html).toContain('rel="nofollow noopener noreferrer"');
    expect(html).not.toContain('sponsored');
    expect(disclosure).toContain('does not earn commission from this link');
    expect(disclosure).not.toContain('Affiliate link');
    expect(getTripComFlightSearchNote(href, true)).toContain('not the fare shown here');
  });
});
