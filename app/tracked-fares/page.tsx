import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowUpRight } from 'lucide-react';
import { PageHero } from '@/components/sections/page-hero';
import { TrackedFaresExplorer } from '@/components/sections/tracked-fares-explorer';
import { buildTrackedFareAirportGroups, formatCoverageAsOf, getTrackedFareCoverage } from '@/lib/tracked-fare-groups';
import { routes } from '@/data/routes';
import { siteConfig } from '@/lib/site-config';

/**
 * Exhaustive Tracked Fares (PR #140) — the public, browsable answer to
 * "which routes does JetStash currently have a checked fare for?", the
 * question the Tracked Fares discoverability audit (16 August 2026) found
 * a visitor genuinely could not answer anywhere on the site. Deliberately
 * NOT derived from data/deals.ts: every entry here comes from a current,
 * publicly-safe Fare Signal (lib/tracked-fare-groups.ts), independent of
 * whether a curated card exists for the same route. Standout Fares preserves
 * that smaller selection separately from its short-lived UK fare finds.
 *
 * Pure ISR, matching /routes: entries regenerate as evidence changes.
 */
export const revalidate = 21600;

// Fare Answer Simplification (Astra product review, 10-11 Sept 2026): the
// title previously combined two internal-sounding names ("Tracked Fares" and
// "Fare Signal") in one browser-tab/SEO title, even though the page's own
// visible copy below never mentions "Fare Signal" at all -- the mismatch was
// the title teaching taxonomy the page itself doesn't. No page content,
// route/fare data or route logic changed.
export const metadata: Metadata = {
  title: 'Tracked Fares — Checked fares by UK airport',
  description:
    'Every route JetStash has a checked, dated fare for — grouped by UK departure airport. Independent of the curated Deals selection. Never a live price feed.',
  alternates: { canonical: `${siteConfig.url}/tracked-fares` },
};

export default function TrackedFaresPage() {
  const coverage = getTrackedFareCoverage(routes);
  const nowIso = coverage.asOfIso;
  const airportGroups = buildTrackedFareAirportGroups(routes, undefined, nowIso);
  const trackedRouteCount = coverage.trackedRoutes;
  const airportCount = airportGroups.length;

  return (
    <>
      <PageHero
        heroKey="deals"
        eyebrow="Tracked fares"
        title="Every route with a tracked fare"
        description={
          <>
            As of {formatCoverageAsOf(coverage.generatedAtIso)}, {trackedRouteCount} of our {routes.length} routes have a checked, dated fare from the last {coverage.freshDays} days — every one shown
            below, grouped by UK departure airport. This is the exhaustive list. Never a live price feed — always confirm the final price before booking.
          </>
        }
        stats={[
          { value: `${trackedRouteCount} of ${routes.length}`, label: `Routes with a tracked fare, as of ${formatCoverageAsOf(coverage.generatedAtIso)}` },
          { value: String(airportCount), label: 'UK airports represented' },
        ]}
      />

      <TrackedFaresExplorer airportGroups={airportGroups} nowIso={nowIso} />

      <section className="border-t border-ink-100 bg-sand-50 py-10 sm:py-12">
        <div className="mx-auto max-w-content px-5 sm:px-8">
          <p className="text-sm text-ink-600">
            Flexible about where you fly?{' '}
            <Link href="/standout-fares" className="font-semibold text-ink-900 underline decoration-brass-400 decoration-2 underline-offset-4 hover:text-terracotta-600">
              Browse Standout Fares
              <ArrowUpRight className="ml-1 inline h-3.5 w-3.5" aria-hidden="true" strokeWidth={2.25} />
            </Link>
            , including destinations outside our route guides and a curated selection of fare highlights.
          </p>
        </div>
      </section>
    </>
  );
}
