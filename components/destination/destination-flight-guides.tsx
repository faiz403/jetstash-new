import Link from 'next/link';
import { ArrowUpRight, Plane } from 'lucide-react';
import type { Destination } from '@/data/destinations';
import { hasAnyObservationAmongRoutes } from '@/data/fare-observations';
import { airportShortName, getFareCardEmptyStateLabel } from '@/lib/route-card-fare';
import { RouteCardFare } from '@/components/route/route-card-fare';
import { getDestinationFlightGuideEntries, type DestinationFlightGuideEntry } from '@/lib/destination-flight-guides';
import { getCustomerTripComDestinationHandoffUrl, getTripComFlightLinkRel, getTripComSearchCtaLabel, getTripComFlightSearchNote } from '@/lib/booking-providers';
import { TripComFlightDisclosure } from '@/components/ui/tripcom-flight-link';
import { formatRouteStatusDate } from '@/lib/route-status-copy';

// B1 route re-verification (19 Oct 2026): 'connecting' was always labelled
// "Connecting route verified", even for a lapsed or never-verified record.
// It now follows the same shared evidence reading as the homepage atlas:
// verified only while the record is current; a lapsed record says when it
// was last confirmed. 'direct' and 'unspecified' are only reachable with
// current evidence (getDisplayDirectness), and an ended direct service is
// named as such so it is never read as operating.
export function routeStatusLabel(entry: Pick<DestinationFlightGuideEntry, 'routeStatus' | 'verificationEvidence'>): string {
  switch (entry.routeStatus) {
    case 'direct':
      return 'Direct service verified';
    case 'unspecified':
      return 'Current service confirmed';
    case 'connecting': {
      const evidence = entry.verificationEvidence;
      if (evidence?.state === 'current') return 'Connecting route verified';
      if (evidence?.state === 'historical') return `Connecting route · last confirmed ${formatRouteStatusDate(evidence.lastConfirmedDate)}`;
      return 'Connecting route';
    }
    case 'service-ended':
      return 'Direct service ended';
    case 'unverified':
      return 'Route verification pending';
    default:
      return 'Route guide not yet available';
  }
}

interface DestinationFlightGuidesProps {
  destination: Destination;
  nowIso: string;
}

