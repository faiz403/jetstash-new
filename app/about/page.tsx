import type { Metadata } from 'next';
import Link from 'next/link';
import { CalendarCheck, ShieldCheck, Route, Scale, Ban, Mail } from 'lucide-react';
import { LinkButton } from '@/components/ui/button';
import { PageHero } from '@/components/sections/page-hero';
import { siteConfig } from '@/lib/site-config';

export const metadata: Metadata = {
  // Root layout's title template already appends " | JetStash" — no manual suffix here.
  title: 'How We Work',
  // Metadata audit (Aug 2026): trimmed from 205 characters.
  description:
    'JetStash is a UK travel intelligence platform for international journeys, with specialist depth in South Asia and the Gulf. Read our editorial standards.',
  alternates: { canonical: `${siteConfig.url}/about` },
};

const standards = [
  {
    icon: CalendarCheck,
    title: 'Every fare has a recorded check date',
    body: 'A JetStash price is a dated fare observation, never a live quote. Where the same route and cabin have been checked more than once, we show the range in the archive. Where no fare is available to show, we give route and booking information with a link to check live prices yourself.',
  },
  {
    icon: Route,
    title: 'A route only says "Direct" once we\'ve checked, and we say when we haven\'t yet',
    body: 'A route page only claims direct service once that\'s been checked against a real airline schedule, with a source and date on record — never assumed from marketing material. Where we haven\'t completed that check yet, the page says "verification pending" rather than presenting an unconfirmed claim as settled. Where sources conflict, we model the route the conservative way and say so. When an airline withdraws a direct service, the route page says that too, with the date.',
  },
  {
    icon: ShieldCheck,
    title: 'No invented urgency, statistics or reviews',
    body: 'You will not find countdown timers, "2 seats left at this price", fabricated testimonials or made-up savings percentages anywhere on JetStash. If we can\'t trace a claim to something real, it doesn\'t ship.',
  },
  {
    icon: Ban,
    title: 'We\'d rather be limited than wrong',
    body: 'JetStash now publishes checked hotel and location intelligence for a limited set of destinations. Car hire, airport lounges and parking are not covered. We add a category only when it can be supported with specific, checked context rather than generic placeholders.',
  },
  {
    icon: Scale,
    title: 'How we make money, plainly',
    body: 'JetStash may receive a commission on eligible purchases through links marked as affiliate links. The ordinary Trip.com flight links are not commission links. Affiliate status never changes which routes we cover or what we say about them. The full detail is on our affiliate disclosure page.',
  },
];

