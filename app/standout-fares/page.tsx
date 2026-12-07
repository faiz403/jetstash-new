import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowUpRight } from 'lucide-react';
import { PageHero } from '@/components/sections/page-hero';
import { getStandoutFareCabin, getCurrentStandoutFares } from '@/lib/standout-fares';
import { DealsExplorer } from '@/components/sections/deals-explorer';
import { JsonLd, dealsListSchema } from '@/components/seo/json-ld';
import { deals as curatedRouteCards, formatChecked } from '@/data/deals';
import { fareObservations } from '@/data/fare-observations';
import { routes } from '@/data/routes';
import { formatCoverageAsOf, getTrackedFareCoverage } from '@/lib/tracked-fare-groups';
import { siteConfig } from '@/lib/site-config';

// Offers must disappear at their own review deadline without waiting for
// the route catalogue's six-hour ISR timer or another deployment.
export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Standout Fares | Flight finds from UK airports',
  description: 'A short list of unusually low fares from UK airports, including destinations outside our route guides. Exact dates and baggage details, with the source shown.',
  alternates: { canonical: `${siteConfig.url}/standout-fares` },
};

const priceFormat = new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' });
const dateFormat = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Europe/London' });

function dateLabel(value: string) {
  return dateFormat.format(new Date(value));
}

const filters = [
  { key: 'all', label: 'All cabins' },
  { key: 'economy', label: 'Economy' },
  { key: 'premium economy', label: 'Premium economy' },
  { key: 'business', label: 'Business' },
  { key: 'first', label: 'First' },
] as const;

const cabinNames = {
  economy: 'Economy',
  'premium economy': 'Premium economy',
  business: 'Business',
  first: 'First',
  mixed: 'Mixed cabins',
};