export function DestinationFlightGuides({ destination, nowIso }: DestinationFlightGuidesProps) {
  const entries = getDestinationFlightGuideEntries(destination, nowIso);
  const guides = entries.filter((entry) => entry.href);
  const unavailable = entries.filter((entry) => !entry.href);
  const handoffs = unavailable
    .map((entry) => ({ entry, href: getCustomerTripComDestinationHandoffUrl(entry.airport.slug, destination.slug) }))
    .filter((item): item is { entry: DestinationFlightGuideEntry; href: string } => item.href !== null);
  const blocked = unavailable.filter((entry) => !getCustomerTripComDestinationHandoffUrl(entry.airport.slug, destination.slug));

  return (
    <section aria-labelledby="destination-flight-guides-heading">
      <h3 id="destination-flight-guides-heading" className="font-display text-xl text-ink-900">
        Flights to {destination.city} from the UK
      </h3>

      {guides.length > 0 ? (
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          {guides.map((entry) => (
            <article key={entry.airport.slug} className="rounded-sm border border-ink-100 p-4">
              {/* Consumer clarity pass (3 Oct 2026): exact airport name (Heathrow and Gatwick are both
                  "London"), then the route status, then the fare in a fixed hierarchy: the fare, who
                  flies it and how many stops, the checked date, any material warning. The internal
                  research label moved behind "Details". */}
              <h4 className="text-sm font-semibold text-ink-900">
                {airportShortName(entry.airport.name)} → {destination.city}
              </h4>
              <p className="mt-0.5 text-xs text-ink-500">{routeStatusLabel(entry)}</p>
              <div className="mt-3">
                {entry.fareSignal?.observation && (entry.fareSignal.state === 'current' || entry.fareSignal.state === 'recent') ? (
                  <RouteCardFare
                    observation={entry.fareSignal.observation}
                    state={entry.fareSignal.state}
                    lowerSelfTransfer={entry.fareSignal.lowerSelfTransfer ?? null}
                    nowIso={nowIso}
                  />
                ) : (
                  <p className="text-sm text-ink-600">
                    {getFareCardEmptyStateLabel(entry.routeSlug !== null && hasAnyObservationAmongRoutes([entry.routeSlug]))}
                  </p>
                )}
              </div>
              <Link
                href={entry.href!}
                className="mt-4 inline-flex items-center gap-1 text-sm font-semibold text-brass-700 transition-colors hover:text-brass-800"
              >
                View flight details
                <ArrowUpRight className="h-4 w-4" strokeWidth={2.25} />
              </Link>
              {entry.intelligence && (
                <details className="mt-3 text-xs text-ink-500">
                  <summary className="cursor-pointer font-medium text-ink-600">Details</summary>
                  <p className="mt-1.5 flex items-center gap-1.5">
                    <span className={`inline-block h-1.5 w-1.5 shrink-0 rounded-full ${entry.intelligence.dotClassName}`} aria-hidden="true" />
                    {entry.intelligence.label}
                  </p>
                </details>
              )}
            </article>
          ))}
        </div>
      ) : (
        <p className="mt-4 text-sm leading-relaxed text-ink-600">
          JetStash has not published a route guide for flights to {destination.city} yet.
        </p>
      )}

      {handoffs.length > 0 && (
        <div className="mt-4 grid gap-3 sm:grid-cols-2" aria-label={`Current flight options to ${destination.city}`}>
          {handoffs.map(({ entry, href }) => (
            <article key={entry.airport.slug} className="rounded-sm border border-ink-100 bg-sand-50 p-4">
              <div className="flex items-start gap-2">
                <Plane className="mt-0.5 h-4 w-4 shrink-0 text-ink-400" strokeWidth={2} />
                <div>
                  <h4 className="text-sm font-semibold text-ink-800">
                    {entry.airport.name} → {destination.city}
                  </h4>
                  <p className="mt-1 text-xs leading-relaxed text-ink-500">No exact JetStash route guide published yet.</p>
                </div>
              </div>
              <a
                href={href}
                target="_blank"
                rel={getTripComFlightLinkRel(href)}
                className="mt-4 inline-flex items-center gap-1.5 rounded-sm bg-ink-900 px-4 py-2.5 text-sm font-semibold text-sand-50 transition-colors hover:bg-brass-700"
              >
                {getTripComSearchCtaLabel(undefined, { origin: entry.airport.city, destination: destination.city })}
                <ArrowUpRight className="h-4 w-4" strokeWidth={2.25} />
              </a>
              <TripComFlightDisclosure href={href} className="mt-2 text-ink-500">
                Check the itinerary, dates and booking terms before paying.
              </TripComFlightDisclosure>
              <p className="mt-1.5 text-xs text-ink-500">{getTripComFlightSearchNote(href, false)}</p>
            </article>
          ))}
        </div>
      )}

      {blocked.length > 0 && (
        <div className="mt-4 rounded-sm border border-ink-100 bg-sand-50 p-4">
          <p className="text-sm font-medium text-ink-700">Route guide coverage is still being expanded</p>
          <p className="mt-1 text-sm leading-relaxed text-ink-600">
            {handoffs.length > 0
              ? 'We have not yet published destination-specific flight details or an exact partner handoff for:'
              : 'We have not yet published destination-specific flight details for:'}
          </p>
          <ul className="mt-3 flex flex-wrap gap-2" aria-label={`Airports without a ${destination.city} route guide yet`}>
            {blocked.map((entry) => (
              <li key={entry.airport.slug} className="rounded-full border border-ink-200 px-3 py-1 text-xs text-ink-600">
                {entry.airport.name} ({entry.airport.code})
              </li>
            ))}
          </ul>
        </div>
      )}

      <p className="mt-3 text-sm text-ink-500">
        Service and fare information is specific to each airport-to-destination route and is shown only where JetStash has evidence.
      </p>
    </section>
  );
}
