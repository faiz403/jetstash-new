import { standoutFareObservations, type StandoutFareObservation, type StandoutFareCabin } from '@/data/standout-fare-observations';

const maxDisplayAgeMs = 48 * 60 * 60 * 1000;
const cabins: readonly StandoutFareCabin[] = ['economy', 'premium economy', 'business', 'first'];
const airportCode = /^[A-Z]{3}$/;
const isoDay = /^\d{4}-\d{2}-\d{2}$/;
const utcTime = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const ukDay = new Intl.DateTimeFormat('en-CA', {
  year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'Europe/London',
});

function isCalendarDay(s: string): boolean {
  if (!isoDay.test(s)) return false;
  const parsed = new Date(s);
  return !Number.isNaN(+parsed) && parsed.toISOString().slice(0, 10) === s;
}

function isUtcTime(s: string): boolean {
  if (!utcTime.test(s)) return false;
  const parsed = new Date(s);
  return !Number.isNaN(+parsed) && parsed.toISOString() === s.replace(/Z$/, '.000Z');
}

function isSafeSourceUrl(s: string): boolean {
  try {
    const url = new URL(s);
    return url.protocol === 'https:' && !url.username && !url.password;
  } catch {
    return false;
  }
}

export function isValidStandoutFare(deal: StandoutFareObservation): boolean {
  const origin = deal.origin.iata;
  const destination = deal.destination.iata;
  const exactHandoff = `https://uk.trip.com/flights/airport-${origin.toLowerCase()}-${destination.toLowerCase()}/`;
  if (deal.origin.countryCode !== 'GB' || !airportCode.test(origin) ||
    !airportCode.test(destination) || origin === destination || deal.tripComUrl !== exactHandoff ||
    !isSafeSourceUrl(deal.source.url) ||
    (deal.baggage.sourceUrl && !isSafeSourceUrl(deal.baggage.sourceUrl))) return false;

  if (deal.segmentCabins.length < (deal.returnDate ? 2 : 1) ||
    !deal.segmentCabins.every((cabin) => cabins.includes(cabin)) ||
    (deal.segmentCabins.some((cabin) => cabin !== 'economy') && deal.source.evidence !== 'checkout-quote')) return false;

  if (!Number.isSafeInteger(deal.totalPence) || deal.totalPence < 1 ||
    !isCalendarDay(deal.departureDate) ||
    (deal.returnDate && (!isCalendarDay(deal.returnDate) || deal.returnDate < deal.departureDate)) ||
    !isUtcTime(deal.checkedAt) || !isUtcTime(deal.reviewBy)) return false;

  const checkedAt = Date.parse(deal.checkedAt);
  const reviewBy = Date.parse(deal.reviewBy);
  return checkedAt < reviewBy && reviewBy - checkedAt <= maxDisplayAgeMs;
}

export function getStandoutFareCabin(deal: StandoutFareObservation): StandoutFareCabin | 'mixed' {
  return deal.segmentCabins.every((cabin) => cabin === deal.segmentCabins[0]) ? deal.segmentCabins[0] : 'mixed';
}

export function getCurrentStandoutFares(
  now: Date,
  observations: readonly StandoutFareObservation[] = standoutFareObservations,
): StandoutFareObservation[] {
  const instant = +now;
  if (!Number.isFinite(instant)) return [];
  const day = ukDay.formatToParts(now);
  const londonDate = ['year', 'month', 'day']
    .map((part) => day.find(({ type }) => type === part)?.value)
    .join('-');
  const latest = new Map<string, StandoutFareObservation>();
  const receiptKey = (deal: StandoutFareObservation) => [
    deal.origin.iata, deal.destination.iata, deal.departureDate, deal.returnDate ?? '',
    deal.airline, deal.departureTimeLocal ?? '', deal.segmentCabins.join(','),
  ].join('|');

  // Deduplicate observations before deciding which to render: never fall back
  // to an older, cheaper observation if a newer recheck is expired.
  for (const deal of observations) {
    if (!isValidStandoutFare(deal) || Date.parse(deal.checkedAt) > instant) continue;
    const key = receiptKey(deal);
    const previous = latest.get(key);
    if (!previous || previous.checkedAt < deal.checkedAt) latest.set(key, deal);
  }
  return [...latest.values()]
    .filter((deal) => deal.departureDate > londonDate && Date.parse(deal.reviewBy) > instant)
    .sort((a, b) => a.totalPence - b.totalPence || a.departureDate.localeCompare(b.departureDate) || a.id.localeCompare(b.id));
}