export default async function StandoutFaresPage({
  searchParams,
}: { searchParams: Promise<{ cabin?: string | string[] }> }) {
  const query = await searchParams;
  const selected = filters.find(({ key }) => key === query.cabin) ?? filters[0];
  const allDeals = getCurrentStandoutFares(new Date());
  const deals = selected.key === 'all' ? allDeals : allDeals.filter((deal) => getStandoutFareCabin(deal) === selected.key);

  const coverage = getTrackedFareCoverage(routes);
  const latestCheck = fareObservations.reduce(
    (max, observation) => observation.observedDate > max ? observation.observedDate : max,
    fareObservations[0].observedDate,
  );
  const airportCount = new Set(curatedRouteCards.map((card) => card.fromAirportSlug)).size;

  return (
    <>
      <JsonLd data={dealsListSchema(curatedRouteCards)} />
      <PageHero
        heroKey="deals"
        eyebrow="Low fares worth a look"
        title="Standout Fares"
        description="Hand-picked low fares from UK airports, including places outside our route guides. Each find shows the travel date and who listed the price. Prices are snapshots, not a live feed."
        size="compact"
      />
      <section aria-labelledby="standout-fares-latest" className="border-t border-ink-100 bg-sand-50 py-12 sm:py-16">
        <div className="mx-auto max-w-content px-5 sm:px-8">
          <h2 id="standout-fares-latest" className="font-display text-3xl text-ink-900">Latest finds</h2>
          <nav aria-label="Filter by cabin" className="mt-5 flex flex-wrap gap-2">
            {filters.map(({ key, label }) => (
              <Link key={key} href={key === 'all' ? '/standout-fares' : { pathname: '/standout-fares', query: { cabin: key } }}
                aria-current={key === selected.key ? 'page' : undefined}
                className={`inline-flex min-h-11 items-center rounded-full border px-4 text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-900 ${key === selected.key ? 'border-ink-900 bg-ink-900 text-white' : 'border-ink-200 bg-white text-ink-900 hover:bg-sand-100'}`}>
                {label}
              </Link>
            ))}
          </nav>
          {deals.length ? (
            <>
              <p className="mt-3 max-w-2xl text-sm leading-relaxed text-ink-700">
                These are cash fares for one adult, not points redemptions. Search the same dates, then confirm the current total and bag allowance.
                Trip.com is a separate seller and may show a different price.
              </p>
              <ul className="mt-7 grid gap-5 md:grid-cols-2">
                {deals.map((deal) => (
                  <li key={deal.id} className="flex h-full flex-col rounded-2xl border border-ink-100 bg-white p-6 sm:p-7">
                    <p className="text-xs font-semibold uppercase tracking-wide text-ink-600">{deal.destination.country}</p>
                    <h3 className="mt-1 font-display text-2xl text-ink-900">{deal.origin.name} to {deal.destination.name}</h3>
                    <p className="mt-1 text-sm text-ink-600">{deal.origin.iata} to {deal.destination.iata} · {deal.airline} · {deal.stops}</p>
                    <p className="mt-5 font-display text-4xl text-ink-900">{priceFormat.format(deal.totalPence / 100)}</p>
                    <p className="mt-1 text-sm font-semibold text-ink-700">{deal.returnDate ? 'Return' : 'One way'} · {cabinNames[getStandoutFareCabin(deal)]} · price when checked</p>
                    <dl className="mt-5 space-y-3 text-sm leading-relaxed text-ink-700">
                      {getStandoutFareCabin(deal) === 'mixed' && (
                        <div>
                          <dt className="font-semibold text-ink-900">Cabin by flight segment</dt>
                          <dd>{deal.segmentCabins.map((cabin, index) => `${index + 1}. ${cabinNames[cabin]}`).join(' · ')}</dd>
                        </div>
                      )}
                      <div>
                        <dt className="font-semibold text-ink-900">Travel date{deal.returnDate ? 's' : ''}</dt>
                        <dd>
                          <time dateTime={deal.departureDate}>{dateLabel(deal.departureDate)}</time>
                          {deal.departureTimeLocal && <> at {deal.departureTimeLocal} local time</>}
                          {deal.returnDate && <>; return <time dateTime={deal.returnDate}>{dateLabel(deal.returnDate)}</time></>}
                        </dd>
                      </div>
                      <div>
                        <dt className="font-semibold text-ink-900">Bags</dt>
                        <dd>
                          {deal.baggage.note}
                          {deal.baggage.sourceUrl && <> <a href={deal.baggage.sourceUrl} className="underline underline-offset-4">Baggage rules</a></>}
                        </dd>
                      </div>
                      <div>
                        <dt className="font-semibold text-ink-900">Fare evidence</dt>
                        <dd>
                          <a href={deal.source.url} className="underline underline-offset-4">
                            {deal.source.name} {deal.source.evidence === 'published-listing' ? 'fare listing' : 'fare quote'}
                          </a>
                          {' · checked '}<time dateTime={deal.checkedAt}>{dateLabel(deal.checkedAt)}</time>
                          {deal.source.evidence === 'published-listing' && '. Published fare, not confirmed at checkout.'}
                        </dd>
                      </div>
                    </dl>
                    <div className="mt-auto pt-6">
                      <a href={deal.tripComUrl}
                        className="inline-flex min-h-11 items-center gap-2 rounded-lg bg-ink-900 px-4 py-2 text-sm font-semibold text-white hover:bg-brass-700 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink-900 active:scale-[0.985]">
                        Compare on Trip.com <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
                      </a>
                    </div>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <div className="mt-5 max-w-2xl rounded-2xl border border-ink-100 bg-white p-6">
              <p className="font-semibold text-ink-900">{selected.key === 'all' ? 'No recent deals to show right now.' : `No current ${selected.key} deals verified.`}</p>
              <p className="mt-2 text-sm leading-relaxed text-ink-700">We take fares down when they need checking again. Nothing is carried over as a current deal.</p>
            </div>
          )}
          <p className="mt-8 text-sm leading-relaxed text-ink-700">
            Looking for a route we follow regularly?{' '}
            <Link href="/tracked-fares" className="font-semibold text-ink-900 underline decoration-brass-400 decoration-2 underline-offset-4 hover:text-terracotta-600">Browse Tracked Fares</Link>.
          </p>
        </div>
      </section>
      <DealsExplorer
        heading="Fare highlights on routes we track"
        methodology={<Link href="/about" className="font-semibold underline underline-offset-4">How we track fares</Link>}
        scopeNote={`Dated fare observations, not live prices, on ${coverage.trackedRoutes} of our ${coverage.totalRoutes} routes. Routes counted as of ${formatCoverageAsOf(coverage.generatedAtIso)}, using fares checked in the last ${coverage.freshDays} days. ${fareObservations.length} checks logged, ${airportCount} UK airports in the selection, most recent check ${formatChecked(latestCheck)}. Each fare is tied to its recorded date. These highlights and route search cards are separate from the short-lived finds above.`}
      />
    </>
  );
}
