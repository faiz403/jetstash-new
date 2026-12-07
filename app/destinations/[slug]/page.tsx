import { IndiaEntryGuidance } from '@/components/travel-ready/india-entry-guidance';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import Link from 'next/link';
import { FileCheck, ArrowUpRight } from 'lucide-react';
import { destinations, getDestinationBySlug } from '@/data/destinations';
import { getDealsByDestination } from '@/data/deals';
import { getRoutesByDestination } from '@/data/routes';
import { hasAnyObservationAmongRoutes } from '@/data/fare-observations';
import { hasCurrentFareSignalAmongRoutes } from '@/lib/fare-signal';
import { getTipsForScope } from '@/data/traveller-tips';
import { getVisaLinkForCountry } from '@/lib/visa-links';
import { TRAVEL_READY_SUPPORTED_COUNTRIES } from '@/lib/travel-ready-check';
import { DealCard } from '@/components/ui/deal-card';
import { NoFareFallback } from '@/components/ui/no-fare-fallback';
import { Badge } from '@/components/ui/badge';
import { LinkButton } from '@/components/ui/button';
import { BookingMomentStrip } from '@/components/sections/booking-moment-strip';
import { computeBookBySnapshotsForDestination } from '@/lib/booking-intelligence';
import { FamilyVisitBlock } from '@/components/sections/family-visit-block';
import { TravellerTipList } from '@/components/route/traveller-tip-list';
import { siteConfig } from '@/lib/site-config';
import { DestinationVisual } from '@/components/ui/destination-visual';
import { HeroBackdrop } from '@/components/ui/hero-backdrop';
import { JsonLd, breadcrumbSchema } from '@/components/seo/json-ld';
import { DestinationFlightGuides } from '@/components/destination/destination-flight-guides';
import { HolidayIntelligence } from '@/components/destination/holiday-intelligence';
import { hasHolidayIntelligence } from '@/lib/holiday-intelligence';
import { ScrollContinuationCue } from '@/components/ui/scroll-continuation-cue';

// Pure ISR, matching the route detail pages — this page renders DealCard and
// Book-By snapshots (computeBookBySnapshotsForDestination), both of which
// must regenerate without a deploy once a ledger event's effective date
// passes.
export const revalidate = 21600;

export async function generateStaticParams() {
  return destinations.map((d) => ({ slug: d.slug }));
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }): Promise<Metadata> {
  const { slug } = await params;
  const dest = getDestinationBySlug(slug);
  if (!dest) return {};
  return {
    title: `Flights to ${dest.city}, ${dest.country} from the UK`,
    description: `${dest.tagline}. Flight times, visa requirements and tracked fares for UK travellers to ${dest.city}.`,
    alternates: { canonical: `${siteConfig.url}/destinations/${dest.slug}` },
  };
}