export default function AboutPage() {
  return (
    <>
      <PageHero
        heroKey="about"
        eyebrow="About JetStash"
        title="The journeys people make deserve more than a footnote."
        description="JetStash was built because journeys to South Asia, the Gulf and Saudi Arabia were too often treated as an edge case. We apply that same standard of care wherever we publish travel intelligence."
      />

      <section aria-labelledby="about-qatar" className="bg-sand-50 py-12 sm:py-16">
        <div className="mx-auto max-w-content px-5 sm:px-8">
          <p className="text-xs font-semibold uppercase tracking-wide text-terracotta-600">Proposed pilot · not yet operating</p>
          <h2 id="about-qatar" className="mt-2 font-display text-2xl text-ink-900 sm:text-3xl">Can more UK travellers turn a Doha connection into a stay?</h2>
          <p className="mt-3 max-w-3xl leading-relaxed text-ink-600">
            A cheap flight doesn&apos;t tell you whether you can clear the airport, reach a hotel and get back in time for your next flight. We would start with a 90 day pilot for UK travellers considering a Doha stopover, beginning with Manchester and Heathrow.
          </p>
          <dl className="mt-6 grid gap-5 sm:grid-cols-3">
            <div className="rounded-md border border-ink-100 bg-white p-5">
              <dt className="font-semibold text-ink-900">What exists today</dt>
              <dd className="mt-2 text-sm leading-relaxed text-ink-600">Dated flight evidence, entry guidance for British passport holders and an Arrive By beta for supported journeys. JetStash does not sell flights or hotels directly.</dd>
            </div>
            <div className="rounded-md border border-ink-100 bg-white p-5">
              <dt className="font-semibold text-ink-900">What we would test in Qatar</dt>
              <dd className="mt-2 text-sm leading-relaxed text-ink-600">Work with a prospective local tourism partner to check airport pickup, hotel arrival and return to the airport, then test whether the guidance makes a stopover easier to plan. No partner is confirmed.</dd>
            </div>
            <div className="rounded-md border border-ink-100 bg-white p-5">
              <dt className="font-semibold text-ink-900">How we would measure it</dt>
              <dd className="mt-2 text-sm leading-relaxed text-ink-600">Count how many participants finish the planning checks and open a booking provider, then ask whether they would choose to stay in Doha. A provider click is not a booking.</dd>
            </div>
          </dl>
          <LinkButton href="/destinations/doha#doha-journey-example" variant="dark" size="md" className="mt-6 h-auto min-h-11 whitespace-normal py-2 text-center">See the Doha journey example</LinkButton>
        </div>
      </section>

      <section className="bg-white py-16 sm:py-20">
        <div className="mx-auto max-w-content px-5 sm:px-8">
          <span className="text-xs font-semibold uppercase tracking-wide text-terracotta-600">Editorial standards</span>
          <h2 className="mt-2 max-w-2xl font-display text-3xl text-ink-900 sm:text-4xl">
            Honesty is the product
          </h2>
          <p className="mt-3 max-w-xl text-ink-500">
            Travel pricing is full of manufactured urgency and unverifiable claims. Our bet is the opposite:
            that being conservative and traceable, every time, is worth more to you than looking impressive.
            These are the rules the site is built on.
          </p>

          <div className="mt-10 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {standards.map((s) => (
              <div key={s.title} className="rounded-md border border-ink-100 bg-sand-50 p-6">
                <div className="flex h-10 w-10 items-center justify-center rounded-sm bg-white text-brass-600 shadow-card">
                  <s.icon className="h-5 w-5" strokeWidth={2} />
                </div>
                <h3 className="mt-4 font-display text-lg leading-snug text-ink-900">{s.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-ink-500">{s.body}</p>
              </div>
            ))}
            <div className="flex flex-col justify-between rounded-md border border-ink-100 bg-ink-900 p-6">
              <div>
                <div className="flex h-10 w-10 items-center justify-center rounded-sm bg-white/10 text-brass-300">
                  <Mail className="h-5 w-5" strokeWidth={2} />
                </div>
                <h3 className="mt-4 font-display text-lg leading-snug text-sand-50">Spotted something wrong?</h3>
                <p className="mt-2 text-sm leading-relaxed text-ink-300">
                  If a fare, schedule or claim on this site doesn&apos;t hold up, we want to know. Corrections make
                  the site better for everyone.
                </p>
                <p className="mt-2 text-sm leading-relaxed text-ink-300">
                  Or email{' '}
                  <a href="mailto:support@jetstash.co.uk" className="text-brass-300 underline hover:text-brass-200">
                    support@jetstash.co.uk
                  </a>{' '}
                  directly.
                </p>
              </div>
              <LinkButton href="/contact" size="sm" className="mt-5 self-start">
                Tell us
              </LinkButton>
            </div>
          </div>
        </div>
      </section>

      <section className="bg-sand-50 py-16 sm:py-20">
        <div className="mx-auto max-w-content px-5 sm:px-8">
          <div className="grid gap-10 lg:grid-cols-2">
            <div>
              <h2 className="font-display text-2xl text-ink-900 sm:text-3xl">How the site is organised</h2>
              <div className="mt-5 flex flex-col gap-4 text-ink-600">
                <p className="leading-relaxed">
                  JetStash is organised around how people actually travel on these routes, family visits, Umrah,
                  business trips, holidays, rather than generic destination pages. Every airport-to-destination
                  pairing gets its own guide. We show booking timing, peak-period notes and fare history where the
                  evidence supports them.
                </p>
                <p className="leading-relaxed">
                  The longer we track a route, the more useful its guide becomes. That&apos;s the whole model: depth
                  over breadth, on the routes generic comparison sites treat as an afterthought.
                </p>
              </div>
              <div className="mt-6 flex flex-wrap gap-3">
                <LinkButton href="/routes" variant="dark" size="md">Browse all routes</LinkButton>
                <LinkButton href="/travel-club" variant="ghost" size="md">Join Travel Club</LinkButton>
              </div>
            </div>
            <div className="rounded-md border border-ink-100 bg-white p-7">
              <h3 className="font-display text-xl text-ink-900">The small print, up front</h3>
              <ul className="mt-4 flex flex-col gap-3 text-sm leading-relaxed text-ink-600">
                <li>
                  Prices are indicative examples, never live quotes. Always confirm the final price with the
                  airline or operator before booking.
                </li>
                <li>
                  Visa and entry guidance is a starting point, not advice. Always confirm with the relevant
                  embassy or high commission.
                </li>
                <li>
                  Travel Club emails are curated by a person, segmented by your nearest airport and the region you
                  track, not automated price alerts.
                </li>
              </ul>
              <p className="mt-5 text-xs text-ink-400">
                Full details:{' '}
                <Link href="/affiliate-disclosure" className="underline hover:text-terracotta-600">
                  affiliate disclosure
                </Link>{' '}
                ·{' '}
                <Link href="/privacy-policy" className="underline hover:text-terracotta-600">
                  privacy policy
                </Link>
              </p>
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
