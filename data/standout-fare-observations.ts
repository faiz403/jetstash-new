/**
 * Append-only editorial receipts for the Standout Fares shelf. These single-date
 * offers can be outside the route catalogue, so they must never contribute to
 * Fare Signal coverage. Record the actual evidence tier; a published airline
 * fare is not a verified checkout total or guarantee.
 */
export type StandoutFareCabin = 'economy' | 'premium economy' | 'business' | 'first';

export interface StandoutFareObservation {
  id: string;
  origin: { name: string; iata: string; countryCode: 'GB' };
  destination: { name: string; iata: string; country: string };
  departureDate: string;
  returnDate?: string;
  departureTimeLocal?: string;
  airline: string;
  /** One entry per flight segment across the entire itinerary, in order. */
  segmentCabins: readonly [StandoutFareCabin, ...StandoutFareCabin[]];
  stops: string;
  baggage: { note: string; sourceUrl?: string };
  totalPence: number;
  checkedAt: string;
  reviewBy: string;
  source: { name: string; url: string; evidence: 'published-listing' | 'checkout-quote' };
  /** Only exact airport-pair handoffs checked on Trip.com. No tracking parameters. */
  tripComUrl: string;
}

const ryanairBasicBag = {
  note: 'One small underseat bag (40 × 30 × 20 cm). An overhead cabin bag or checked bag costs extra.',
  sourceUrl: 'https://help.ryanair.com/hc/en-gb/categories/12489112419089-Bag-Rules',
};

export const standoutFareObservations: readonly StandoutFareObservation[] = [
  {
    id: 'stn-poz-20261230-20261207',
    origin: { name: 'London Stansted', iata: 'STN', countryCode: 'GB' },
    destination: { name: 'Poznań', iata: 'POZ', country: 'Poland' },
    departureDate: '2026-12-30',
    departureTimeLocal: '15:30',
    airline: 'Ryanair',
    segmentCabins: ['economy'],
    stops: 'Nonstop',
    baggage: ryanairBasicBag,
    totalPence: 1394,
    checkedAt: '2026-12-07T11:00:00Z',
    reviewBy: '2026-12-09T11:00:00Z',
    source: {
      name: 'Ryanair',
      url: 'https://www.ryanair.com/gb/en/flights/flights-from-london-to-poznan',
      evidence: 'published-listing',
    },
    tripComUrl: 'https://uk.trip.com/flights/airport-stn-poz/',
  },
  {
    id: 'man-noc-20261229-20261207',
    origin: { name: 'Manchester', iata: 'MAN', countryCode: 'GB' },
    destination: { name: 'Knock', iata: 'NOC', country: 'Ireland' },
    departureDate: '2026-12-29',
    departureTimeLocal: '11:00',
    airline: 'Ryanair',
    segmentCabins: ['economy'],
    stops: 'Nonstop',
    baggage: ryanairBasicBag,
    totalPence: 1467,
    checkedAt: '2026-12-07T11:00:00Z',
    reviewBy: '2026-12-09T11:00:00Z',
    source: {
      name: 'Ryanair',
      url: 'https://www.ryanair.com/gb/en/flights/flights-from-manchester-to-knock',
      evidence: 'published-listing',
    },
    tripComUrl: 'https://uk.trip.com/flights/airport-man-noc/',
  },
];