export default async function DestinationPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const dest = getDestinationBySlug(slug);
  if (!dest) {
    notFound();
    return null;
  }

  const dealsHere = getDealsByDestination(dest.slug);
  // Fare fallback truth fix (August 2026): zero curated Deals for this
  // destination must never be presented as zero tracked fares — see
  // hasCurrentFareSignalAmongRoutes's own doc comment.
  const nowIsoForFareCheck = new Date().toISOString().slice(0, 10);
  const destinationRouteSlugs = getRoutesByDestination(dest.slug).map((r) => r.slug);
  const destinationHasFareSignalElsewhere = hasCurrentFareSignalAmongRoutes(destinationRouteSlugs, nowIsoForFareCheck);
  const destinationHasCheckedFaresBefore = hasAnyObservationAmongRoutes(destinationRouteSlugs);
  const travellerTips = getTipsForScope({ destinationSlug: dest.slug });
  const visaLink = getVisaLinkForCountry(dest.country);
  // Book-By intelligence strip — renders only for destinations served by a
  // V1 priority route (lib/booking-intelligence.ts). Absolute dates only.
  const bookBySnapshots = computeBookBySnapshotsForDestination(dest.slug, new Date());
  // Gates the scroll-continuation cue below: only render it when something
  // genuinely useful actually follows the first/About section — never a
  // "scroll down" promise pointing at just an empty no-fare fallback.
  const hasContentBelowAboutSection = Boolean(dest.familyVisitContent) || travellerTips.length > 0 || dealsHere.length > 0;

  return (
    <>
      <JsonLd
        data={breadcrumbSchema([
          { name: 'Home', href: '/' },
          { name: 'Destinations', href: '/destinations' },
          { name: dest.city, href: `/destinations/${dest.slug}` },
        ])}
      />
      <section className="relative overflow-hidden bg-ink-900 py-8 sm:py-20">
        <HeroBackdrop />
        <div className="relative mx-auto max-w-content px-5 sm:px-8">
          <nav aria-label="Breadcrumb" className="mb-5 flex items-center gap-1.5 text-xs text-ink-300">
            <Link href="/" className="hover:text-brass-300">Home</Link>
            <span>/</span>
            <Link href="/destinations" className="hover:text-brass-300">Destinations</Link>
            <span>/</span>
            <span className="text-ink-200">{dest.city}</span>
          </nav>
          <div className="grid gap-8 lg:grid-cols-[1.2fr_1fr] lg:items-center">
            <div>
              <div className="stagger-in stagger-1 animate-fade-up">
                <Badge variant="dark">{dest.country}</Badge>
              </div>
              <h1 className="stagger-in stagger-2 mt-4 animate-fade-up font-display text-4xl tracking-tight text-sand-50 sm:text-5xl">{dest.city}</h1>
              <p className="stagger-in stagger-3 mt-3 max-w-xl animate-fade-up text-lg leading-relaxed text-ink-300">{dest.tagline}</p>
              <div className="stagger-in stagger-4 mt-6 flex animate-fade-up flex-wrap gap-2">
                {dest.bestFor.map((tag) => (
                  <Badge key={tag} variant="dark">{tag}</Badge>
                ))}
              </div>
            </div>
            {/* Consumer clarity pass (3 Oct 2026): decorative, so it steps aside on phones where the flights block is the job. */}
            <div className="stagger-in stagger-3 relative hidden aspect-[4/3] animate-fade-up overflow-hidden rounded-md border border-white/10 sm:block">
              <DestinationVisual
                slug={dest.slug}
                label={dest.city}
                sublabel={dest.country}
                sizes="(max-width: 1024px) 100vw, 40vw"
              />
            </div>
          </div>
        </div>
      </section>

      {bookBySnapshots.length > 0 && (
        <section className="bg-white pt-10 sm:pt-12">
          <div className="mx-auto max-w-content px-5 sm:px-8">
            <BookingMomentStrip snapshots={bookBySnapshots} />
          </div>
        </section>
      )}

      <section className="bg-white py-16 sm:py-20">
        <div className="mx-auto max-w-content px-5 sm:px-8">
          <div className="grid gap-10 lg:grid-cols-[1.3fr_0.7fr]">
            <div>
              {/* Consumer clarity pass (3 Oct 2026): "how do I get there from the UK?" is what a destination page
                  is for, so the flights block leads and the descriptive "About" copy follows it. */}
              {dest.slug === 'doha' && (
                <section aria-labelledby="doha-journey-title" className="mb-8 scroll-mt-24 rounded-md border border-ink-100 bg-sand-50 p-5 sm:p-6" id="doha-journey-example">
                  <p className="text-xs font-semibold uppercase tracking-wide text-terracotta-600">A journey example</p>
                  <h2 id="doha-journey-title" className="mt-2 font-display text-2xl text-ink-900">Could you fit a Doha stopover into your trip?</h2>
                  <p className="mt-3 text-sm leading-relaxed text-ink-600">
                    Follow a dated Manchester to Mumbai example via Doha. Check the route and your documents, then see how much time you could actually spend in the city before returning to the airport.
                  </p>
                  <ol className="mt-4 grid gap-2 sm:grid-cols-3">
                    <li><LinkButton href="/routes/manchester-doha" variant="dark" className="h-auto min-h-11 w-full whitespace-normal px-3 py-2 text-center text-sm">1. Check the flight</LinkButton></li>
                    <li><LinkButton href="/travel-ready-check?destination=doha" variant="ghost" className="h-auto min-h-11 w-full whitespace-normal border border-ink-200 px-3 py-2 text-center text-sm">2. Check your documents</LinkButton></li>
                    <li><LinkButton href="/arrive-by?departure=MAN&arrival=DOH#doha-arrive-by-example" variant="ghost" className="h-auto min-h-11 w-full whitespace-normal border border-ink-200 px-3 py-2 text-center text-sm">3. See the full stopover</LinkButton></li>
                  </ol>
                </section>
              )}

              <DestinationFlightGuides destination={dest} nowIso={nowIsoForFareCheck} />

              <h2 className="mt-10 font-display text-2xl text-ink-900">About {dest.city}</h2>
              <p className="mt-4 leading-relaxed text-ink-600">{dest.description}</p>
              {hasHolidayIntelligence(dest.slug) && <HolidayIntelligence destination={dest} nowIso={new Date().toISOString().slice(0, 10)} />}
            </div>

            <div className="rounded-md border border-ink-100 bg-sand-50 p-7">
              <div className="flex items-center gap-2">
                <FileCheck className="h-5 w-5 text-terracotta-600" strokeWidth={2} />
                <h3 className="font-display text-lg text-ink-900">Visa & entry</h3>
              </div>
              <p className="mt-3 text-sm leading-relaxed text-ink-600">{dest.visaNote}</p>
              {dest.country === 'India' && <IndiaEntryGuidance />}
              {visaLink && (
                <div className="mt-5">
                  <a
                    href={visaLink.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={`${visaLink.buttonLabel} — ${visaLink.sourceName} (opens in a new tab)`}
                    className="inline-flex items-center gap-1.5 rounded-sm bg-ink-900 px-4 py-2.5 text-sm font-semibold text-sand-50 transition-colors hover:bg-brass-700"
                  >
                    {visaLink.buttonLabel}
                    <ArrowUpRight className="h-4 w-4" strokeWidth={2.25} />
                  </a>
                  <p className="mt-2 text-[11px] text-ink-400">{visaLink.sourceName} · opens in a new tab</p>
                </div>
              )}
              {TRAVEL_READY_SUPPORTED_COUNTRIES.includes(dest.country) && (
                <div className="mt-5 border-t border-ink-200 pt-5">
                  <p className="text-sm leading-relaxed text-ink-600">
                    Want a private check against your own passport and travel dates?
                  </p>
                  <LinkButton href={`/travel-ready-check?destination=${dest.slug}`} variant="ghost" size="sm" className="mt-3">
                    Check your travel readiness
                  </LinkButton>
                </div>
              )}
              <p className="mt-4 text-xs text-ink-400">
                Visa requirements can vary depending on your nationality. Always check the latest official guidance
                before travelling.
              </p>
            </div>
          </div>

          {hasContentBelowAboutSection && <ScrollContinuationCue />}
        </div>
      </section>

      {dest.familyVisitContent && (
        <FamilyVisitBlock content={dest.familyVisitContent} city={dest.city} country={dest.country} destinationSlug={dest.slug} />
      )}

      {travellerTips.length > 0 && (
        <section className="bg-white py-16 sm:py-20">
          <div className="mx-auto max-w-content px-5 sm:px-8">
            <h2 className="font-display text-2xl text-ink-900 sm:text-3xl">Traveller tips for {dest.city}</h2>
            <div className="mt-8">
              <TravellerTipList tips={travellerTips} />
            </div>
          </div>
        </section>
      )}

      <section className={dest.slug === 'doha' ? 'bg-sand-50 py-8 sm:py-12' : 'bg-sand-50 py-16 sm:py-20'}>
        <div className="mx-auto max-w-content px-5 sm:px-8">
          {dest.slug === 'doha' ? (
            <details className="rounded-md border border-ink-200 bg-white p-4 sm:p-6">
              <summary className="cursor-pointer font-semibold text-ink-900">More Doha fare searches by cabin</summary>
              <DestinationFareCards city={dest.city} deals={dealsHere} hasFareSignalElsewhere={destinationHasFareSignalElsewhere} hasCheckedFaresBefore={destinationHasCheckedFaresBefore} />
            </details>
          ) : (
            <>
              <h2 className="font-display text-2xl text-ink-900 sm:text-3xl">Fares we're tracking to {dest.city}</h2>
              <DestinationFareCards city={dest.city} deals={dealsHere} hasFareSignalElsewhere={destinationHasFareSignalElsewhere} hasCheckedFaresBefore={destinationHasCheckedFaresBefore} />
            </>
          )}
        </div>
      </section>
    </>
  );
}

function DestinationFareCards({ city, deals, hasFareSignalElsewhere, hasCheckedFaresBefore }: {
  city: string;
  deals: ReturnType<typeof getDealsByDestination>;
  hasFareSignalElsewhere: boolean;
  hasCheckedFaresBefore: boolean;
}) {
  return deals.length > 0 ? (
    <div className="mt-8 grid min-w-0 gap-5 sm:grid-cols-2 lg:grid-cols-3">
      {deals.map((deal) => <DealCard key={deal.id} deal={deal} />)}
    </div>
  ) : (
    <div className="mt-8">
      <NoFareFallback cityLabel={city} hasFareSignalElsewhere={hasFareSignalElsewhere} hasCheckedFaresBefore={hasCheckedFaresBefore} />
    </div>
  );
}
