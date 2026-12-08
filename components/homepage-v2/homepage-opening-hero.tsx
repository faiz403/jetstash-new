import Link from 'next/link';
import { ArrowUpRight } from 'lucide-react';
import { PageHero } from '@/components/sections/page-hero';
import { JourneyCheckForm, type JourneyCheckData } from '@/components/homepage-v2/journey-check-form';
import { DestinationVisual } from '@/components/ui/destination-visual';
import { calculateDohaStopover, dohaDuration, dohaStopoverCase } from '@/data/doha-stopover-case';

const SHORT_VIEWPORT_HERO_PADDING = '[@media(max-height:800px)]:py-8';
const AUDIENCE_LINE = 'For UK travellers flying to Pakistan, India and the Gulf.';
const HERO_DESCRIPTION =
  'See dated fares, route changes and travel requirements before you book. Then check the price with a booking provider.';

export function HomepageOpeningHero({ journeyCheck }: { journeyCheck: JourneyCheckData }) {
  const { outbound, onward } = dohaStopoverCase;
  const scheduledLayover = dohaDuration(onward.dohaDeparture - outbound.dohaArrival);
  const timeInDoha = dohaDuration(calculateDohaStopover(0).cityTime);

  return (
    <PageHero
      eyebrow={
        <span>
          Before you book a flight<span className="hidden sm:inline"> to Pakistan, India or the Gulf</span>
        </span>
      }
      title={<span className="font-sans">Check the journey behind the fare.</span>}
      heroKey="routes"
      heroOverlay="directional"
      size="compact"
      className={SHORT_VIEWPORT_HERO_PADDING}
      immediate
    >
      <div className="grid gap-7 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)] lg:gap-10">
        <div className="flex min-w-0 flex-col gap-4">
          <div id="your-journey" className="order-1 -mt-2 scroll-mt-24 sm:order-2 sm:mt-0">
            <div className="light-surface rounded-lg border border-sand-200 bg-sand-50 px-5 pb-5 pt-3 shadow-xl sm:p-6">
              <p className="mb-1 text-xs font-semibold uppercase tracking-widest text-brass-800 sm:mb-3">Check your journey</p>
              <JourneyCheckForm origins={journeyCheck.origins} destinations={journeyCheck.destinations} routeIndex={journeyCheck.routeIndex} />
            </div>
          </div>

          <div className="order-2 max-w-xl sm:order-1">
            <p className="mb-1 text-base font-semibold text-sand-100 sm:hidden">{AUDIENCE_LINE}</p>
            <p className="text-base leading-relaxed text-ink-200 sm:text-lg">{HERO_DESCRIPTION}</p>
          </div>

          <div className="order-3 flex flex-col gap-1">
            <p className="text-sm text-ink-200 sm:text-xs sm:text-ink-300">
              Checked against airline and official sources. Booking links come last.
            </p>
            <Link
              href="#route-atlas"
              className="inline-flex min-h-11 w-fit items-center gap-1.5 rounded-sm text-sm font-semibold text-brass-300 underline decoration-brass-300/40 underline-offset-4 hover:text-brass-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-brass-300"
            >
              Explore the Route Atlas
              <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
            </Link>
          </div>
        </div>

        <aside aria-labelledby="homepage-doha" className="w-full max-w-2xl self-start overflow-hidden rounded-lg border border-white/15 bg-ink-950 shadow-xl">
          <DestinationVisual
            slug="doha"
            className="aspect-[5/2] !h-auto border-b border-white/10"
            sizes="(max-width: 639px) calc(100vw - 40px), (max-width: 1023px) 672px, 460px"
          />
          <div className="p-5 sm:p-6">
            <p className="text-[11px] font-semibold uppercase tracking-widest text-brass-300">Worked journey example</p>
            <h2 id="homepage-doha" className="mt-1.5 font-display text-2xl leading-tight text-sand-50">A stopover in Doha</h2>
            <p className="mt-2 text-sm text-ink-200">Manchester to Mumbai via Doha</p>

            <dl className="mt-4 grid grid-cols-2 gap-3 border-y border-white/15 py-3">
              <div>
                <dt className="text-xs leading-snug text-ink-200">Scheduled layover</dt>
                <dd className="mt-1 font-display text-2xl leading-none text-sand-50">{scheduledLayover}</dd>
              </div>
              <div className="border-l border-white/15 pl-3">
                <dt className="text-xs leading-snug text-ink-200">City time (est.)</dt>
                <dd className="mt-1 font-display text-2xl leading-none text-brass-300">{timeInDoha}</dd>
              </div>
            </dl>

            <Link
              href="/arrive-by?departure=MAN&arrival=DOH#doha-arrive-by-example"
              className="mt-2 inline-flex min-h-11 items-center gap-1.5 rounded-sm text-sm font-semibold text-brass-300 underline decoration-brass-300/40 underline-offset-4 hover:text-brass-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-brass-300"
            >
              See the Doha stopover plan
              <ArrowUpRight className="h-4 w-4 shrink-0" aria-hidden="true" />
            </Link>
          </div>
        </aside>
      </div>
    </PageHero>
  );
}
