import { airports } from './airports';
import { destinations } from './destinations';
import { getPeakPeriodsByIds } from './peak-periods';
import {
  type RouteStatusEvent,
  type RouteStatusScope,
  type NonEmptyArray,
  getEventsForRoute,
  getActiveEvents,
  groupByServiceId,
  isCurrentClaimValid,
  scopesMatch,
} from './route-status-events';

/**
 * Truth Reset (July 2026): a route must never display a "Direct" badge
 * purely because `isDirect: true` was set once — that boolean now only
 * describes the route's general shape (does a direct option exist at all).
 * What's actually safe to *show publicly as current* is governed by
 * `verification` below, via `getDisplayDirectness()`. A route with no
 * `verification` record, an expired `reviewDueDate`, or a non-'verified'
 * status renders as "Verification pending" regardless of `isDirect`.
 */
export type RouteVerificationStatus = 'verified' | 'unverified' | 'paused' | 'seasonal';

export interface RouteVerification {
  status: RouteVerificationStatus;
  /** Organisation the claim was checked against — e.g. an airline's own booking system, an aviation-industry news source for a network change, or a UK airport's own timetable. */
  sourceName: string;
  sourceUrl?: string;
  /** ISO date this was actually checked. */
  verifiedDate: string;
  /** Past this date, the verification is treated as expired — see getDisplayDirectness(). */
  reviewDueDate: string;
  /** Plain-language context — required for 'unverified'/'paused'/'seasonal', explaining what's uncertain. */
  note?: string;
}

/**
 * Truth Reset (July 2026, founder correction): route-level `verification`
 * above answers "is this route direct at all" — it does NOT mean every
 * airline in `airlineSlugs` is individually confirmed. A source proving one
 * airline flies a route must never be read as verifying every other airline
 * listed on it (e.g. a British Airways press release proves BA, never
 * Saudia). Where a route lists more than one airline and the evidence for
 * each airline differs, record each airline's own claim here — see
 * `getAirlineDisplayStatus()`. A route with no `airlineVerifications` entry
 * for a given airline falls back to the route-level `verification` for
 * badge purposes, but never implies that specific airline's frequency or
 * schedule is confirmed.
 */
export interface AirlineVerification {
  airlineSlug: string; // references data/airlines.ts
  status: RouteVerificationStatus;
  /** Organisation the claim was checked against, for THIS airline specifically. */
  sourceName: string;
  sourceUrl?: string;
  /** ISO date this was actually checked. */
  verifiedDate: string;
  /** Past this date, the verification is treated as expired. */
  reviewDueDate: string;
  /** Effective period the source's evidence actually covers, e.g. "current at access" or "ends 31 Aug 2026". */
  effectivePeriod: string;
  /** What exactly this source supports — e.g. "Confirms direct service exists." Never inflate this to imply frequency unless the source states one. */
  supportedClaim: string;
  /** What remains unconfirmed for this airline specifically (frequency, exact schedule, etc). */
  remainingUncertainty?: string;
}

export interface Route {
  slug: string; // e.g. "manchester-lahore"
  airportSlug: string;
  destinationSlug: string;
  flightTime: string;
  frequency: string; // e.g. "Daily direct" or "4x weekly via Dubai"
  airlineSlugs: string[]; // references data/airlines.ts
  isDirect: boolean;
  /** Optional explicit service shape. `unspecified` means the exact route/service is current, but directness and stop pattern are not established. */
  serviceShape?: 'direct' | 'connecting' | 'unspecified';
  /** Optional until every route has one — see getDisplayDirectness()'s fallback behaviour for routes without it. */
  verification?: RouteVerification;
  /** Earlier source checks retained when this route is evaluated at a past date. */
  previousVerifications?: readonly RouteVerification[];
  /** Per-airline evidence, only where it differs from a single route-level claim — see AirlineVerification's doc comment. Optional; most routes have one uncontested operator and don't need this. */
  airlineVerifications?: AirlineVerification[];
  intro: string;
  bookingWindowNote: string;
  peakPeriodIds: string[]; // references data/peak-periods.ts
  /**
   * Always populated for routes that have or had a meaningful direct
   * option, describing the realistic connecting alternative — this is
   * what the route page falls back to describing once isDirect is false
   * or the direct service ends. Optional only for routes that have never
   * had a direct option and so don't need a "compare to direct" framing.
   */
  connectingAlternative?: {
    typicalStops: 1 | 2;
    hubAirports: string[];
    typicalAirlines: string[];
    typicalJourneyTime: string;
  };
  /**
   * Structured, verified connection airport(s) — IATA codes — for THIS
   * route's own current connecting service (never for the unrelated
   * `connectingAlternative` concept above, which describes a typical
   * fallback for a route that has or had a direct option). Exists so code
   * can safely compare a route's own verified routing against a tracked
   * fare observation's own structured `outboundConnectionAirports` /
   * `returnConnectionAirports` (see `routeServiceFareMismatch()` in
   * `components/route/fare-signal.tsx`) — never by parsing `flightTime` or
   * `verification.note` prose, and never inferred from airline identity.
   *
   * Optional at both the field level and the outbound/return level.
   * `undefined` means genuinely unknown/unresearched for that leg — never
   * populate a guess to fill the gap. A route whose own evidence shows
   * variable or mixed routing (e.g. manchester-karachi, where COV-001's
   * live booking-engine search found no single stable hub) MUST leave this
   * field entirely absent, not populated with one of the observed options.
   * Populate `outbound` and `return` independently, each only when that
   * specific direction is itself evidenced — do not backfill the other leg
   * from a same-flight-number or tag-service assumption unless that
   * assumption is itself explicitly sourced (state the reasoning in the
   * route's own comment where this field is set).
   */
  routeServiceConnections?: {
    outbound?: string[];
    return?: string[];
  };
  /**
   * Optional per-route override for the generated <title> — reintroduced
   * for SEO Domination Batch 1B (23 Aug 2026). getRoutePresentation()'s
   * default metadataTitle is a fixed template shared by every route
   * (`"${pair} Flights: ..."`); most routes should keep that. This exact
   * mechanism was added, then removed the same week (22 Aug 2026,
   * `938013b` → `20b78f3` → `f0a36f3`) when a Business Class override was
   * proposed for Lahore/Doha before any genuine Business-cabin fare
   * evidence existed — see manchester-lahore, london-heathrow-lahore and
   * london-heathrow-doha's own "EVIDENCE REQUIRED BEFORE SEO OPTIMISATION"
   * comments for that history. Business Fare Evidence Batch 1 (PR #166,
   * merged) and the Fare Signal cabin-safety fix (PR #167, merged) together
   * removed the reason it was dead: manchester-lahore and
   * london-heathrow-doha now carry it again, for real. Set this only when a
   * specific, real Search Console opportunity has been checked (live SERP,
   * existing evidence readiness) and the default template genuinely doesn't
   * target it — never as a blanket rewrite. Must stay evidence-safe: no
   * invented fare, no "best"/"cheapest"/"premium"/"luxury" superlative, no
   * claim the route's own verified facts don't support, and never a claim
   * that a tracked connecting fare is the route's own direct service. Keep
   * to the same ~65-character guideline the default template already
   * respects (measured on the full rendered title, including the
   * automatic " | JetStash" suffix — see tests/peak-period-title-flights.test.ts).
   * A ledger-managed route's withdrawal-aware metadata
   * (`buildWithdrawalAnnouncedPresentation()` in lib/route-status-copy.ts)
   * still overrides this unconditionally where it applies — that builder
   * operates on the already-built RoutePresentation object regardless of
   * whether metadataTitle originated from this override or the default
   * template, so time-sensitive service-status truth always wins.
   */
  seoTitle?: string;
  /**
   * Title used ONLY while the route resolves to the service-ended presentation.
   * Route-specific on purpose: set only where Search Console query evidence
   * supports it (never inherited by other service-ended routes). Unlike
   * seoTitle it cannot leak into a direct or connecting state.
   */
  serviceEndedSeoTitle?: string;
  /**
   * Optional per-route override for the generated <meta description> —
   * same rules, origin and precedence as seoTitle above. The default
   * (truncateMetadataDescription(route.intro)) should keep serving almost
   * every route; only override when route.intro isn't written to answer
   * the specific query this override targets.
   */
  seoDescription?: string;
  /**
   * Optional Business Class route-vs-fare clarity content — SEO Domination
   * Batch 1B (23 Aug 2026). Renders a short on-page section plus a visible
   * FAQ (app/routes/[slug]/page.tsx) that plainly separates this route's
   * own verified direct service from a tracked Business Class fare that
   * differs from it — JetStash's actual differentiator versus aggregators
   * that just show a price. Only set alongside a real seoTitle override,
   * once both a genuine route-service fact and a genuine current Business
   * observation exist for the route.
   *
   * Deliberately holds NO price and NO checked-date: those are rendered
   * dynamically by the route page from the live archive
   * (getFareRangeSummary(route.slug, 'Business', nowIso)), the same
   * source every other fare display on the site already uses — so this
   * field can never go stale the way a hardcoded £ figure would (see
   * CLAUDE.md's "Deal cards never show a hardcoded price" rule, which the
   * same reasoning extends to here). trackedFareShape describes only the
   * itinerary's stable shape (self-transfer/stops/via-hub), which a
   * re-observation could in principle change — same class of hand-authored,
   * periodically-reviewed editorial fact as route.connectingAlternative's
   * typicalStops, not something rendered from live data.
   */
  businessClarity?: {
    /** e.g. "PIA operates Manchester–Lahore direct (confirmed via Manchester Airport's own announcement)." */
    routeServiceSummary: string;
    /**
     * The tracked Business fare's itinerary shape only — must read
     * naturally after "is ", must never include a price, and must never
     * describe the fare as the route's own direct/named-airline service.
     * e.g. "a self-transfer itinerary across five other airlines, with
     * three stops each way".
     */
    trackedFareShape: string;
    /** e.g. "Are there direct flights from Manchester to Lahore, and is JetStash's tracked Business fare direct?" */
    faqQuestion: string;
    /**
     * Answers only the route-service half of faqQuestion plainly (cite the
     * primary source). The fare half is appended dynamically by the route
     * page from trackedFareShape plus the live observation — never write
     * a price or checked date into this string.
     */
    faqRouteServiceAnswer: string;
  };
}

export const routes: Route[] = [
  {
    slug: 'manchester-istanbul',
    airportSlug: 'manchester',
    destinationSlug: 'istanbul',
    flightTime: 'Published timings vary: Manchester Airport lists 4h 30m; Turkish Airlines says a little over 4h',
    frequency: 'Turkish Airlines: two direct flights daily in its published route information; exact departure times vary',
    airlineSlugs: ['turkish-airlines'],
    isDirect: true,
    verification: {
      status: 'verified',
      sourceName: 'Turkish Airlines official Manchester–Istanbul route page, corroborated by Manchester Airport destination guide',
      sourceUrl: 'https://www.turkishairlines.com/uk-int/flights/city/from-manchester-to-istanbul-flights/',
      verifiedDate: '2026-09-03',
      reviewDueDate: '2026-12-02',
      note: 'Route Intelligence Freshness rolling-review Batch 1 (3 September 2026): reconfirmed via the same primary source. Turkish Airlines\' own page still states it operates two direct flights a day from Manchester to Istanbul Airport (IST), taking a little more than four hours, and adds "no changes occur in the number of flights throughout the year" — a genuinely stable, year-round schedule claim from the airline itself, not seasonal or route-launch-recent. Reclassified STABLE (90-day window) on this evidence, up from the prior 31-day pre-policy window. Exact dates, departure times and any other operator must still be checked before booking.',
    },
    intro:
      'Turkish Airlines currently publishes two direct Manchester–Istanbul flights a day to Istanbul Airport (IST). Manchester Airport lists a scheduled flight time of 4h30m, while Turkish Airlines describes the flight as taking a little more than four hours. Check your dates for the exact departure and fare.',
    bookingWindowNote:
      'This guide is route context, not a booking prediction. Check the exact schedule, fare conditions and baggage terms for your dates before booking.',
    peakPeriodIds: [],
  },
  {
    slug: 'manchester-dalaman',
    airportSlug: 'manchester',
    destinationSlug: 'dalaman',
    flightTime: 'Scheduled flight time: 4h 30m from Manchester',
    frequency: 'Seasonal. SunExpress ran up to 15 weekly overnight flights in summer 2026 and has announced Summer 2027; it lists no winter 2026/27 service. easyJet and Jet2 departures were also seen in October 2026; their winter schedules are not confirmed',
    airlineSlugs: ['sunexpress', 'easyjet', 'jet2'],
    isDirect: true,
    verification: {
      status: 'verified',
      sourceName: 'SunExpress official Manchester–Dalaman announcement, corroborated by Manchester Airport destination guide',
      sourceUrl: 'https://www.sunexpress.com/en-gb/company/media-center/press-releases/sunexpress-launches-convenient-night-flights-from-manchester-to-dalaman/',
      verifiedDate: '2026-09-07',
      reviewDueDate: '2026-10-07',
      note: 'Route Verification Refresh, 12 September due-soon batch (7 September 2026): reconfirmed via the same primary source, still live. A genuine evidence upgrade — the release now states 15 weekly Manchester–Dalaman flights (up from the prior note\'s unquantified "seven days per week"), with exact overnight timings (depart Manchester 00:45, arrive Dalaman 07:00; return depart Dalaman 21:05, arrive Manchester 23:45) as part of its current, ongoing summer 2026 programme. Manchester Airport\'s own destination page reconfirmed the same 4h30m flight time, unchanged. Classified RECENT/CHANGING (30-day window): this is a seasonal Turkey service, the category the cadence policy places seasonal routes in regardless of how well-established the season itself is. B1 route re-verification Batch 2 (19 October 2026): Manchester Airport’s own departures board showed easyJet EZY2145 and Jet2 LS921 to Dalaman on 19 October 2026, so both were added as operators. The SunExpress Summer 2027 UK and Ireland schedule release of 6 October 2026 lists Manchester-Dalaman (including overnight services); the SunExpress winter 2026/27 timetable (static.sunexpress.com/media/3bmmupmk/sunexpress_flight_connections_w2627_cw49-1.pdf, “Valid as of August 2026”, subject to change, retrieved 19 October 2026) lists no UK-Dalaman service, so SunExpress operation is summer-only. Winter operation by easyJet or Jet2 is not confirmed. Record intentionally NOT re-dated: re-dating would immediately republish fare observations whose return legs have not been verified, so the route stays verification-pending until fare verification is completed.',
    },
    intro:
      'Manchester–Dalaman is a seasonal route. SunExpress flew it in summer 2026, including overnight services, and has announced it again for Summer 2027, but its winter 2026/27 timetable lists no Dalaman flights. easyJet and Jet2 also flew the route in October 2026. Manchester Airport lists a scheduled flight time of 4h30m. Check the exact dates, airline and schedule before booking.',
    bookingWindowNote:
      'This guide is route context, not a booking prediction. Dalaman schedules are date-sensitive, so check the exact service and fare conditions before booking.',
    peakPeriodIds: [],
  },
  {
    slug: 'manchester-bodrum',
    airportSlug: 'manchester',
    destinationSlug: 'bodrum',
    flightTime: 'Published timings vary by source; check the exact flight for your dates',
    frequency: 'Seasonal (summer only, per Manchester Airport). SunExpress flew twice weekly in summer 2026 but lists Bodrum in neither its winter 2026/27 timetable nor its Summer 2027 UK schedule; current operators are not confirmed',
    airlineSlugs: [],
    isDirect: true,
    verification: {
      status: 'verified',
      sourceName: 'SunExpress official summer 2026 UK network announcement, corroborated by Manchester Airport destination guide',
      sourceUrl: 'https://www.sunexpress.com/en-gb/company/media-center/press-releases/sunexpress-expands-uk-route-network-for-summer-2026-with-launch-of-services-from-east-midlands/',
      verifiedDate: '2026-09-07',
      reviewDueDate: '2026-10-07',
      note: 'Route Verification Refresh, 12 September due-soon batch (7 September 2026): reconfirmed via the same primary source, still live and unchanged — SunExpress still states twice-weekly direct Manchester–Bodrum service for summer 2026. Manchester Airport\'s own destination page was independently re-read and still states plainly that flights to Bodrum are offered in summer only. Jet2\'s own site presented a bot-challenge page this session and was not independently re-checked; its route-example duration is retained unchanged from the prior evidence. Classified RECENT/CHANGING (30-day window) — an explicitly seasonal ("summer only") service, exactly the category the cadence policy assigns regardless of how consistently it has run in prior seasons. B1 route re-verification Batch 2 (19 October 2026): the SunExpress Summer 2027 UK and Ireland schedule release of 6 October 2026 lists UK services to Antalya, Izmir, Dalaman, Çukurova, Gaziantep and Kayseri only, and the SunExpress winter 2026/27 timetable (static.sunexpress.com/media/3bmmupmk/sunexpress_flight_connections_w2627_cw49-1.pdf, “Valid as of August 2026”, subject to change, retrieved 19 October 2026) lists no UK-Bodrum service, so SunExpress was removed as a current operator (its summer 2026 twice-weekly service is kept here as dated history). easyJet’s Manchester-Bodrum route page exists but shows only template wording; no Bodrum departure was seen on Manchester Airport’s board on 19 October. Result: INCONCLUSIVE for current operators. Record intentionally NOT re-dated: re-dating would immediately republish fare observations whose return legs have not been verified, so the route stays verification-pending until fare verification is completed.',
    },
    intro:
      'Manchester–Bodrum is a seasonal route. Manchester Airport says flights are summer-only. SunExpress flew it twice weekly in summer 2026 but has not listed it for winter 2026/27 or Summer 2027, and other operators are not yet confirmed. Check the exact airline and itinerary for your dates.',
    bookingWindowNote:
      'This guide is route context, not a booking prediction. Check the seasonal schedule, exact operating day and fare conditions before booking.',
    peakPeriodIds: [],
  },
  {
    slug: 'manchester-antalya',
    airportSlug: 'manchester',
    destinationSlug: 'antalya',
    flightTime: 'Published timings vary by source; check the exact flight and date',
    frequency: 'Multi-airline. SunExpress’s winter 2026/27 timetable lists Manchester–Antalya on Thursdays and Sundays (subject to change); Jet2, Corendon and easyJet were also seen operating in October 2026, with winter schedules not confirmed',
    airlineSlugs: ['sunexpress', 'jet2', 'corendon', 'easyjet'],
    isDirect: true,
    verification: {
      status: 'verified',
      sourceName: 'SunExpress official Summer 2026 flight plan, corroborated by current Jet2 and Corendon route pages and Manchester Airport destination guide',
      sourceUrl: 'https://static.sunexpress.com/media/wn1lmfyn/sxs-flightplan-s26-27nov_0126.pdf',
      verifiedDate: '2026-09-07',
      reviewDueDate: '2026-10-07',
      note: 'Route Verification Refresh, 12 September due-soon batch (7 September 2026): Manchester Airport\'s own destination page was independently re-read and still lists a 4h45m flight time, unchanged. SunExpress\'s own current Crystal Palace F.C. partnership press release, checked live this session, independently reconfirms "up to 24 weekly flights to Antalya" from Manchester as part of its ongoing programme. The flight-plan PDF itself downloads rather than renders in-browser and was not independently re-read this session; Jet2 and Corendon\'s own sites presented a bot-challenge page and were not independently re-checked — their airlineVerifications entries below retain their prior verifiedDate/reviewDueDate rather than a false fresh check. Classified RECENT/CHANGING (30-day window) — a seasonal Turkey service. B1 route re-verification Batch 2 (19 October 2026): Manchester Airport’s own departures board showed SunExpress XQ535 and XQ595, Jet2 LS1007, Corendon XC4101 and easyJet EZY2139 to Antalya on 19 October 2026 (easyJet added as an operator). The SunExpress winter 2026/27 timetable (static.sunexpress.com/media/3bmmupmk/sunexpress_flight_connections_w2627_cw49-1.pdf, “Valid as of August 2026”, subject to change, retrieved 19 October 2026) lists Manchester-Antalya in both directions on Thursdays and Sundays; it is a weekday grid with no flight numbers and does not print “nonstop”. A Tuesday-to-Tuesday December search does not fall on those days, so it must not be presented as having a SunExpress direct option. Record intentionally NOT re-dated: re-dating would immediately republish fare observations whose return legs have not been verified, so the route stays verification-pending until fare verification is completed.',
    },
    airlineVerifications: [
      {
        airlineSlug: 'sunexpress',
        status: 'verified',
        sourceName: 'SunExpress official Summer 2026 flight plan',
        sourceUrl: 'https://static.sunexpress.com/media/wn1lmfyn/sxs-flightplan-s26-27nov_0126.pdf',
        verifiedDate: '2026-08-12',
        reviewDueDate: '2026-09-12',
        effectivePeriod: 'April–October 2026 published plan',
        supportedClaim: 'Lists Manchester–Antalya service in the current seasonal plan.',
        remainingUncertainty: 'Exact operating dates, frequency and timings can change within the season.',
      },
      {
        airlineSlug: 'jet2',
        status: 'verified',
        sourceName: 'Jet2 official Manchester–Antalya booking page',
        sourceUrl: 'https://www.jet2.com/en/cheap-flights/manchester/antalya',
        verifiedDate: '2026-08-12',
        reviewDueDate: '2026-09-12',
        effectivePeriod: 'Date-specific 2026 booking examples',
        supportedClaim: 'Shows Manchester–Antalya flight options with published date-specific timings.',
        remainingUncertainty: 'Availability, operating days and timings vary by date.',
      },
      {
        airlineSlug: 'corendon',
        status: 'verified',
        sourceName: 'Corendon official Manchester–Antalya booking page',
        sourceUrl: 'https://www.corendonairlines.com/flights-from-manchester-to-antalya',
        verifiedDate: '2026-08-12',
        reviewDueDate: '2026-09-12',
        effectivePeriod: 'Current date-specific booking options',
        supportedClaim: 'Shows Manchester–Antalya flight options and a published route duration.',
        remainingUncertainty: 'Availability, operating days and exact timings vary by date.',
      },
    ],
    intro:
      'SunExpress’s winter 2026/27 timetable lists Manchester–Antalya on Thursdays and Sundays, subject to change. Jet2, Corendon and easyJet also flew the route in October 2026, but their winter schedules are not confirmed. Operating days, airlines and timings vary, so check your exact flight before booking.',
    bookingWindowNote:
      'This guide is route context, not a booking prediction. Check the exact seasonal schedule, flight duration and fare conditions before booking.',
    peakPeriodIds: [],
  },
  {
    slug: 'manchester-izmir',
    airportSlug: 'manchester',
    destinationSlug: 'izmir',
    flightTime: 'Published planning figure: 4h 20m from Manchester Airport; exact duration varies by flight',
    frequency: 'Seasonal. SunExpress flew it in its April–October 2026 programme and has announced Summer 2027; it lists no winter 2026/27 Manchester–Izmir service',
    airlineSlugs: ['sunexpress'],
    isDirect: true,
    verification: {
      status: 'verified',
      sourceName: 'SunExpress official Summer 2026 flight plan and programme announcement, corroborated by Manchester Airport destination guide',
      sourceUrl: 'https://static.sunexpress.com/media/wn1lmfyn/sxs-flightplan-s26-27nov_0126.pdf',
      verifiedDate: '2026-09-07',
      reviewDueDate: '2026-10-07',
      note: 'Route Verification Refresh, 12 September due-soon batch (7 September 2026): Manchester Airport\'s own destination page was independently re-read and still lists a 4h20m planning duration, unchanged. SunExpress\'s own current Crystal Palace F.C. partnership press release, checked live this session, independently reconfirms Izmir remains a current Manchester Turkey destination, corroborating the 19 weekly flights already recorded here (that specific figure comes from the flight-plan PDF, which downloads rather than renders in-browser and was not independently re-read this session). Classified RECENT/CHANGING (30-day window) — a seasonal Turkey service. B1 route re-verification Batch 2 (19 October 2026): the SunExpress Summer 2027 UK and Ireland schedule release of 6 October 2026 lists Manchester-Izmir; the SunExpress winter 2026/27 timetable (static.sunexpress.com/media/3bmmupmk/sunexpress_flight_connections_w2627_cw49-1.pdf, “Valid as of August 2026”, subject to change, retrieved 19 October 2026) lists Izmir only from London Stansted. No Izmir departure was seen on Manchester Airport’s board on 19 October. Result: summer-only evidence; current operation INCONCLUSIVE. Record intentionally NOT re-dated: re-dating would immediately republish fare observations whose return legs have not been verified, so the route stays verification-pending until fare verification is completed.',
    },
    intro:
      'Manchester–Izmir is a seasonal SunExpress route. It ran in SunExpress’s April–October 2026 programme and is announced again for Summer 2027, but SunExpress’s winter 2026/27 timetable lists no Manchester–Izmir flights. Manchester Airport lists a planning figure of 4h20m; check your exact flight and dates before booking.',
    bookingWindowNote:
      'This guide is route context, not a booking prediction. The service is seasonal, so check the exact operating date, duration and fare conditions before booking.',
    peakPeriodIds: [],
  },
  {
    slug: 'birmingham-istanbul',
    airportSlug: 'birmingham',
    destinationSlug: 'istanbul',
    flightTime: 'Approximate published flight time: 4h 05m from Birmingham Airport',
    frequency: 'Direct service; exact dates and frequency vary by schedule',
    airlineSlugs: ['turkish-airlines', 'pegasus'],
    isDirect: true,
    verification: {
      status: 'verified',
      sourceName: "Birmingham Airport's official Istanbul destination page",
      sourceUrl: 'https://airport.birminghamairport.co.uk/destinations/where-we-fly/istanbul/',
      verifiedDate: '2026-09-03',
      reviewDueDate: '2026-12-02',
      note: 'Route Intelligence Freshness rolling-review Batch 2 (3 September 2026): reconfirmed via the same primary source, still live, matching exactly -- 4h05m, Pegasus Airlines and Turkish Airlines both named direct, both Istanbul Airport (IST) and Sabiha Gökçen (SAW) listed. Reclassified STABLE (90-day window) on two independently-named, established scheduled carriers with matching evidence, up from the old pre-policy 31-day window. Exact airport, dates, departure times and frequency must still be checked before booking.',
    },
    airlineVerifications: [
      {
        airlineSlug: 'turkish-airlines',
        status: 'verified',
        sourceName: "Birmingham Airport's official Istanbul destination page",
        sourceUrl: 'https://airport.birminghamairport.co.uk/destinations/where-we-fly/istanbul/',
        verifiedDate: '2026-09-03',
        reviewDueDate: '2026-12-02',
        effectivePeriod: 'Current at access',
        supportedClaim: 'Lists Turkish Airlines direct service from Birmingham to Istanbul.',
        remainingUncertainty: 'Exact Istanbul airport, dates and frequency vary by schedule.',
      },
      {
        airlineSlug: 'pegasus',
        status: 'verified',
        sourceName: "Birmingham Airport's official Istanbul destination page",
        sourceUrl: 'https://airport.birminghamairport.co.uk/destinations/where-we-fly/istanbul/',
        verifiedDate: '2026-09-03',
        reviewDueDate: '2026-12-02',
        effectivePeriod: 'Current at access',
        supportedClaim: 'Lists Pegasus Airlines direct service from Birmingham to Istanbul.',
        remainingUncertainty: 'Exact Istanbul airport, dates and frequency vary by schedule.',
      },
    ],
    intro:
      'Birmingham has direct service to Istanbul with Turkish Airlines and Pegasus Airlines. Turkish Airlines serves Istanbul Airport (IST), while Pegasus serves Sabiha Gökçen (SAW). Birmingham Airport publishes an approximate flight time of 4h05. Check the airport, airline and exact schedule carefully before booking.',
    bookingWindowNote:
      'This guide is route context, not a booking prediction. Check the exact Istanbul airport, schedule, fare conditions and baggage terms for your dates before booking.',
    peakPeriodIds: [],
  },
  {
    slug: 'birmingham-antalya',
    airportSlug: 'birmingham',
    destinationSlug: 'antalya',
    flightTime: 'Approximate published flight time: 4h 20m from Birmingham Airport',
    frequency: 'Direct service; exact dates and frequency vary by schedule',
    airlineSlugs: ['corendon', 'easyjet', 'jet2', 'tui', 'sunexpress'],
    isDirect: true,
    verification: {
      status: 'verified',
      sourceName: "Birmingham Airport's official Antalya destination page",
      sourceUrl: 'https://airport.birminghamairport.co.uk/destinations/where-we-fly/antalya/',
      verifiedDate: '2026-10-05',
      reviewDueDate: '2026-11-04',
      note: 'Birmingham Airport lists direct Corendon, easyJet, Jet2, TUI and SunExpress service and publishes an approximate 4h20 flight time. Exact dates, airline availability, frequency and duration vary by schedule; no year-round claim is made. Rolling Reverification Batch 4 (4 September 2026): reconfirmed via the same primary source, still live, matching exactly -- 4h20m, all five operators still named. The page also states its own "Seasons: High = April-June; Low = November-March" -- a genuine, dated seasonal-service signal from the airport\'s own page, matching the same pattern found on Birmingham\'s Faro/Rome/Agadir pages in Batch 3. First formal cadence classification for this route: RECENT / CHANGING (30-day window), not STABLE -- multiple confirmed operators show route maturity, but the airport\'s own seasonal framing means the evidence does not affirmatively rule out seasonal instability. Route Verification Recovery Batch 1 (5 October 2026): the official Birmingham Antalya page was reread and still lists direct service, the same five named operators and approximately 4h20. No stronger frequency or year-round claim is added.',
    },
    airlineVerifications: ['corendon', 'easyjet', 'jet2', 'tui', 'sunexpress'].map((airlineSlug) => ({
      airlineSlug,
      status: 'verified' as const,
      sourceName: "Birmingham Airport's official Antalya destination page",
      sourceUrl: 'https://airport.birminghamairport.co.uk/destinations/where-we-fly/antalya/',
      verifiedDate: '2026-10-05',
      reviewDueDate: '2026-11-04',
      effectivePeriod: 'Current at access',
      supportedClaim: 'Lists direct service from Birmingham to Antalya.',
      remainingUncertainty: 'Exact dates, frequency and timings vary by airline and schedule.',
    })),
    intro:
      'Birmingham has direct service to Antalya, with several airlines listed by Birmingham Airport including Corendon, easyJet, Jet2, TUI and SunExpress. Birmingham Airport publishes an approximate flight time of 4h20. Airline availability and schedules vary by date, so check your exact flight before booking.',
    bookingWindowNote:
      'This guide is route context, not a booking prediction. Check the exact seasonal schedule, flight duration, fare conditions and baggage terms before booking.',
    peakPeriodIds: [],
  },
  {
    slug: 'birmingham-dalaman',
    airportSlug: 'birmingham',
    destinationSlug: 'dalaman',
    flightTime: 'Approximate published flight time: 4h 05m from Birmingham Airport',
    frequency: 'Direct service; exact dates and frequency vary by schedule',
    airlineSlugs: ['jet2', 'tui', 'easyjet'],
    isDirect: true,
    verification: {
      status: 'verified',
      sourceName: "Birmingham Airport's official Dalaman destination page",
      sourceUrl: 'https://airport.birminghamairport.co.uk/destinations/where-we-fly/dalaman/',
      verifiedDate: '2026-09-04',
      reviewDueDate: '2026-12-03',
      note: 'Birmingham Airport lists direct Jet2, TUI and easyJet service and publishes an approximate 4h05 flight time. Individual scheduled flights can differ, so check the exact airline, date and timing before booking. Rolling Reverification Batch 5 (4 September 2026): reconfirmed via the same primary source, still live, matching exactly. Corrected on PR review (evidence-discipline check): this route\'s page also states "Seasons: High = April-October; Low = November-May", initially treated as a genuine seasonal-service signal -- but the identical page, in the identical position, appears on Birmingham Airport\'s Istanbul destination page too ("Seasons: High = April-June; Low = October-March"), a route independently confirmed STABLE via Turkish Airlines\' own explicit "no changes... throughout the year" statement (see that route\'s verification note). Since a genuinely year-round route still carries this field, it is a generic tourism/best-time-to-visit content widget applied uniformly across Birmingham\'s destination pages, not flight-schedule evidence, and is withdrawn as a cadence signal here (and should be re-examined wherever else it was relied on -- flagged separately, not corrected in this PR). On the evidence that remains -- three confirmed current operators, exact duration match, no genuine volatility signal -- reclassified STABLE (90-day window).',
    },
    airlineVerifications: ['jet2', 'tui', 'easyjet'].map((airlineSlug) => ({
      airlineSlug,
      status: 'verified' as const,
      sourceName: "Birmingham Airport's official Dalaman destination page",
      sourceUrl: 'https://airport.birminghamairport.co.uk/destinations/where-we-fly/dalaman/',
      verifiedDate: '2026-09-04',
      reviewDueDate: '2026-12-03',
      effectivePeriod: 'Current at access',
      supportedClaim: 'Lists direct service from Birmingham to Dalaman.',
      remainingUncertainty: 'Exact dates, frequency and timings vary by airline and schedule.',
    })),
    intro:
      'Birmingham has direct service to Dalaman with Jet2, TUI and easyJet listed by Birmingham Airport. Birmingham Airport gives an approximate flight time of 4h05, while individual scheduled flights can differ. Check the airline, date and exact timing before booking.',
    bookingWindowNote:
      'This guide is route context, not a booking prediction. Check the exact service, flight duration, fare conditions and baggage terms before booking.',
    peakPeriodIds: [],
  },
  {
    slug: 'birmingham-bodrum',
    airportSlug: 'birmingham',
    destinationSlug: 'bodrum',
    flightTime: 'Approximate published flight time: 4h 15m from Birmingham Airport',
    frequency: 'Seasonal direct service; exact operating days vary by schedule',
    airlineSlugs: ['jet2', 'tui'],
    isDirect: true,
    verification: {
      status: 'verified',
      sourceName: "Birmingham Airport's official Bodrum destination page, corroborated by Jet2's current summer programme",
      sourceUrl: 'https://airport.birminghamairport.co.uk/destinations/where-we-fly/bodrum/',
      verifiedDate: '2026-10-05',
      reviewDueDate: '2026-11-04',
      note: 'Birmingham Airport lists direct Jet2 and TUI service and publishes an approximate 4h15 flight time. Jet2 currently markets Birmingham–Bodrum for its summer programme -- a genuine, airline-sourced service-seasonality signal, independent of Birmingham Airport\'s own page. Exact operating days and season boundaries across airlines require checking before booking. Rolling Reverification Batch 5 (4 September 2026): reconfirmed via the same primary source, still live, matching exactly -- same two operators, same 4h15m figure. Corrected on PR review (evidence-discipline check): the page also states "Seasons: High = April-October; Low = November-May", initially cited as corroborating evidence -- but this same field appears identically on Birmingham Airport\'s Istanbul page, a route confirmed STABLE via Turkish Airlines\' own explicit year-round statement, proving it is generic tourism content, not flight-schedule evidence. It is withdrawn as a cadence signal here. First formal cadence classification: RECENT / CHANGING (30-day window) -- sustained on Jet2\'s own "summer programme" marketing alone, a real service-seasonality signal the generic field is not. Route Verification Recovery Batch 1 (5 October 2026): the official Birmingham Bodrum page was reread and still lists direct Jet2 and TUI service with approximately 4h15 flight time. No broader season or frequency claim is added.',
    },
    airlineVerifications: ['jet2', 'tui'].map((airlineSlug) => ({
      airlineSlug,
      status: 'verified' as const,
      sourceName: "Birmingham Airport's official Bodrum destination page",
      sourceUrl: 'https://airport.birminghamairport.co.uk/destinations/where-we-fly/bodrum/',
      verifiedDate: '2026-10-05',
      reviewDueDate: '2026-11-04',
      effectivePeriod: 'Current at access; summer programme context',
      supportedClaim: 'Lists direct service from Birmingham to Bodrum.',
      remainingUncertainty: 'Exact operating days and season boundaries vary by schedule.',
    })),
    intro:
      'Birmingham has seasonal direct service to Bodrum. Birmingham Airport lists Jet2 and TUI as direct operators and publishes an approximate flight time of 4h15. Jet2 currently markets Birmingham–Bodrum for the summer programme, so check availability for your exact dates.',
    bookingWindowNote:
      'This guide is route context, not a booking prediction. Check the seasonal schedule, exact operating day, fare conditions and baggage terms before booking.',
    peakPeriodIds: [],
  },
  {
    slug: 'leeds-bradford-antalya',
    airportSlug: 'leeds-bradford',
    destinationSlug: 'antalya',
    flightTime: 'Published duration not listed by Leeds Bradford Airport; check the exact flight for your dates',
    frequency: 'Seasonal. Jet2 departures were seen in October 2026 and Leeds Bradford Airport also links TUI; SunExpress lists no Leeds Bradford service. Winter schedules are not confirmed',
    airlineSlugs: ['jet2', 'tui'],
    isDirect: true,
    verification: {
      status: 'verified',
      sourceName: "Leeds Bradford Airport's own live departures board, corroborated by its current Antalya destination page",
      sourceUrl: 'https://www.leedsbradfordairport.co.uk/flights/departures',
      verifiedDate: '2026-09-08',
      reviewDueDate: '2026-10-08',
      note: 'Route Verification 12 September final five (8 September 2026): the genuinely unresolved evidence-depth question this record has carried since Rolling Reverification Batch 6 (4 September 2026) is resolved -- Leeds Bradford Airport\'s own live departures board, checked today, shows flight LS213 (Jet2) departing 16:40 today to Antalya, with a live check-in status. This is real, current, operational flight-board evidence (the cadence policy\'s "airport official current flight board" source category), not merely a static marketing page, and confirms a genuinely current nonstop service is actually operating today. Combined with the destination page\'s own named operators (Jet2, TUI, SunExpress, from Batch 6, still current), this is now sufficient to classify RECENT/CHANGING (30-day window) -- a seasonal Turkey route with a first-ever genuine continuity confirmation, matching the treatment already used for the equivalent Manchester/Gatwick Turkey routes. B1 route re-verification Batch 2 (19 October 2026): Leeds Bradford Airport’s own departures board showed Jet2 LS291 (19 October), LS213 (20 October) and LS427 (21 October) to Antalya. Its Antalya page still links Jet2, Tui and SunExpress, but the SunExpress Summer 2027 UK and Ireland schedule release of 6 October 2026 and the SunExpress winter 2026/27 timetable (static.sunexpress.com/media/3bmmupmk/sunexpress_flight_connections_w2627_cw49-1.pdf, “Valid as of August 2026”, subject to change, retrieved 19 October 2026) list no Leeds Bradford service, so SunExpress was removed as an operator (previously named from the airport page, 4 September 2026). TUI is kept: it was not seen on the board, but absence over three days is not evidence it does not fly. Record intentionally NOT re-dated: re-dating would immediately republish fare observations whose return legs have not been verified, so the route stays verification-pending until fare verification is completed.',
    },
    // SunExpress removed in B1 Batch 2 (19 Oct 2026): SunExpress's own
    // winter 2026/27 timetable and Summer 2027 UK schedule list no Leeds
    // Bradford service. History is kept in the verification note.
    airlineVerifications: ['jet2', 'tui'].map((airlineSlug) => ({
      airlineSlug,
      status: 'verified' as const,
      sourceName: "Leeds Bradford Airport's current Antalya destination page",
      sourceUrl: 'https://www.leedsbradfordairport.co.uk/destinations/turkey/antalya',
      verifiedDate: '2026-09-04',
      reviewDueDate: '2026-09-12',
      effectivePeriod: 'Current at access',
      supportedClaim: 'Named as flying direct from Leeds Bradford to Antalya, on the airport\'s own destination page.',
      remainingUncertainty: 'Exact dates, frequency and duration are not stated on this page.',
    })),
    intro:
      'Leeds Bradford–Antalya is a seasonal route. Jet2 flew it in October 2026 and Leeds Bradford Airport also links TUI; winter schedules are not confirmed. The airport does not publish a fixed duration or frequency, so check the exact operating airline, date and itinerary before booking.',
    bookingWindowNote:
      'This guide is route context, not a booking prediction. Check the exact service, duration, fare conditions and baggage terms for your dates before booking.',
    peakPeriodIds: [],
  },
  {
    slug: 'leeds-bradford-dalaman',
    airportSlug: 'leeds-bradford',
    destinationSlug: 'dalaman',
    flightTime: 'Published duration not listed by Leeds Bradford Airport; check the exact flight for your dates',
    frequency: "Leeds Bradford Airport names Jet2 Holidays and TUI as operators; exact dates and frequency vary by airline and schedule",
    airlineSlugs: ['jet2', 'tui'],
    isDirect: true,
    verification: {
      status: 'verified',
      sourceName: "Leeds Bradford Airport's own live departures board, corroborated by its current Dalaman destination page",
      sourceUrl: 'https://www.leedsbradfordairport.co.uk/flights/departures',
      verifiedDate: '2026-09-08',
      reviewDueDate: '2026-10-08',
      note: 'Route Verification 12 September final five (8 September 2026): resolves the evidence-depth question deliberately left open on 7 September -- Leeds Bradford Airport\'s own live departures board, checked today, shows flight LS413 (Jet2) departing 16:30 today to Dalaman, with a live check-in status. This is real, current, operational flight-board evidence, not merely a static marketing page, and confirms a genuinely current nonstop service is actually operating today. Combined with the destination page\'s own named operators (Jet2 Holidays, TUI, from the 7 September check, still current), this is now sufficient to classify RECENT/CHANGING (30-day window) -- a seasonal Turkey route with a first-ever genuine continuity confirmation, matching the treatment already used for the equivalent Manchester/Gatwick Turkey routes.',
    },
    airlineVerifications: ['jet2', 'tui'].map((airlineSlug) => ({
      airlineSlug,
      status: 'verified' as const,
      sourceName: "Leeds Bradford Airport's current Dalaman destination page",
      sourceUrl: 'https://www.leedsbradfordairport.co.uk/destinations/turkey/dalaman',
      verifiedDate: '2026-09-07',
      reviewDueDate: '2026-09-12',
      effectivePeriod: 'Current at access',
      supportedClaim: 'Named as flying direct from Leeds Bradford to Dalaman, on the airport\'s own destination page.',
      remainingUncertainty: 'Exact dates, frequency and duration are not stated on this page.',
    })),
    intro:
      'Leeds Bradford Airport names Jet2 Holidays and TUI as operators for its direct Dalaman service. The airport does not publish a fixed duration or frequency, so check the exact operating airline, date and itinerary before booking.',
    bookingWindowNote:
      'This guide is route context, not a booking prediction. Check the exact seasonal schedule, duration, fare conditions and baggage terms before booking.',
    peakPeriodIds: [],
  },
  {
    slug: 'leeds-bradford-bodrum',
    airportSlug: 'leeds-bradford',
    destinationSlug: 'bodrum',
    flightTime: 'Published duration not listed by Leeds Bradford Airport; check the exact flight for your dates',
    frequency: 'Leeds Bradford Airport\'s own live departures board names Jet2 as a current operator; exact dates and frequency vary by schedule',
    airlineSlugs: ['jet2'],
    isDirect: true,
    verification: {
      status: 'verified',
      sourceName: "Leeds Bradford Airport's own live departures board",
      sourceUrl: 'https://www.leedsbradfordairport.co.uk/flights/departures',
      verifiedDate: '2026-09-08',
      reviewDueDate: '2026-10-08',
      note: 'Route Verification 12 September final five (8 September 2026): resolves the "too thin to classify" state this record has carried since Rolling Reverification Batch 6 (4 September 2026) -- unlike the destination page (which names no operator for Bodrum, still true today), Leeds Bradford Airport\'s own live departures board, checked today, shows flight LS215 (Jet2) with a live "on schedule" status, direct to Bodrum. This is real, current, operational flight-board evidence, not merely a static marketing page, and confirms a genuinely current nonstop service is actually operating today, with Jet2 named as the operator for the first time on real evidence (added to airlineSlugs). Classified RECENT/CHANGING (30-day window) -- a seasonal Turkey route with a first-ever genuine continuity confirmation, matching the treatment already used for the equivalent Manchester/Gatwick Turkey routes.',
    },
    airlineVerifications: [{
      airlineSlug: 'jet2',
      status: 'verified' as const,
      sourceName: "Leeds Bradford Airport's own live departures board",
      sourceUrl: 'https://www.leedsbradfordairport.co.uk/flights/departures',
      verifiedDate: '2026-09-08',
      reviewDueDate: '2026-10-08',
      effectivePeriod: 'Live flight LS215, 8 September 2026',
      supportedClaim: 'Operates a real, current, scheduled direct flight from Leeds Bradford to Bodrum, confirmed on the airport\'s own live departures board.',
      remainingUncertainty: 'Exact frequency and duration are not stated by this source.',
    }],
    intro:
      'Leeds Bradford Airport\'s own live departures board confirms a current direct Jet2 service to Bodrum. The airport does not publish a fixed duration or frequency, so check the exact flight and season before booking.',
    bookingWindowNote:
      'This guide is route context, not a booking prediction. Check the exact seasonal schedule, duration, fare conditions and baggage terms before booking.',
    peakPeriodIds: [],
  },
  {
    slug: 'glasgow-antalya',
    airportSlug: 'glasgow',
    destinationSlug: 'antalya',
    flightTime: 'Published duration not stated by Glasgow Airport; check the exact flight for your dates',
    frequency: "Glasgow Airport's own page states \"fly direct year round\" with Corendon Airlines, easyJet, Jet2.com and TUI; exact dates and frequency vary by airline and schedule",
    airlineSlugs: ['jet2', 'easyjet', 'corendon', 'tui'],
    isDirect: true,
    verification: {
      status: 'verified',
      sourceName: "Glasgow Airport's current Antalya destination page",
      sourceUrl: 'https://www.glasgowairport.com/destinations/antalya/',
      verifiedDate: '2026-09-04',
      reviewDueDate: '2026-12-03',
      note: 'Rolling Reverification Batch 5 (4 September 2026): a genuine evidence upgrade -- Glasgow Airport\'s own page states plainly "Fly direct year round with Corendon Airlines, easyJet, Jet2.com and TUI", naming two operators (Corendon, TUI) not previously recorded for this route. Both are in the airline catalogue (data/airlines.ts), so both are added to airlineSlugs. The page\'s own live flight-schedule table corroborates this with real, dated flights: several individual services span close to a full year (e.g. easyJet EZY3181, 02/09/26-23/06/27; Jet2 LS197, 06/09/26-18/07/27), not a narrow summer-only window. Reclassified STABLE (90-day window) on the combination of an explicit airline-page "year round" statement and real schedule dates spanning most of a year across multiple operators -- affirmatively ruling out seasonal instability, not merely an accurate operator count.',
    },
    airlineVerifications: ['jet2', 'easyjet', 'corendon', 'tui'].map((airlineSlug) => ({
      airlineSlug,
      status: 'verified' as const,
      sourceName: "Glasgow Airport's current Antalya destination page",
      sourceUrl: 'https://www.glasgowairport.com/destinations/antalya/',
      verifiedDate: '2026-09-04',
      reviewDueDate: '2026-12-03',
      effectivePeriod: 'Current at access; published flight-schedule dates run through mid-to-late 2027',
      supportedClaim: 'Lists direct service from Glasgow to Antalya, named on the page\'s own "fly direct year round" statement.',
      remainingUncertainty: 'Exact operating dates, frequency and duration vary by individual flight.',
    })),
    intro:
      'Glasgow Airport\'s own page says it flies direct to Antalya year round with Corendon Airlines, easyJet, Jet2.com and TUI. Its published flight schedule shows individual services running across most of the year. Exact dates, frequency and flight duration vary by airline and schedule, so check your itinerary before booking.',
    bookingWindowNote:
      'This guide is route context, not a booking prediction. Check the exact service, duration, fare conditions and baggage terms before booking.',
    peakPeriodIds: [],
  },
  {
    slug: 'glasgow-dalaman',
    airportSlug: 'glasgow',
    destinationSlug: 'dalaman',
    flightTime: 'Approximately 4h 42m from Glasgow Airport; individual flights can differ',
    frequency: 'Current Glasgow Airport schedule lists direct TUI, Jet2 and easyJet examples; exact dates and frequency vary',
    airlineSlugs: ['tui', 'jet2', 'easyjet'],
    isDirect: true,
    verification: {
      status: 'verified',
      sourceName: "Glasgow Airport's current Dalaman destination schedule",
      sourceUrl: 'https://www.glasgowairport.com/destinations/dalaman/',
      verifiedDate: '2026-09-04',
      reviewDueDate: '2026-12-03',
      note: 'Glasgow Airport lists direct TUI, Jet2 and easyJet Dalaman services across published date ranges and gives an approximate 4h42 flight duration. Exact dates, frequency and individual timings vary by schedule. Rolling Reverification Batch 5 (4 September 2026): reconfirmed via the same primary source, still live, matching exactly -- same three operators, same 4h42m figure. Corrected twice on PR review: an initial STABLE call was first downgraded to RECENT/CHANGING on the reasoning that the page\'s schedule table is "genuinely mixed" (some entries near-year-long, others short summer windows) -- that reasoning conflated frequency/operator-level seasonal variation with route-level service instability. TUI\'s own TOM526 (31/08/26-30/08/27) is essentially a full year of continuous direct route-level operation on its own, with no route suspension, service-ended event, relaunch, or proven route-level seasonal gap. That the same route also carries shorter seasonal Jet2/TUI flight numbers on top of TOM526\'s continuous service is evidence of supplementary frequency variation, not that the route itself is seasonal -- the same distinction already locked for this project\'s route-level-vs-per-airline cadence standard. Reclassified STABLE (90-day window). This does not claim every operator or frequency on this route runs year-round -- only that continuous route-level service is established.',
    },
    airlineVerifications: ['tui', 'jet2', 'easyjet'].map((airlineSlug) => ({
      airlineSlug,
      status: 'verified' as const,
      sourceName: "Glasgow Airport's current Dalaman destination schedule",
      sourceUrl: 'https://www.glasgowairport.com/destinations/dalaman/',
      verifiedDate: '2026-09-04',
      reviewDueDate: '2026-12-03',
      effectivePeriod: 'Published date ranges from August 2026 onward',
      supportedClaim: 'Lists direct service from Glasgow to Dalaman for published dates.',
      remainingUncertainty: 'Exact operating dates, frequency and duration vary by schedule.',
    })),
    intro:
      'Glasgow Airport currently lists direct TUI, Jet2 and easyJet service to Dalaman. It publishes an approximate flight duration of 4h42, but exact timing and operating dates vary by schedule.',
    bookingWindowNote:
      'This guide is route context, not a booking prediction. Check the exact service, duration, fare conditions and baggage terms before booking.',
    peakPeriodIds: [],
  },
  {
    slug: 'glasgow-bodrum',
    airportSlug: 'glasgow',
    destinationSlug: 'bodrum',
    flightTime: 'Approximately 4h 33m from Glasgow Airport; individual flights can differ',
    frequency: 'Current Glasgow Airport schedule lists seasonal direct Jet2 examples; exact dates and frequency vary',
    airlineSlugs: ['jet2'],
    isDirect: true,
    verification: {
      status: 'verified',
      sourceName: "Glasgow Airport's current Bodrum destination schedule",
      sourceUrl: 'https://www.glasgowairport.com/destinations/bodrum/',
      verifiedDate: '2026-10-05',
      reviewDueDate: '2026-11-04',
      note: 'Glasgow Airport lists seasonal direct Jet2 Bodrum services for published summer date ranges and gives an approximate 4h33 flight duration. Exact operating dates and frequency vary by schedule. Rolling Reverification Batch 6 (4 September 2026): reconfirmed via the same primary source, still live, matching exactly -- Jet2 remains the sole named operator, 4h33m unchanged. Unlike the sibling Antalya and Dalaman pages from the same airport (which show flights spanning close to a full year across multiple operators), this page\'s own live flight-schedule table shows only short, clustered windows (e.g. 06/09/26-27/09/26, 03/09/26-22/10/26) -- genuine, dated schedule evidence of a real seasonal pattern, not a generic tourism-content field. First formal cadence classification: RECENT / CHANGING (30-day window). Route Verification Recovery Batch 1 (5 October 2026): the current Glasgow Bodrum schedule was reread and still lists seasonal direct Jet2 service, including published October 2026 dates, with approximately 4h33 flight duration. No broader operating-day claim is added.',
    },
    airlineVerifications: [{
      airlineSlug: 'jet2',
      status: 'verified',
      sourceName: "Glasgow Airport's current Bodrum destination schedule",
      sourceUrl: 'https://www.glasgowairport.com/destinations/bodrum/',
      verifiedDate: '2026-10-05',
      reviewDueDate: '2026-11-04',
      effectivePeriod: 'Published summer 2026 date ranges',
      supportedClaim: 'Lists seasonal direct Jet2 service from Glasgow to Bodrum for published dates.',
      remainingUncertainty: 'Exact operating dates and frequency vary by schedule.',
    }],
    intro:
      'Glasgow Airport currently lists seasonal direct Jet2 service to Bodrum. It publishes an approximate flight duration of 4h33, but check the exact date and operating day before booking.',
    bookingWindowNote:
      'This guide is route context, not a booking prediction. Check the seasonal schedule, duration, fare conditions and baggage terms before booking.',
    peakPeriodIds: [],
  },
  {
    slug: 'bristol-antalya',
    airportSlug: 'bristol',
    destinationSlug: 'antalya',
    flightTime: 'Published duration not listed on Bristol Airport\'s route page; check the exact flight for your dates',
    frequency: 'Bristol Airport\'s own page states the route operates all year round, up to 18 times a week. Airlines listed on the route include easyJet, TUI, Jet2.com and SunExpress',
    airlineSlugs: ['easyjet', 'tui', 'jet2', 'sunexpress'],
    isDirect: true,
    verification: {
      status: 'verified',
      sourceName: "Bristol Airport's current Antalya destination page",
      sourceUrl: 'https://www.bristolairport.co.uk/where-can-i-fly/destinations/europe/turkey/antalya/',
      verifiedDate: '2026-09-04',
      reviewDueDate: '2026-12-03',
      note: 'Rolling Reverification Batch 6 (4 September 2026): a genuine evidence upgrade -- Bristol Airport\'s own page states plainly "We fly: All year round" and "Fly up to 18 times a week", and its airlines section names easyJet, TUI, Jet2.com and SunExpress. All four are in the airline catalogue (data/airlines.ts) and are added to airlineSlugs. Reclassified STABLE (90-day window) on the airport\'s own explicit "all year round" and 18x-weekly statement, matching the standard already applied to bristol-faro and bristol-rome. Corrected on PR review (public-copy semantic check): the route-level "all year round, 18x weekly" claim and the roster of four named airlines are two separate facts from two separate fields on the source page, not one combined sentence -- public copy is worded to keep them separate rather than imply each individual airline flies year-round or 18 times a week.',
    },
    airlineVerifications: ['easyjet', 'tui', 'jet2', 'sunexpress'].map((airlineSlug) => ({
      airlineSlug,
      status: 'verified' as const,
      sourceName: "Bristol Airport's current Antalya destination page",
      sourceUrl: 'https://www.bristolairport.co.uk/where-can-i-fly/destinations/europe/turkey/antalya/',
      verifiedDate: '2026-09-04',
      reviewDueDate: '2026-12-03',
      effectivePeriod: 'Current at access',
      supportedClaim: 'Named as an operator on Bristol Airport\'s own destination page, for a route the airport states operates all year round -- not a claim that this specific airline individually flies year-round.',
      remainingUncertainty: 'Exact daily frequency split between operators and duration are not stated on this page.',
    })),
    intro:
      "Bristol Airport's own page says this route operates all year round, up to 18 times a week. Airlines listed on the route include easyJet, TUI, Jet2.com and SunExpress. Exact duration and the airline for your specific date still vary, so check the exact flight before booking.",
    bookingWindowNote:
      'This guide is route context, not a booking prediction. Check the exact service, duration, fare conditions and baggage terms before booking.',
    peakPeriodIds: [],
  },
  {
    slug: 'bristol-dalaman',
    airportSlug: 'bristol',
    destinationSlug: 'dalaman',
    flightTime: 'Published duration not listed on Bristol Airport\'s route page; check the exact flight for your dates',
    frequency: 'Bristol Airport\'s own page states it flies daily from March to November (summer only), with easyJet, TUI and Jet2.com',
    airlineSlugs: ['easyjet', 'tui', 'jet2'],
    isDirect: true,
    verification: {
      status: 'verified',
      sourceName: "Bristol Airport's current Dalaman destination page",
      sourceUrl: 'https://www.bristolairport.co.uk/where-can-i-fly/destinations/europe/turkey/dalaman/',
      verifiedDate: '2026-10-05',
      reviewDueDate: '2026-11-04',
      note: 'Rolling Reverification Batch 6 (4 September 2026): a genuine evidence upgrade -- Bristol Airport\'s own page states plainly "We fly: Summer only" and "Fly daily, Mar - Nov", and its airlines section names easyJet, TUI and Jet2.com. All three are in the airline catalogue (data/airlines.ts) and are added to airlineSlugs. Unlike bristol-faro/bristol-rome/bristol-antalya (all "All year round"), this is the airport\'s own explicit, real, route-specific service-seasonality statement -- not a generic tourism High/Low field. Reclassified RECENT / CHANGING (30-day window) on this genuine signal. Route Verification Recovery Batch 1 (5 October 2026): the official Bristol Dalaman page was reread and still states summer-only service, daily March-November operation and names easyJet, TUI and Jet2.com. No stronger operator-frequency split is added.',
    },
    airlineVerifications: ['easyjet', 'tui', 'jet2'].map((airlineSlug) => ({
      airlineSlug,
      status: 'verified' as const,
      sourceName: "Bristol Airport's current Dalaman destination page",
      sourceUrl: 'https://www.bristolairport.co.uk/where-can-i-fly/destinations/europe/turkey/dalaman/',
      verifiedDate: '2026-10-05',
      reviewDueDate: '2026-11-04',
      effectivePeriod: 'March-November, per the airport\'s own summer-only statement',
      supportedClaim: 'Named as flying direct from Bristol to Dalaman, daily, March to November, on the airport\'s own destination page.',
      remainingUncertainty: 'Exact daily frequency split between operators and duration are not stated on this page.',
    })),
    intro:
      "Bristol Airport's own page says it flies direct to Dalaman daily from March to November (summer only), naming easyJet, TUI and Jet2.com among its operators. Exact duration and the airline for your specific date still vary, so check the exact flight before booking.",
    bookingWindowNote:
      'This guide is route context, not a booking prediction. Check the seasonal schedule, duration, fare conditions and baggage terms before booking.',
    peakPeriodIds: [],
  },
  {
    slug: 'newcastle-dalaman',
    airportSlug: 'newcastle',
    destinationSlug: 'dalaman',
    flightTime: 'Duration not listed by Newcastle Airport; check the exact flight for your dates',
    frequency: 'SunExpress publishes multiple weekly summer flights; exact dates and frequency vary',
    airlineSlugs: ['sunexpress'],
    isDirect: true,
    verification: {
      status: 'verified',
      sourceName: "Newcastle Airport's current airline directory",
      sourceUrl: 'https://www.newcastleairport.com/our-destinations/our-airlines/',
      verifiedDate: '2026-10-05',
      reviewDueDate: '2026-11-04',
      note: 'Newcastle Airport states that SunExpress flies multiple times a week during summer to Dalaman. The reviewed current page does not publish a fixed frequency or duration, so check the exact date and itinerary before booking. Rolling Reverification Batch 6 (4 September 2026): reconfirmed via the same primary source, still live, matching exactly -- "Fly multiple times a week during the summer to Antalya and Dalaman with SunExpress" is the airport\'s own current wording, unchanged. This is a genuine, real, airline-specific service-seasonality statement -- not a generic tourism field. First formal cadence classification: RECENT / CHANGING (30-day window). Route Verification Recovery Batch 1 (5 October 2026): the current Newcastle airline directory was reread and still states that SunExpress flies multiple times a week during summer to Dalaman. No fixed frequency or duration is added.',
    },
    airlineVerifications: [{
      airlineSlug: 'sunexpress',
      status: 'verified',
      sourceName: "Newcastle Airport's current airline directory",
      sourceUrl: 'https://www.newcastleairport.com/our-destinations/our-airlines/',
      verifiedDate: '2026-10-05',
      reviewDueDate: '2026-11-04',
      effectivePeriod: 'Current summer-service statement',
      supportedClaim: 'States that SunExpress flies multiple times a week in summer from Newcastle to Dalaman.',
      remainingUncertainty: 'Exact operating dates, frequency and duration vary by schedule.',
    }],
    intro:
      'Newcastle Airport currently describes SunExpress direct Dalaman service as running multiple times a week during summer. It does not publish a fixed duration or frequency on the reviewed page, so check the exact flight before booking.',
    bookingWindowNote:
      'This guide is route context, not a booking prediction. Check the seasonal schedule, duration, fare conditions and baggage terms before booking.',
    peakPeriodIds: [],
  },
  {
    slug: 'london-gatwick-istanbul',
    airportSlug: 'london-gatwick',
    destinationSlug: 'istanbul',
    flightTime: 'Duration not confirmed; check the exact flight for your dates',
    frequency: 'Pegasus publishes daily direct Gatwick to Istanbul Sabiha Gokcen service; exact departure times vary',
    airlineSlugs: ['pegasus'],
    isDirect: true,
    verification: {
      status: 'verified',
      sourceName: "Gatwick Airport media centre: Pegasus daily London Gatwick-Istanbul launch announcement",
      sourceUrl: 'https://www.mediacentre.gatwickairport.com/news/new-daily-flights-to-istanbul-from-london-gatwick-launch-with-pegasus-airlines-this-summer-2c983-40f32.html',
      verifiedDate: '2026-09-04',
      reviewDueDate: '2026-10-04',
      note: 'Route Intelligence Freshness rolling-review Batch 3 (4 September 2026): reconfirmed via the same primary source, still live, unchanged -- daily direct Pegasus service from Gatwick\'s South Terminal to Istanbul Sabiha Gökçen, dated 16 June 2026 (the inaugural flight date). Kept on RECENT / CHANGING (30-day window), not upgraded to STABLE -- this remains a comparatively young route (under 3 months old) with no independent reconfirmation yet beyond the launch announcement itself. Trip.com does not currently provide an exact airport-specific dateless handoff for this pair. B1 route re-verification Batch 2 (19 October 2026): AIRPORT INTEGRITY WARNING (first flagged as AIRPORT IDENTITY UNRESOLVED; the identity question is now settled). Founder ruling, 19 October 2026: this route is London Gatwick to Istanbul Airport (IST). Sabiha Gökçen (SAW) is a different airport and SAW fares can never verify or price this route. The frequency wording and Pegasus operator on this record still describe the Gatwick to Sabiha Gökçen service and must be corrected before re-verification. Gatwick’s own departures board on 19 October 2026 showed Pegasus PC1186 to “Istanbul” and Turkish Airlines TK1998 to “Istanbul - IST”. Fare archive for this route: nine observations. Five identify SAW: four are already methodology-excluded, but obs-lgw-ist-economy-20260818-8w-v1 (Pegasus, £162, profile london-gatwick-istanbul-saw) is NOT excluded and would publish if this route were reactivated. Four later observations identify IST. Nothing was changed here (no observation, slug, destination airport or operator). Unresolved: that observation must be excluded, ideally with an automatic landing-airport check, in a separate founder-approved airport-integrity correction before this route is reactivated; until then the route stays verification-pending.',
    },
    airlineVerifications: [{
      airlineSlug: 'pegasus',
      status: 'verified',
      sourceName: "Gatwick Airport media centre: Pegasus daily London Gatwick-Istanbul launch announcement",
      sourceUrl: 'https://www.mediacentre.gatwickairport.com/news/new-daily-flights-to-istanbul-from-london-gatwick-launch-with-pegasus-airlines-this-summer-2c983-40f32.html',
      verifiedDate: '2026-08-12',
      reviewDueDate: '2026-09-12',
      effectivePeriod: 'Service launched summer 2026',
      supportedClaim: 'Confirms daily direct Pegasus service from London Gatwick to Istanbul Sabiha Gokcen.',
      remainingUncertainty: 'Exact departure times and date availability vary by schedule.',
    }],
    intro:
      'Gatwick Airport announced daily direct Pegasus service to Istanbul Sabiha Gokcen for summer 2026. Check the airline and airport directly before booking.',
    bookingWindowNote:
      'This guide is route context, not a booking prediction. Check the exact airport, schedule, fare conditions and baggage terms before booking.',
    peakPeriodIds: [],
  },
  {
    slug: 'london-gatwick-antalya',
    airportSlug: 'london-gatwick',
    destinationSlug: 'antalya',
    flightTime: 'Duration not confirmed; check the exact flight for your dates',
    frequency: 'Seasonal direct service is published by Jet2 and SunExpress; exact dates and frequency vary',
    airlineSlugs: ['jet2', 'sunexpress'],
    isDirect: true,
    verification: {
      status: 'verified',
      sourceName: "Gatwick Airport current flight information, with the existing Jet2 summer 2026 route announcement",
      sourceUrl: 'https://www.gatwickairport.com/flights?destination=A',
      verifiedDate: '2026-10-05',
      reviewDueDate: '2026-11-04',
      note: 'Gatwick Airport states Jet2 operates three weekly direct Antalya flights in its summer 2026 programme. SunExpress also lists London Gatwick-Antalya in its current seasonal flight plan. Exact dates, frequency and duration vary, and Trip.com remains blocked for this airport-specific pair. Rolling Reverification Batch 6 (4 September 2026): reconfirmed the primary Jet2/Gatwick press release directly -- still live, unchanged, and the underlying Jet2 Gatwick base it describes (announced for March 2026) is now confirmed operational by this session\'s date. SunExpress\'s own flight-plan PDF remains inaccessible to this session\'s browser tooling (triggers a file download rather than rendering, same limitation as prior sessions) -- not bypassed. First formal cadence classification: RECENT / CHANGING (30-day window), matching the existing seasonal framing. Route Verification Recovery Batch 2 (5 October 2026): Gatwick\'s current official flight board was reread and showed multiple direct Antalya services on the live board. This reconfirms current direct route operation; no new operator, frequency or duration claim is added.',
    },
    airlineVerifications: [
      {
        airlineSlug: 'jet2', status: 'verified', sourceName: "Gatwick Airport Jet2 summer 2026 base announcement", sourceUrl: 'https://www.mediacentre.gatwickairport.com/news/london-gatwick-celebrates-arrival-of-jet2-becoming-airline-s-newest-airport-base-79203-40f32.html', verifiedDate: '2026-08-12', reviewDueDate: '2026-09-12', effectivePeriod: 'Summer 2026 programme', supportedClaim: 'Confirms three weekly direct Jet2 flights from Gatwick to Antalya in summer 2026.', remainingUncertainty: 'Exact dates and frequency vary by schedule.',
      },
      {
        airlineSlug: 'sunexpress', status: 'verified', sourceName: "SunExpress Summer 2026 flight plan", sourceUrl: 'https://static.sunexpress.com/media/wn1lmfyn/sxs-flightplan-s26-27nov_0126.pdf', verifiedDate: '2026-08-12', reviewDueDate: '2026-09-12', effectivePeriod: 'April-October 2026 published plan', supportedClaim: 'Lists London Gatwick-Antalya service in the current seasonal plan.', remainingUncertainty: 'Exact dates, frequency and duration can change within the season.',
      },
    ],
    intro:
      'Gatwick has published seasonal direct service to Antalya from Jet2 and SunExpress. Exact dates, frequency and duration vary by schedule.',
    bookingWindowNote:
      'This guide is route context, not a booking prediction. Check the exact seasonal schedule, fare conditions and baggage terms before booking.',
    peakPeriodIds: [],
  },
  {
    slug: 'london-gatwick-dalaman',
    airportSlug: 'london-gatwick',
    destinationSlug: 'dalaman',
    flightTime: 'Duration not confirmed; check the exact flight for your dates',
    frequency: 'Seasonal. SunExpress flew it in summer 2026 and has announced Summer 2027; it lists no winter 2026/27 Gatwick–Dalaman service',
    airlineSlugs: ['sunexpress'],
    isDirect: true,
    verification: {
      status: 'verified',
      sourceName: "SunExpress official UK network material and Summer 2026 flight plan",
      sourceUrl: 'https://www.sunexpress.com/en-gb/company/media-center/press-releases/sunexpress-named-official-airline-partner-of-crystal-palace-football-club/',
      verifiedDate: '2026-09-07',
      reviewDueDate: '2026-10-07',
      note: 'Route Verification Refresh, 12 September due-soon batch (7 September 2026): reconfirmed via the same primary source, still live and unchanged — the release still states plainly that fans can fly from London Gatwick to "Antalya, Dalaman and Izmir" in Türkiye. Exact dates, frequency and duration remain unpublished here; Trip.com remains blocked for this airport-specific pair. Classified RECENT/CHANGING (30-day window) — a seasonal Turkey service. B1 route re-verification Batch 2 (19 October 2026): the SunExpress Summer 2027 UK and Ireland schedule release of 6 October 2026 lists Gatwick-Dalaman; the SunExpress winter 2026/27 timetable (static.sunexpress.com/media/3bmmupmk/sunexpress_flight_connections_w2627_cw49-1.pdf, “Valid as of August 2026”, subject to change, retrieved 19 October 2026) lists no UK-Dalaman service. Gatwick’s board showed an easyJet departure to “Mugla” on 19 October, which could be Dalaman or Bodrum, so it is not relied on. Result: summer-only evidence; current operation INCONCLUSIVE. Record intentionally NOT re-dated: re-dating would immediately republish fare observations whose return legs have not been verified, so the route stays verification-pending until fare verification is completed.',
    },
    airlineVerifications: [{
      airlineSlug: 'sunexpress', status: 'verified', sourceName: "SunExpress official UK network material and Summer 2026 flight plan", sourceUrl: 'https://www.sunexpress.com/en-gb/company/media-center/press-releases/sunexpress-named-official-airline-partner-of-crystal-palace-football-club/', verifiedDate: '2026-09-07', reviewDueDate: '2026-10-07', effectivePeriod: 'Current seasonal UK network / summer 2026 plan', supportedClaim: 'Confirms nonstop SunExpress London Gatwick-Dalaman service.', remainingUncertainty: 'Exact dates, frequency and duration vary by schedule.',
    }],
    intro:
      'Gatwick–Dalaman is a seasonal SunExpress route. It ran in summer 2026 and is announced again for Summer 2027, but SunExpress’s winter 2026/27 timetable lists no Dalaman flights. Exact dates, frequency and duration vary.',
    bookingWindowNote:
      'This guide is route context, not a booking prediction. Check the exact seasonal schedule, fare conditions and baggage terms before booking.',
    peakPeriodIds: [],
  },
  {
    slug: 'london-gatwick-bodrum',
    airportSlug: 'london-gatwick',
    destinationSlug: 'bodrum',
    flightTime: 'Duration not confirmed; check the exact flight for your dates',
    frequency: 'Seasonal. SunExpress flew twice weekly in summer 2026 but lists Bodrum in neither its winter 2026/27 timetable nor its Summer 2027 UK schedule; current operators are not confirmed',
    airlineSlugs: [],
    isDirect: true,
    verification: {
      status: 'verified',
      sourceName: 'SunExpress official Summer 2026 UK network announcement',
      sourceUrl: 'https://www.sunexpress.com/en-gb/company/media-center/press-releases/sunexpress-expands-uk-route-network-for-summer-2026-with-launch-of-services-from-east-midlands/',
      verifiedDate: '2026-09-07',
      reviewDueDate: '2026-10-07',
      note: 'Route Verification Refresh, 12 September due-soon batch (7 September 2026): reconfirmed via the same primary source, still live and unchanged — the release still states "a twice weekly service to Bodrum from both London Gatwick and Manchester Airport". Exact operating days and duration remain unpublished here, and Trip.com remains blocked for this airport-specific pair. Classified RECENT/CHANGING (30-day window) — a seasonal Turkey service. B1 route re-verification Batch 2 (19 October 2026): the SunExpress Summer 2027 UK and Ireland schedule release of 6 October 2026 and the SunExpress winter 2026/27 timetable (static.sunexpress.com/media/3bmmupmk/sunexpress_flight_connections_w2627_cw49-1.pdf, “Valid as of August 2026”, subject to change, retrieved 19 October 2026) list no UK-Bodrum service, so SunExpress was removed as a current operator; its summer 2026 twice-weekly service is kept here as dated history (previous airline verification: SunExpress Summer 2026 announcement, verified 7 September 2026, review due 7 October 2026). No Bodrum departure was identified on Gatwick’s board on 19 October. Result: INCONCLUSIVE for current operators. Record intentionally NOT re-dated: re-dating would immediately republish fare observations whose return legs have not been verified, so the route stays verification-pending until fare verification is completed.',
    },
    // airlineVerifications for SunExpress (Summer 2026 programme, verified
    // 7 Sep 2026, due 7 Oct 2026) removed in B1 Batch 2: SunExpress lists no
    // Bodrum service for winter 2026/27 or Summer 2027. The dated history is
    // kept in the verification note below.
    intro:
      'Gatwick–Bodrum is a seasonal route. SunExpress flew it twice weekly in summer 2026 but has not listed it for winter 2026/27 or Summer 2027, and other operators are not yet confirmed. Check the exact airline and itinerary before booking.',
    bookingWindowNote:
      'This guide is route context, not a booking prediction. Check the seasonal schedule, fare conditions and baggage terms before booking.',
    peakPeriodIds: [],
  },
  {
    slug: 'london-gatwick-izmir',
    airportSlug: 'london-gatwick',
    destinationSlug: 'izmir',
    flightTime: 'Duration not confirmed; check the exact flight for your dates',
    frequency: 'Seasonal. SunExpress flew it in its April-October 2026 plan (a departure was seen on 19 October 2026) and has announced Summer 2027; it lists no winter 2026/27 Gatwick–Izmir service',
    airlineSlugs: ['sunexpress'],
    isDirect: true,
    verification: {
      status: 'verified',
      sourceName: 'SunExpress official Summer 2026 flight plan, corroborated by current Crystal Palace F.C. partnership press release',
      sourceUrl: 'https://static.sunexpress.com/media/wn1lmfyn/sxs-flightplan-s26-27nov_0126.pdf',
      verifiedDate: '2026-09-07',
      reviewDueDate: '2026-10-07',
      note: 'Route Verification Refresh, 12 September due-soon batch (7 September 2026): the flight-plan PDF downloads rather than renders in-browser and was not independently re-read this session. SunExpress\'s own current Crystal Palace F.C. partnership press release (https://www.sunexpress.com/en-gb/company/media-center/press-releases/sunexpress-named-official-airline-partner-of-crystal-palace-football-club/), checked live this session, independently reconfirms Izmir remains a current London Gatwick Turkey destination ("from where fans can fly to holiday destinations across Türkiye including Antalya, Dalaman and Izmir"). No fixed frequency or duration is published in either reviewed source, and Trip.com remains blocked for this airport-specific pair. Classified RECENT/CHANGING (30-day window) — a seasonal Turkey service. B1 route re-verification Batch 2 (19 October 2026): Gatwick’s own departures board showed SunExpress XQ883 to Izmir at 19:05 on 19 October 2026. The SunExpress Summer 2027 UK and Ireland schedule release of 6 October 2026 lists Gatwick-Izmir; the SunExpress winter 2026/27 timetable (static.sunexpress.com/media/3bmmupmk/sunexpress_flight_connections_w2627_cw49-1.pdf, “Valid as of August 2026”, subject to change, retrieved 19 October 2026) lists Izmir only from London Stansted. Result: summer-only evidence; December service not supported. Record intentionally NOT re-dated: re-dating would immediately republish fare observations whose return legs have not been verified, so the route stays verification-pending until fare verification is completed.',
    },
    airlineVerifications: [{
      airlineSlug: 'sunexpress', status: 'verified', sourceName: 'SunExpress official Summer 2026 flight plan, corroborated by current Crystal Palace F.C. partnership press release', sourceUrl: 'https://static.sunexpress.com/media/wn1lmfyn/sxs-flightplan-s26-27nov_0126.pdf', verifiedDate: '2026-09-07', reviewDueDate: '2026-10-07', effectivePeriod: 'April-October 2026 published plan', supportedClaim: 'Lists seasonal direct SunExpress service from London Gatwick to Izmir.', remainingUncertainty: 'Exact frequency, dates and duration vary by schedule.',
    }],
    intro:
      'Gatwick–Izmir is a seasonal SunExpress route. It ran in SunExpress’s April-October 2026 plan and is announced again for Summer 2027, but SunExpress’s winter 2026/27 timetable lists Izmir only from London Stansted, not Gatwick. Exact dates, frequency and duration vary.',
    bookingWindowNote:
      'This guide is route context, not a booking prediction. Check the seasonal schedule, fare conditions and baggage terms before booking.',
    peakPeriodIds: [],
  },
  {
    slug: 'manchester-marrakech',
    airportSlug: 'manchester',
    destinationSlug: 'marrakech',
    flightTime: 'Published flight time: 4h from Manchester Airport; check the exact flight for your dates',
    frequency: 'Current direct options are published by Manchester Airport and Jet2; exact dates and frequency vary',
    airlineSlugs: ['jet2'],
    isDirect: true,
    verification: {
      status: 'verified',
      sourceName: "Manchester Airport's current Marrakesh destination page, corroborated by Jet2's Manchester–Marrakech booking page",
      sourceUrl: 'https://www.manchesterairport.co.uk/destinations-and-guides/marrakesh/',
      verifiedDate: '2026-09-07',
      reviewDueDate: '2026-12-06',
      note: 'Route Verification Refresh, 12 September due-soon batch (7 September 2026): a genuine evidence upgrade — Manchester Airport\'s own destination page lists Marrakesh under all four of its Holiday Type categories, including both "Summer Sun" AND "Winter Sun" (unlike the Turkey beach routes at this airport, which are explicitly summer-only), affirmatively indicating a year-round service rather than a seasonal one. The same page reconfirms the existing 4-hour flight time, unchanged. Jet2\'s own site presented a bot-challenge page this session and was not independently re-checked; its prior confirmation is retained unchanged. Reclassified STABLE (90-day window) on the strength of this genuine year-round signal, matching the reasoning already used for Glasgow-Antalya (Rolling Reverification Batch 5).',
    },
    intro:
      'Current airline and airport evidence supports direct Manchester–Marrakech service. Manchester Airport publishes a four-hour planning figure and Jet2 shows current route options, but exact dates, operating days and timings vary, so check your itinerary before booking.',
    bookingWindowNote:
      'This guide is route context, not a booking prediction. Check the exact service, duration, fare conditions and baggage terms before booking.',
    peakPeriodIds: [],
  },
  {
    slug: 'bristol-marrakech',
    airportSlug: 'bristol',
    destinationSlug: 'marrakech',
    flightTime: 'Published duration not listed by Bristol Airport; check the exact flight for your dates',
    frequency: 'Bristol Airport names easyJet and TUI as operators, up to four flights a week, all year round, on Mon-Sat; exact operating days vary by schedule',
    airlineSlugs: ['easyjet', 'tui'],
    isDirect: true,
    verification: {
      status: 'verified',
      sourceName: "Bristol Airport's current Marrakech destination page",
      sourceUrl: 'https://www.bristolairport.co.uk/where-can-i-fly/destinations/africa/morocco/marrakech/',
      verifiedDate: '2026-09-07',
      reviewDueDate: '2026-12-06',
      note: 'Route Verification Refresh, 12 September due-soon batch (7 September 2026): a genuine evidence upgrade — the page names easyJet and TUI as current operators (previously recorded with no named operator), explicitly states "We fly: All year round" and "Flight days: Mon, Tue, Wed, Thur, Fri & Sat", and repeats "Fly up to 4 times week". Both operators are in the airline catalogue (data/airlines.ts) and are added to airlineSlugs. Reclassified STABLE (90-day window) on the combination of an explicit "all year round" statement from the airport\'s own page and two named, established operators — affirmatively ruling out seasonal instability, matching the reasoning already used for Glasgow-Antalya (Rolling Reverification Batch 5).',
    },
    airlineVerifications: ['easyjet', 'tui'].map((airlineSlug) => ({
      airlineSlug,
      status: 'verified' as const,
      sourceName: "Bristol Airport's current Marrakech destination page",
      sourceUrl: 'https://www.bristolairport.co.uk/where-can-i-fly/destinations/africa/morocco/marrakech/',
      verifiedDate: '2026-09-07',
      reviewDueDate: '2026-12-06',
      effectivePeriod: 'Current at access',
      supportedClaim: 'Named as flying direct from Bristol to Marrakech, all year round, on the airport\'s own destination page.',
      remainingUncertainty: 'Exact dates and duration are not stated on this page.',
    })),
    intro:
      'Bristol Airport names easyJet and TUI as operators for its direct, year-round Marrakech service, with up to four flights a week on Monday to Saturday. Exact operating days, duration and fare conditions remain date-specific, so check your flight before booking.',
    bookingWindowNote:
      'This guide is route context, not a booking prediction. Check the exact service, duration, fare conditions and baggage terms before booking.',
    peakPeriodIds: [],
  },
  {
    slug: 'london-gatwick-marrakech',
    airportSlug: 'london-gatwick',
    destinationSlug: 'marrakech',
    flightTime: 'Duration not confirmed; check the exact flight for your dates',
    frequency: 'London Gatwick\'s own live flight board names easyJet as a current operator, with at least two flights on a single day observed; exact frequency and dates vary',
    airlineSlugs: ['easyjet'],
    isDirect: true,
    verification: {
      status: 'verified',
      sourceName: "London Gatwick's own live flight-search system",
      sourceUrl: 'https://www.gatwickairport.com/flights?destination=D',
      verifiedDate: '2026-09-08',
      reviewDueDate: '2026-10-08',
      note: 'Route Verification 12 September final five (8 September 2026): resolves the stale-evidence problem flagged on 7 September -- Gatwick\'s own live flight-search system (the same system behind its public flight-status page), queried directly today, returns two live scheduled easyJet flights to Marrakech: EZY8705 (05:40) and EZY8709 (08:55), both North Terminal. This is real, current, operational flight-board evidence, not the 19 May 2025 static press release this record previously relied on, and confirms a genuinely current nonstop service is actually operating today, with easyJet named as the operator for the first time on real evidence (added to airlineSlugs). Classified RECENT/CHANGING (30-day window) -- a first-ever genuine continuity confirmation for this specific route, matching the treatment already used for the equivalent Leeds Bradford Turkey routes reverified the same day.',
    },
    airlineVerifications: [{
      airlineSlug: 'easyjet',
      status: 'verified' as const,
      sourceName: "London Gatwick's own live flight-search system",
      sourceUrl: 'https://www.gatwickairport.com/flights?destination=D',
      verifiedDate: '2026-09-08',
      reviewDueDate: '2026-10-08',
      effectivePeriod: 'Live flights EZY8705 and EZY8709, 8 September 2026',
      supportedClaim: 'Operates at least two real, current, scheduled direct flights from London Gatwick to Marrakech on the same day, confirmed on the airport\'s own live flight-search system.',
      remainingUncertainty: 'Exact weekly frequency and duration are not stated by this source.',
    }],
    intro:
      'London Gatwick\'s own live flight board confirms current direct easyJet service to Marrakech, with more than one flight observed on the same day. Exact frequency and duration remain date-specific, so check the exact flight before booking.',
    bookingWindowNote:
      'This guide is route context, not a booking prediction. Check the exact service, duration, fare conditions and baggage terms before booking.',
    peakPeriodIds: [],
  },
  {
    slug: 'manchester-agadir',
    airportSlug: 'manchester',
    destinationSlug: 'agadir',
    flightTime: 'Published flight time: 3h 55m from Manchester Airport; individual flights can differ',
    frequency: 'Direct service is currently published by Manchester Airport and airline booking pages; exact dates and frequency vary',
    airlineSlugs: ['jet2', 'easyjet'],
    isDirect: true,
    verification: {
      status: 'verified',
      sourceName: "Manchester Airport's current Morocco and destinations information",
      sourceUrl: 'https://www.manchesterairport.co.uk/destinations-and-guides/morocco-video/',
      verifiedDate: '2026-10-04',
      reviewDueDate: '2026-11-03',
      note: 'Portfolio truth review (4 October 2026): Manchester Airport\'s current Morocco page explicitly identifies AGA as Agadir, presents an active Flights to Agadir action, and its current A-Z destinations list includes Agadir. This reconfirms the destination pairing only. The page does not establish the exact operator split or frequency, so those remain itinerary-specific; the prior 3h55 planning figure is not used as new evidence in this review.',
    },
    intro:
      'Current airport and airline evidence supports direct Manchester–Agadir service. Manchester Airport publishes a 3h55 planning figure, but exact dates, operating airline and timing vary, so check the full itinerary before booking.',
    bookingWindowNote:
      'This guide is route context, not a booking prediction. Check the exact service, duration, fare conditions and baggage terms before booking.',
    peakPeriodIds: [],
  },
  {
    slug: 'birmingham-agadir',
    airportSlug: 'birmingham',
    destinationSlug: 'agadir',
    flightTime: 'Approximate published flight time: 3h 30m from Birmingham Airport',
    frequency: 'Direct service is listed by Birmingham Airport; exact dates and frequency vary by schedule',
    airlineSlugs: ['ryanair', 'easyjet'],
    isDirect: true,
    verification: {
      status: 'verified',
      sourceName: "Birmingham Airport's current Agadir destination page and 2026 route announcement",
      sourceUrl: 'https://airport.birminghamairport.co.uk/destinations/where-we-fly/agadir/',
      verifiedDate: '2026-10-05',
      reviewDueDate: '2026-11-04',
      note: 'Route Intelligence Freshness rolling-review Batch 3 (4 September 2026): reconfirmed via the same primary source, still live, matching exactly -- 3h30m, Ryanair named as the current direct operator. easyJet\'s winter-2026 service (from a separate April 2026 announcement, not independently re-observed on the destinations page this session) is retained as previously recorded, not newly reconfirmed. Corrected on PR review (cadence validation) from an initial STABLE call to RECENT/CHANGING, then corrected again on a second PR review (4 September 2026 evidence-discipline check): the original rationale cited the destination page\'s own "Seasons: High = June-August; Low = November-February" field and an unsourced "genuinely mixed UK winter-sun/summer travel pattern" generalisation -- both withdrawn. The field is generic tourism content (proven via Birmingham\'s Istanbul page, a genuinely year-round route that carries the identical field), and the "mixed travel pattern" claim was never independently sourced, the same category of tourism-demand generalisation already rejected elsewhere in this project. The classification is unchanged, but now rests solely on a genuine, independent signal: easyJet\'s own winter-2026 service launch is a real, dated, operator-specific recent-launch fact, which the locked cadence policy explicitly treats as a RECENT/CHANGING trigger regardless of any tourism-season framing. Kept RECENT/CHANGING (30-day window) on this basis alone. Route Verification Recovery Batch 1 (5 October 2026): the official Birmingham Agadir destination page was reread and still lists direct service with an approximate 3h30 flight time and Ryanair; the separately published Birmingham announcement supports the announced winter 2026 easyJet service. No stronger frequency or year-round claim is added.',
    },
    intro:
      'Birmingham Airport currently lists direct Agadir service and publishes an approximate flight time of 3h30. Ryanair is listed on the destination page, while a new easyJet service is announced for winter 2026. Check the exact date and airline before booking.',
    bookingWindowNote:
      'This guide is route context, not a booking prediction. Check the exact service, duration, fare conditions and baggage terms before booking.',
    peakPeriodIds: [],
  },
  {
    slug: 'london-gatwick-agadir',
    airportSlug: 'london-gatwick',
    destinationSlug: 'agadir',
    flightTime: 'Just under 4h (British Airways); check the exact flight for your dates',
    frequency: 'Current easyJet timetable shows bookable nonstop dates from late September through November 2026; British Airways also publishes direct Gatwick–Agadir service. Exact operating days vary',
    airlineSlugs: ['easyjet', 'british-airways'],
    isDirect: true,
    verification: {
      status: 'verified',
      sourceName: "easyJet's current London Gatwick–Agadir booking timetable, corroborated by British Airways' current Agadir route page",
      sourceUrl: 'https://stafftravel.easyjet.com/en/cheap-flights/London-Gatwick/Agadir',
      verifiedDate: '2026-09-08',
      reviewDueDate: '2026-10-08',
      note: 'Route Verification final seasonal/current-bookability attempt (8 September 2026): easyJet\'s current booking timetable lists bookable nonstop LGW–AGA flight 8703 on multiple dates from 29 September through 31 October 2026, with additional 8711 service shown on selected October dates. British Airways\' current Agadir route page independently says it flies direct from London Gatwick to Agadir and gives a just-under-four-hour flight time. This establishes current scheduled/bookable nonstop service while showing that operating days vary; exact weekly frequency is not inferred. Classified RECENT/CHANGING (30-day window) because the live timetable proves continuity but the route is date-specific and seasonal in its observed pattern. Trip.com remains unavailable for an airport-specific dateless handoff.',
    },
    airlineVerifications: [
      {
        airlineSlug: 'easyjet',
        status: 'verified' as const,
        sourceName: "easyJet's current London Gatwick–Agadir booking timetable",
        sourceUrl: 'https://stafftravel.easyjet.com/en/cheap-flights/London-Gatwick/Agadir',
        verifiedDate: '2026-09-08',
        reviewDueDate: '2026-10-08',
        effectivePeriod: 'Bookable nonstop flight 8703 on multiple dates 29 September–31 October 2026; flight 8711 also shown on selected October dates',
        supportedClaim: 'easyJet currently publishes bookable nonstop London Gatwick–Agadir service on selected dates.',
        remainingUncertainty: 'Exact weekly frequency and future operating dates are date-specific and may change.',
      },
      {
        airlineSlug: 'british-airways',
        status: 'verified' as const,
        sourceName: "British Airways' current Agadir route page",
        sourceUrl: 'https://www.britishairways.com/content/flights/morocco/agadir',
        verifiedDate: '2026-09-08',
        reviewDueDate: '2026-10-08',
        effectivePeriod: 'Current route page accessed 8 September 2026',
        supportedClaim: 'British Airways currently describes direct London Gatwick–Agadir service and a flight time just under four hours.',
        remainingUncertainty: 'The page does not state operating dates or frequency.',
      },
    ],
    intro:
      'Current easyJet and British Airways evidence supports direct London Gatwick–Agadir service, with easyJet publishing bookable dates from late September 2026. Exact operators, dates, frequency and duration vary by schedule, so check the specific flight before booking.',
    bookingWindowNote:
      'This guide is route context, not a booking prediction. Check the exact service, duration, fare conditions and baggage terms before booking.',
    peakPeriodIds: [],
  },
  {
    slug: 'london-heathrow-casablanca',
    airportSlug: 'london-heathrow',
    destinationSlug: 'casablanca',
    flightTime: 'Duration not confirmed; check the exact flight for your dates',
    frequency: 'Royal Air Maroc publishes Heathrow–Casablanca options; exact dates and frequency vary',
    airlineSlugs: [],
    isDirect: true,
    verification: {
      status: 'verified',
      sourceName: "Royal Air Maroc's current London–Casablanca booking page",
      sourceUrl: 'https://www.royalairmaroc.com/en_gb/flights-from-london-to-casablanca',
      verifiedDate: '2026-09-07',
      reviewDueDate: '2026-10-07',
      note: 'Route Verification Refresh, 12 September due-soon batch (7 September 2026): reconfirmed via the same primary source, still live. A genuine current LHR-CMN fare option still appears in the page\'s live fare calendar today, confirming Heathrow-Casablanca service continues to exist. A material new observation, however: Stansted (STN) and Gatwick (LGW) city-pair labels now appear far more often in the same live calendar (9 and 5 occurrences respectively, versus 1 for LHR, at a comparatively lower price point), which was not noted in the prior evidence and suggests Royal Air Maroc may now be prioritising other London airports over Heathrow for this route. Heathrow\'s own airline/terminal listing (the prior corroborating source) returned a 404 on every URL attempted this session and was not independently re-checked. Classified RECENT/CHANGING (30-day window) on the strength of this genuine relative-prominence shift across London airports -- not a contradiction of the Heathrow claim itself, but a real volatility signal worth a shorter review window.',
    },
    intro:
      'Royal Air Maroc currently publishes London Heathrow–Casablanca options, with Heathrow identifying Casablanca as a Royal Air Maroc destination from Terminal 4. Check the exact date, itinerary, duration and fare before booking.',
    bookingWindowNote:
      'This guide is route context, not a booking prediction. Check the exact service, duration, fare conditions and baggage terms before booking.',
    peakPeriodIds: [],
  },
  {
    slug: 'london-gatwick-tangier',
    airportSlug: 'london-gatwick',
    destinationSlug: 'tangier',
    flightTime: 'Duration not confirmed; check the exact flight for your dates',
    frequency: 'Gatwick publishes direct Tangier service; exact operators, dates and frequency vary',
    airlineSlugs: [],
    isDirect: true,
    verification: {
      status: 'verified',
      sourceName: "London Gatwick's published Africa route table",
      sourceUrl: 'https://www.mediacentre.gatwickairport.com/news/london-gatwick-grows-african-connectivity-with-only-uk-to-uganda-service-a35e1-40f32.html',
      verifiedDate: '2026-09-03',
      reviewDueDate: '2026-12-02',
      note: 'Route Intelligence Freshness rolling-review Batch 2 (3 September 2026): reconfirmed via the same source, still live. This session\'s check read the source\'s own route table in full for the first time and found a specific, dated operator and frequency figure not previously extracted: "Tangier, Morocco -- Air Arabia -- 6 x weekly". Air Arabia is not currently in data/airlines.ts, so this evidence is recorded here rather than added to airlineSlugs/frequency/intro in this routine metadata refresh -- adding a new airline catalog entry is a separate decision, out of scope for a reconfirmation pass. Reclassified STABLE (90-day window) on the strength of this specific, dated frequency figure. Exact operator/duration confirmation for a public claim remains a follow-up if Air Arabia is added to the airline catalog.',
    },
    intro:
      'London Gatwick publishes direct service to Tangier. Exact operators, dates, frequency and duration vary by schedule, so check the specific flight before booking.',
    bookingWindowNote:
      'This guide is route context, not a booking prediction. Check the exact service, duration, fare conditions and baggage terms before booking.',
    peakPeriodIds: [],
  },
  {
    slug: 'manchester-lahore',
    airportSlug: 'manchester',
    destinationSlug: 'lahore',
    flightTime: '8h direct',
    frequency: '1x weekly direct, on Wednesdays, per Manchester Airport. Check PIA for your exact date.',
    airlineSlugs: ['pia'],
    isDirect: true,
    verification: {
      status: 'verified',
      sourceName: "Manchester Airport's 26 October 2026 PIA service announcement and current Lahore guide",
      sourceUrl: 'https://mediacentre.manchesterairport.co.uk/pia-hits-100000-passenger-milestone-as-it-marks-12-months-of-direct-services-to-pakistan-from-manchester-airport/',
      verifiedDate: '2026-11-03',
      reviewDueDate: '2026-12-03',
      note: "Re-verified 3 November 2026. Manchester Airport's 26 October 2026 announcement (https://mediacentre.manchesterairport.co.uk/pia-hits-100000-passenger-milestone-as-it-marks-12-months-of-direct-services-to-pakistan-from-manchester-airport/), read directly today, confirms PIA operates both direct Pakistan routes and specifies Lahore once weekly on Wednesdays. Its current Lahore guide (https://www.manchesterairport.co.uk/destinations-and-guides/lahore/), also read in the browser today, explicitly describes direct flights taking around eight hours; this supports the existing planning duration. Exact dates and times still require PIA confirmation. RECENT / CHANGING, 30 days: review due 3 December 2026. Evidence boundaries: docs/project-control/route-evidence/priority-route-review-2026-11-03.md. Previous verification history follows. " +
        'Route Verification Maintenance (13 October 2026): Manchester Airport\'s official Lahore destination guide continues to identify direct Manchester–Lahore flights at around eight hours and PIA as the nonstop operator. Its official 19 May 2026 route announcement states that direct PIA service was to begin on 3 July 2026 (https://mediacentre.manchesterairport.co.uk/a-dozen-new-routes-are-launching-from-manchester-airport-this-summer--from-med-beach-hotspots-to-major-global-hubs/). These airport sources support the existing direct-service claim. They do not establish current operating days or frequency, so the public frequency remains explicitly unconfirmed. Classified RECENT/CHANGING (30-day review cadence); no schedule or frequency claim was added.',
    },
    // SEO Domination Batch 1B (23 Aug 2026): re-targets "business class to
    // lahore" now that the evidence gate from the 22 Aug attempt
    // (see f0a36f3's removal, and the "EVIDENCE REQUIRED BEFORE SEO
    // OPTIMISATION" note this comment replaces) is genuinely met — Business
    // Fare Evidence Batch 1 (PR #166) logged a real, current, publishable
    // Business observation for this route (obs-man-lhe-business-20260822-8w-v1,
    // £3,051), and PR #167 fixed the generic Fare Signal so this route's own
    // Economy signal (£628) still leads, never displaced by the newer
    // Business check. manchester-lahore is the canonical primary for this
    // query (working Trip.com CTA; london-heathrow-lahore stays on its
    // default metadata to avoid cannibalisation — see
    // tests/seo-domination-batch-1b.test.ts). Deliberately does NOT target
    // "best"/"cheapest" business class to lahore: the tracked £3,051 fare is
    // a 3-stop self-transfer itinerary priced above the live UK SERP's own
    // ~£1,700–£2,500 range, not a "best" result by any honest metric.
    // Deliberately does NOT claim the tracked fare is PIA or direct — PIA's
    // own direct Manchester–Lahore service (re-verified 14 Aug 2026,
    // reviewDueDate 14 Sep 2026, no route-status-events override) is a
    // completely different, non-self-transfer journey from the evidenced
    // Business fare. Founder correction (23 Aug 2026, PR #168 review):
    // the original "Direct vs Connecting" phrasing reads too easily as
    // "direct Business Class vs connecting Business Class" — a
    // cabin-specific claim about the direct service itself the evidence
    // never established (PIA's own direct-route confirmation says
    // nothing about cabin). "Fare & Direct Route" grammatically
    // separates the two nouns (a fare, and a route fact) instead of
    // reading as two variants of one thing. Character budget: 53 chars +
    // the automatic " | JetStash" suffix = 64, under the site's own ≤65
    // guideline ceiling.
    // 4 Oct 2026 funnel audit: 90-day Search Console shows 15 queries for this
    // page, none about Business Class (all generic route/direct/PIA queries),
    // and every UK SERP result leads with "Flights". Title now matches that
    // demand; the Business fare is still described in seoDescription.
    seoTitle: 'Manchester–Lahore Flights: Fare & Direct Route',
    seoDescription:
      'PIA operates Manchester–Lahore direct. JetStash separately tracks a connecting Business Class fare, and shows how it differs from the direct route service.',
    businessClarity: {
      routeServiceSummary: "PIA operates Manchester–Lahore direct (confirmed via Manchester Airport's own announcement, re-verified 3 November 2026).",
      trackedFareShape: 'a self-transfer itinerary across five other airlines, with three stops each way',
      faqQuestion: "Are there direct flights from Manchester to Lahore, and is JetStash's tracked Business fare direct?",
      faqRouteServiceAnswer:
        "PIA operates Manchester to Lahore direct — confirmed via Manchester Airport's own announcement (re-verified 3 November 2026). You may see other sources suggesting no direct UK–Lahore flights exist; that doesn't match this primary-source evidence.",
    },
    intro:
      'The flagship Pakistan corridor from the North of England. PIA runs direct Manchester to Lahore services (confirmed via Manchester Airport\'s own announcement, launched 3 July 2026) — a direct service for the North West\'s Punjabi community, avoiding a Gulf connection, an extra layover, and a transfer point where baggage could go astray.',
    bookingWindowNote:
      'Outside Eid and the summer school holidays, this window tends to be less pressured. Fares on peak-period routes often move in the final weeks before Eid — if your dates are fixed, aim to book at least 3 months ahead. Planning guidance, not a fare prediction.',
    peakPeriodIds: ['eid-al-fitr', 'eid-al-adha', 'uk-summer-holidays', 'wedding-season'],
  },
  {
    slug: 'manchester-islamabad',
    airportSlug: 'manchester',
    destinationSlug: 'islamabad',
    // 3 November 2026: the current primary service source gives no duration;
    // the airport guide's 6h45m conflicts with the older tracking estimate.
    flightTime: 'Direct; check PIA for the scheduled duration',
    // 14 November 2026: Manchester Airport's own flight information shows the
    // days changed from 15 November (Mon/Thu/Fri/Sun); see verification.note.
    // 3 November 2026: Manchester Airport now confirms the existing weekdays
    // and four weekly departures in its 26 October announcement.
    frequency: '4x weekly direct. Typical days from 15 Nov 2026: Mon, Thu, Fri & Sun. Check PIA for your exact date.',
    airlineSlugs: ['pia'],
    isDirect: true,
    verification: {
      status: 'verified',
      sourceName: "Manchester Airport's own PK702 flight information (read 14 November 2026), its 26 October 2026 PIA service announcement and current PIA operator page",
      sourceUrl: 'https://www.manchesterairport.co.uk/departures/',
      verifiedDate: '2026-11-14',
      reviewDueDate: '2026-12-14',
      note: "Operating-day correction, re-verified 14 November 2026, after third-party listings disagreed with the stored days. Manchester Airport's own flight information (its PK702 departure itinerary pages, read 14 November 2026) lists PK702 departing Manchester at 19:00 on Sun 15, Mon 16, Thu 19, Fri 20, Sun 22, Mon 23, Thu 26, Fri 27, Sun 29 and Mon 30 November, and shows no PK702 on Sat 14, Tue 17, Wed 18, Sat 21, Tue 24, Wed 25 or Sat 28 November. FlightAware's PK702 history (read 14 November 2026) agrees: Thu 12 November was the last Manchester departure, with the next scheduled on Sun 15 November and none on Sat 14. The Mon/Tue/Thu/Sat pattern in the 26 October announcement and in earlier tracking therefore no longer matches the airport's flight information, which shows four weekly flights on Mon/Thu/Fri/Sun from 15 November. The number of weekly flights is unchanged. PIA's own booking site was blocked by a bot-verification page, so PIA's published schedule was not read and no booking search was submitted. The days stay a typical current pattern, not a guarantee, and the northern winter season may change them again, so this remains RECENT / CHANGING with a 30-day review. Previous verification follows. Re-verified 3 November 2026. Manchester Airport's 26 October 2026 announcement (https://mediacentre.manchesterairport.co.uk/pia-hits-100000-passenger-milestone-as-it-marks-12-months-of-direct-services-to-pakistan-from-manchester-airport/), read directly today, confirms PIA's direct Islamabad service has increased to four flights weekly, departing Manchester on Monday, Tuesday, Thursday and Saturday. The retained typical current pattern now has primary airport evidence, replacing reliance on secondary tracking alone; check PIA for the exact date. The airport's current PIA operator page was also read in the browser today and confirms nonstop Islamabad service. Neither source gives a duration. The current Islamabad guide publishes 6h45m, conflicting with the older 7.5-hour tracking estimate, so no numeric duration is renewed on the route or destination. PIA's homepage was blocked by security verification; no booking search was submitted. RECENT / CHANGING, 30 days: review due 3 December 2026. Evidence boundaries: docs/project-control/route-evidence/priority-route-review-2026-11-03.md. Previous verification history follows. " +
        'Re-verified 17 October 2026 after the 12 October review date lapsed and the route correctly failed closed to "Verification pending". Primary source: Manchester Airport\'s own PIA operator page (checked 17 October 2026; server Last-Modified 16 October 2026) states "From Manchester, PIA flies direct to Islamabad, providing a nonstop connection between the North of England and Pakistan. The route returned in 2025 after a five-year break", and that PIA uses Terminal 2. That page proves the operator, direct/nonstop status and current operation. It does NOT state frequency, operating days, duration or timings. Those rest on secondary operational flight-tracking evidence for PK702, checked 17 October 2026: FlightAware (flightaware.com/live/flight/PIA702/history) shows Manchester to Islamabad departures on Sat 3, Mon 5, Tue 6, Thu 8, Sat 10, Mon 12, Tue 13 and Thu 15 October with Sat 17 October scheduled, and FlightRadar24 (flightradar24.com/data/flights/pk702) lists 19, 20, 22 and 24 October, a consistent Mon/Tue/Thu/Sat 4x-weekly pattern, so the existing hedged frequency wording is retained as a typical current pattern, not a guarantee. The scheduled times shown (19:40 BST departure, 07:05 PKT arrival next day) give about 7h 25m and recent actual times were 6h 36m to 7h 26m, while the 13 September PIA fare record (obs-man-isb-economy-20260913-pia-direct-v1) showed 7h 45m for a 6 October departure, so the exact "7h 45m" is softened to "About 7½ hours", which both support. The northern winter schedule season begins 25 October 2026 and may change days or times, so this stays in the 30-day RECENT / CHANGING review category. Previous verification (12 September 2026, Manchester Airport media centre launch article of 6 October 2025 plus flight tracking) follows. Re-verified 12 September 2026, prompted by real MAN-ISB micro-seed user feedback asking which days the direct service actually runs. The prior 14 August check (2 weekly, per PIA\'s own homepage/news content) is superseded. PIA\'s own schedule/booking channel was inaccessible during this check (403 response), so the operating-day pattern is instead evidenced by current operational flight-tracking data for flight PK702 (flightaware.com/live/flight/PIA702, checked 12 September 2026) — not a primary operator source, but real completed and scheduled flight history: Manchester departures on Tue 1 Sep, Thu 3 Sep, Sat 5 Sep, Mon 7 Sep, Tue 8 Sep, Thu 10 Sep, Sat 12 Sep (en route) and Mon 14 Sep (scheduled), a consistent Mon/Tue/Thu/Sat, 4x-weekly pattern across multiple consecutive real weeks, not a single snapshot. This is corroborated by independent current schedule/search evidence (two separate current searches also describing the route as operating four times weekly). Together this confirms direct status, PIA as operator, and today\'s real operating pattern. It is presented as a "typical current pattern" rather than a guarantee: flight-tracking history proves what has actually operated recently, not that every future week will match exactly, and JetStash has no real-time schedule inventory.',
    },
    intro:
      'Manchester to Islamabad direct services (confirmed via Manchester Airport\'s own announcement, launched 25 October 2025) are the practical choice for families based across Yorkshire, Lancashire and the wider North West heading to Punjab or onward to Khyber Pakhtunkhwa.',
    // Operating-days fix (12 Sept 2026): the former "runs fewer weekly
    // frequencies than Lahore" comparison no longer holds now that this
    // route's own real 4x-weekly pattern is confirmed above — Lahore's own
    // frequency remains explicitly unconfirmed in its own route record, so
    // a relative comparison was never safely supportable either way. The
    // substantive peak-period pricing guidance is preserved; only the
    // comparative claim is removed.
    bookingWindowNote:
      'The pattern is similar to the Lahore route: less pressured pricing most of the year, with fares often rising close to Eid and major family events. With four weekly direct flights, seats on the busiest Eid and summer dates can still fill fast, so it is worth booking those specific windows early.',
    peakPeriodIds: ['eid-al-fitr', 'eid-al-adha', 'uk-summer-holidays'],
  },
  {
    slug: 'london-heathrow-delhi',
    airportSlug: 'london-heathrow',
    destinationSlug: 'delhi',
    flightTime: '8h 45m direct',
    frequency: 'British Airways direct service, as checked on 29 August 2026; current daily frequency not reconfirmed, so check your date. Other operators need separate confirmation.',
    airlineSlugs: ['virgin-atlantic', 'british-airways', 'air-india'],
    isDirect: true,
    verification: { status: 'verified', sourceName: 'British Airways official Delhi route page', sourceUrl: 'https://www.britishairways.com/content/flights/india/delhi', verifiedDate: '2026-08-29', reviewDueDate: '2026-11-27', note: 'Portfolio structure repair (4 October 2026): route-level verification now explicitly records what the existing current British Airways airline-verification already proves — a direct LHR-DEL service and an 8h45m planning duration. This does not verify Virgin Atlantic or Air India, and it does not add a numeric frequency claim; those remain governed by the per-airline evidence below.' },
    airlineVerifications: [
      {
        airlineSlug: 'british-airways',
        status: 'verified',
        sourceName: 'British Airways official Delhi route page and India network page (last updated 1 July 2026)',
        sourceUrl: 'https://www.britishairways.com/content/flights/india/delhi',
        verifiedDate: '2026-08-29',
        reviewDueDate: '2026-11-27',
        effectivePeriod: 'Current at access',
        supportedClaim: 'Confirms direct Heathrow-Delhi service. British Airways\' own Delhi route page (title: "Direct flights to Delhi (DEL) from London (LHR)") names Heathrow as the departure airport, with a flight time of 8h 45m matching this record exactly.',
        remainingUncertainty: 'Route Verification (29 August 2026): this check did not independently reconfirm a specific daily-frequency figure for Delhi — British Airways\' India network page states only an aggregate "up to 70 flights from the UK a week" across five Indian destinations, not a per-destination count, so the prior "three times daily" claim is not reasserted (STABLE category, 90-day window per the locked verification cadence policy). Virgin Atlantic and Air India still require separate current airline evidence and are not presented as verified here.',
      },
    ],
    intro:
      'British Airways currently operates direct Heathrow to Delhi service, confirmed via its own Delhi route page (checked 29 August 2026). JetStash does not currently reassert a specific daily frequency for this route — check the live schedule directly. Other airlines may also appear in search results, but JetStash has not independently verified their current operation here.',
    bookingWindowNote:
      'Diwali and the December to January window are the two demand spikes that matter most. Outside those, February to April and September to October tend to be better value.',
    peakPeriodIds: ['diwali', 'christmas-new-year', 'uk-summer-holidays'],
  },
  {
    slug: 'birmingham-amritsar',
    airportSlug: 'birmingham',
    destinationSlug: 'amritsar',
    flightTime: 'Nonstop: about 10h 10m out and 11h 20m back on Air India\'s published schedule for mid-November 2026 (timings can change with the winter timetable)',
    frequency: 'Nonstop on selected days rather than daily; operating days vary, so confirm your date with Air India',
    airlineSlugs: ['air-india'],
    isDirect: true,
    verification: {
      status: 'verified',
      sourceName: 'Air India booking availability and route-page schedule, Birmingham Airport Amritsar destination page and FlightAware AI118 operating records (read 14 November 2026)',
      sourceUrl: 'https://www.airindia.com/en-in/book-flights/birmingham-to-amritsar-flights',
      verifiedDate: '2026-11-14',
      reviewDueDate: '2026-12-14',
      note: 'Re-verification (14 November 2026) after an apparent source conflict was resolved. Air India\'s route-page schedule widget (read 14 November 2026) is a day-by-day view that omitted the nonstop for 15 to 20 November, which looked like a contradiction. Air India\'s own booking availability, searched one way for specific dates on 14 November 2026 (read only, no booking made), lists AI118 Birmingham 20:50 to Amritsar 12:30 next day as Non-stop, 10h 10m, on Sun 15, Wed 18, Fri 20 and Sun 22 November (and no nonstop on Mon 16, Tue 17, Thu 19 or Sat 21), with 2 seats left at one fare on 18 November, and AI117 Amritsar 13:30 to Birmingham 19:20 as Non-stop, 11h 20m, on Wed 18, Fri 20 and Wed 25 November (none on Sun 15, Mon 16, Tue 17, Thu 19, Sat 21 or Mon 23). So the nonstop is operating and bookable on selected dates, and the route-page widget is an incomplete view, not evidence of cancellation. Birmingham Airport\'s own Amritsar page (read 14 November 2026) still names Air India as the airline that flies direct, and FlightAware AI118 records (secondary) show nonstop departures on Sun 1, Wed 4, Fri 6, Sun 8, Wed 11 and Fri 13 November. The durations now follow Air India\'s booking-availability figures (10h 10m out, 11h 20m back); the earlier 10h 35m and 12h 35m figures were read from the route-page widget on 22 October and are superseded. No weekday pattern or weekly count is claimed publicly: the dates above are a snapshot, the winter timetable can change, and Air India\'s own availability for your date is the test. 30-day window (RECENT / CHANGING seasonal schedule). Earlier history follows. Phase 2 re-verification (22 October 2026), read in Chrome because direct fetches of airindia.com stalled behind bot protection; extracts and SHA-256 kept outside the repository in C:\\Users\\faiz2\\jetstash-route-reverification-2026-10-22\\bhx-atq\\. Air India\'s own route-page schedule for 22–28 October 2026, a week that includes the first days of the winter schedule from 25 October, lists AI118 Birmingham 20:30 to Amritsar 07:05 as Non Stop, 10h 35m, operating on Sunday 25 and Wednesday 28 October that week, and AI117 Amritsar to Birmingham as Non Stop at 11h 40m (22 and 24 October) and 12h 35m (26 October). All other BHX–ATQ options that week connect via Delhi. The schedule shows one week only, so no stable weekday pattern or weekly count is claimed. Founder review (22 October 2026) noted that an independent timetable (flight.info, secondary) also lists AI118 nonstop on Friday 23 October at about 10h 10m, which Air India\'s widget did not mark; the 10h 10m figure matches Air India\'s own pre-winter schedule recorded on 30 September, so public copy distinguishes the winter schedule from 25 October (10h 35m out, 12h 35m back) from earlier departures (10h 10m out, 11h 40m back) and does not state how many days a week the nonstop runs. The page\'s generic text still says 10h 10m; the dated schedule is used instead. Birmingham Airport\'s current Amritsar page (destinations/where-we-fly/amritsar/; the old destinations/amritsar/ URL now returns 404) names Air India as the airline that flies direct; its "8 hours 5 minutes" approximate flight time conflicts with Air India\'s own schedule and is not used. Classified RECENT / CHANGING (seasonal schedule change, day pattern varies, generic-page conflicts persist): 30-day review window. Previous verification follows. Route refresh (30 September 2026): Air India\'s current route schedule for 22–28 September lists AI118 from Birmingham (BHX) to Amritsar (ATQ) as Non Stop, 10h 10m. Birmingham Airport\'s current Amritsar destination page independently names Air India as the direct carrier. Flight-tracking records corroborate recent AI118 operations. Air India\'s generic en-GB marketing page is internally contradictory: one structured field says no direct flights and 14h45m via Delhi, while other text on the same page says direct services exist. The concrete route schedule, rather than that generic template, is the evidence used here. Exact weekly operating days are not published because the current first-party sources do not present a stable unambiguous day pattern; the public frequency is therefore deliberately hedged. Recheck within 30 days because the generic page conflict remains.',
    },
    intro:
      'Air India currently operates a nonstop Birmingham to Amritsar service on selected days rather than daily. Its published schedule for mid-November 2026 shows AI118 at about 10h 10m outbound and AI117 at about 11h 20m back; confirm the exact operating date, timing and baggage terms with Air India before booking.',
    bookingWindowNote:
      'The nonstop service runs on selected days rather than every day. Confirm your specific flight date and the exact fare conditions with Air India before booking.',
    peakPeriodIds: ['baisakhi', 'diwali', 'uk-summer-holidays'],
  },
  {
    slug: 'manchester-dubai',
    airportSlug: 'manchester',
    destinationSlug: 'dubai',
    flightTime: 'About 7–8h direct to Dubai; up to 8h 10m back (Emirates timetable)',
    frequency: '21 flights per week (Emirates; seasonal variation possible)',
    airlineSlugs: ['emirates'],
    isDirect: true,
    verification: {
      status: 'verified',
      sourceName: 'Emirates official Manchester-Dubai route page',
      sourceUrl: 'https://www.emirates.com/uk/english/destinations/man/dxb/flights-from-manchester-to-dubai/',
      verifiedDate: '2026-10-21',
      reviewDueDate: '2027-01-19',
      note: 'Founder-approved re-verification (21 October 2026): Emirates\' own Manchester-Dubai route page was fetched directly (HTTP 200, server date 21 October 2026 06:53 GMT; copy, headers and SHA-256 hashes kept outside the repository in C:\\Users\\faiz2\\jetstash-route-reverification-2026-10-21\\). Its FAQ states "Emirates currently operates 21 flights per week between Manchester and Dubai. This may vary between seasons" and "The flight duration between Manchester and Dubai is 7 hours 5 minutes. This may vary dependent on the specific flight, day of the week or season". Its timetable lists three Emirates-operated Airbus A380 nonstop flights a day each way, each with two timing variants consistent with summer and winter schedules: EK22, EK18 and EK20 to Dubai at 7h05m to 7h50m, and EK21, EK17 and EK19 to Manchester at 7h45m to 8h10m. The previous flightTime of "8h direct" no longer matched the source and is corrected to "About 7–8h direct to Dubai; up to 8h 10m back", so the return is not presented as under eight hours. Frequency (21 per week) is unchanged. No route-status event or route warning exists for this route, and no launch, relaunch or seasonal instability was found, so it stays STABLE under ROUTE_VERIFICATION_CADENCE_POLICY.md (90-day window, review due 19 January 2027). The review date is when JetStash will recheck, not a guarantee that the schedule holds until then. Previous verification follows. Route Verification Refresh Batch 1 (18 August 2026): re-checked against Emirates\' own current route page (search-indexed content, per this project\'s standing rule that a direct-fetch block does not itself block evidence when the same official page is independently reachable another way). Still confirms 21 flights per week and an 8-hour flight duration, unchanged from the prior check; no active route-status event or announced schedule change found. Classified STABLE (established, no known dispute) — 90-day review window per the locked verification cadence policy.',
    },
    intro:
      'Emirates operates a direct Manchester to Dubai service, with connecting alternatives available via Gulf carriers flying from other UK airports.',
    bookingWindowNote:
      'Less sensitive to booking window than the South Asia routes. Winter, when UK schools are off, tends to carry the clearest premium; outside that, this route is generally less pressured.',
    peakPeriodIds: ['christmas-new-year', 'february-half-term', 'easter-holidays'],
  },
  {
    slug: 'london-heathrow-doha',
    airportSlug: 'london-heathrow',
    destinationSlug: 'doha',
    flightTime: 'Direct; duration varies by schedule',
    frequency: 'Regular direct service; exact frequency varies',
    airlineSlugs: ['qatar-airways'],
    isDirect: true,
    verification: {
      status: 'verified',
      sourceName: 'Qatar Airways published winter timetable',
      sourceUrl: 'https://www.qatarairways.com/press-releases/en-WW/270452-qatar-airways-expands-global-network-to-over-170-destinations-this-winter-season/',
      verifiedDate: '2026-12-06',
      reviewDueDate: '2027-01-05',
      note: '6 December 2026: Qatar Airways’ published winter 2026–27 schedule identifies direct services between Heathrow and Doha from 25 October. Heathrow Airport independently listed the Qatar Airways-operated QR006 (codeshare VA6183) as departed from LHR to DOH on 4 December, and its Qatar Airways terminal listing names Doha. See https://www.heathrow.com/departures/terminal-4/flight-details/VA6183. Keep a 30-day review cycle given this route’s earlier disruption history. No fixed frequency, flight time, or additional carrier is inferred from the check.',
    },
    // SEO Domination Batch 1B (23 Aug 2026): re-targets "business class to
    // doha from uk" / "business class flights to doha" now that the
    // evidence gate from the 22 Aug attempt (see f0a36f3's removal, and the
    // "EVIDENCE REQUIRED BEFORE SEO OPTIMISATION" note this comment
    // replaces) is genuinely met — Business Fare Evidence Batch 1 (PR #166)
    // logged a real, current, publishable Business observation for this
    // route (obs-lhr-doh-business-20260822-8w-v1, £1,596), and PR #167 fixed
    // the generic Fare Signal so this route's own Economy signal (£471)
    // still leads. This route still has no working Trip.com CTA (Heathrow
    // structural gap, unrelated to and unfixed by this batch — see
    // getTripComFlightHandoffUrl's own doc comment) — commercial conversion
    // is weaker here than on manchester-lahore, deliberately accepted
    // because the ranking/trust case stands on its own. Deliberately does
    // NOT claim £1,596 is Qatar Airways or direct: the tracked fare is a
    // separate, connecting EgyptAir itinerary via Cairo (all 4 segments
    // labelled plainly "EgyptAir", no confirmed operating-carrier split —
    // see the observation's own priceNote). No price in the title (a dated
    // fare observation is not durable metadata). Founder correction (23
    // Aug 2026, PR #168 review): "Direct vs Connecting" read too easily
    // as "direct Business Class vs connecting Business Class" — a
    // cabin-specific claim about Qatar Airways' own direct service that
    // was never evidenced. "Fare & Direct Route" grammatically separates
    // the fare from the route fact instead of reading as two variants of
    // one thing. Character budget: 47 chars + the automatic " | JetStash"
    // suffix = 58, comfortably under the site's ≤65 guideline.
    seoTitle: 'London–Doha Business Class: Fare & Direct Route',
    seoDescription:
      'Qatar Airways operates Heathrow–Doha direct. JetStash separately tracks a connecting Business Class fare via Cairo — route and fare kept clearly distinct.',
    businessClarity: {
      routeServiceSummary: 'Qatar Airways operates Heathrow–Doha direct.',
      trackedFareShape: 'a connecting EgyptAir itinerary via Cairo, with one stop each way',
      faqQuestion: "Are there direct flights from London to Doha, and is JetStash's tracked Business fare direct?",
      faqRouteServiceAnswer:
        'Qatar Airways operates Heathrow to Doha direct.',
    },
    intro:
      'Qatar Airways currently offers a direct London Heathrow to Doha booking route. Doha is also a major onward hub, but connection choices and timings should be checked against the live itinerary.',
    bookingWindowNote:
      'High frequency means more fare classes open at once, so comparing departure times on the same day can turn up meaningfully different prices. Ramadan shifts the pace of travel through this hub, but it doesn\'t move the price the way it does on the Jeddah and Madinah routes.',
    peakPeriodIds: ['uk-summer-holidays', 'christmas-new-year', 'february-half-term', 'easter-holidays'],
  },
  {
    slug: 'london-heathrow-jeddah',
    airportSlug: 'london-heathrow',
    destinationSlug: 'jeddah',
    flightTime: 'Direct; check Saudia for the scheduled duration',
    frequency: 'Saudia operates direct service; exact current frequency not confirmed by a current official schedule',
    airlineSlugs: ['saudia'],
    isDirect: true,
    // TR-010, Round 4 (Route Intelligence Freshness rolling-review, 3
    // September 2026): British Airways removed from airlineSlugs and from
    // airlineVerifications. Prior rounds (see route-and-fare-integrity.test.ts's
    // own "revised three times" history) had already disclosed an unresolved
    // conflict between BA's own live destination page and a secondary report
    // (Head for Points, 10 Apr 2026) claiming BA terminated this route on 24
    // April 2026. This round resolves that conflict: independently-verified
    // reporting (Reuters, 9 Apr 2026; The Independent, 9 Apr 2026) and a
    // reproduced British Airways trade communication ("we have taken the
    // difficult decision to permanently suspend services to Jeddah from the
    // 24 April") converge on the same date and reason (part of a wider BA
    // Middle East capacity reduction). This is independently corroborated by
    // Heathrow's own "Fly direct from Heathrow to Saudi Arabia" airlines-and-
    // routes table, which lists British Airways for Riyadh only, not Jeddah,
    // while separately confirming Saudia's Jeddah service. BA's own
    // destination/booking page for Jeddah remained live and current-dated
    // (a live September 2026 sale) at the time of this check — this is
    // treated as a stale marketing/SEO surface that outlived the route, not
    // current operational evidence; a destination page can remain online
    // after a route ends, and it does not outweigh a dated, converging
    // permanent-suspension announcement corroborated by the airport's own
    // route table. This is an airline-level correction only: the route
    // itself remains direct, verified via Saudia alone, and unaffected — no
    // route-status event was added, since the route has not ended.
    verification: {
      status: 'verified',
      sourceName: "Heathrow's live SV120 departure record, read in the browser on 3 November 2026",
      sourceUrl: 'https://www.heathrow.com/departures/terminal-4/flight-details/SV120',
      verifiedDate: '2026-11-03',
      reviewDueDate: '2026-12-03',
      note: "Re-verified 3 November 2026 in the browser: Heathrow's live SV120 record identifies Saudia, London Heathrow (LHR) to Jeddah (JED), Tuesday 3 November, and DEPARTED at 14:39 (scheduled departure 14:15, estimated arrival 23:20). This is an actual current airport flight record, rather than the text-fetch page shell. It supports continuing Saudia direct service but not a weekly frequency or representative duration; the old 6h15m figure is removed rather than re-dated. British Airways remains excluded and no route-level service event is introduced. RECENT / CHANGING, 30 days: review due 3 December 2026. Evidence boundaries: docs/project-control/route-evidence/priority-route-review-2026-11-03.md. Previous verification history follows. " +
        'Saudia\'s own live booking page lists London (LHR) to Jeddah (JED) as a current, bookable route, with genuinely fresh fare timestamps ("Viewed 8 minutes ago") across multiple date ranges spanning September through October 2026 -- this is current, dated, primary evidence, not a marketing page alone. No specific current frequency figure was independently reconfirmed this session (Heathrow\'s own routes table separately states 2 daily flights, but that table\'s surrounding article carries an older 2025 dateline, so it is not relied on alone here). Classified RECENT / CHANGING (30-day window), not STABLE, because this route just lost an operator (British Airways) and its full current operating pattern under Saudia alone has not yet been independently reconfirmed over time. Route Verification Recovery Batch 2 (5 October 2026): Heathrow\'s current SV120 tracker was reread and showed Saudia departing London Heathrow (LHR) for Jeddah (JED), while Heathrow\'s official Saudi Arabia route page states daily Jeddah service. This reconfirms the direct Saudia route; no new duration claim is added.',
    },
    intro:
      'The primary direct Umrah arrival route from the UK. Saudia operates direct service, confirmed via its own current booking page. British Airways ended its Heathrow-Jeddah service from 24 April 2026, as part of a wider Middle East network reduction, and is no longer included as a current operator here. Check the exact date and current schedule before booking. Most flight-inclusive Umrah packages are built around the Jeddah corridor, with onward ground transport to Makkah.',
    bookingWindowNote:
      'Ramadan and the weeks immediately before Hajj season are typically the highest-demand windows on this route. Outside them, pricing tends to be calmer.',
    peakPeriodIds: ['ramadan', 'pre-hajj', 'school-half-terms-umrah'],
  },
  {
    slug: 'manchester-karachi',
    airportSlug: 'manchester',
    destinationSlug: 'karachi',
    flightTime: 'Connecting — journey time depends on the routing sold; not fixed',
    frequency: 'Connecting options exist; exact schedules and frequency have not been independently established',
    airlineSlugs: ['pia'],
    isDirect: false,
    verification: {
      status: 'verified',
      sourceName: 'PIA\'s own live booking engine (book-pia.crane.aero) — a direct MAN-KHI availability search, not a marketing or aggregator page',
      sourceUrl: 'https://book-pia.crane.aero/ibe/availability?tripType=ROUND_TRIP&depPort=MAN&arrPort=KHI',
      verifiedDate: '2026-08-21',
      reviewDueDate: '2026-10-05',
      note: 'COV-001 verification-gap audit (21 August 2026): a live Manchester-Karachi search run directly on PIA\'s own ticketing engine (round trip, 1-15 Sep 2026, the dates sampled) returned 10 fare results. None was a nonstop itinerary. The results split across two different routings: PIA\'s own metal connecting via Islamabad (flights PK-702-PK-301/309), and separate Emirates/Saudia-coded itineraries connecting via Dubai or Jeddah. Because the routing was not consistent across the sampled results, no single via-city is recorded as a fixed fact here — this evidence supports "connecting, not nonstop" as the durable claim, not a specific permanent hub. Scope: this is what PIA\'s own live booking results showed for the sampled 1-15 Sep 2026 window on 21 August 2026 — a live fare search reflects the schedule and codeshare partners available at the time of the query, not a permanent published timetable, so this should be re-checked on the normal CONNECTING/STRUCTURAL cadence rather than treated as a one-time settled fact. Supersedes the prior DISPUTED classification (Route Verification Refresh Batch 2, 19 August 2026): that pass could only confirm Manchester Airport\'s own guide-page system returns a 404 for Karachi, which was corroborating but not conclusive; today\'s live booking-engine check is the qualifying primary-source evidence this route previously lacked. B1 route re-verification (19 October 2026): Manchester Airport\'s current PIA page names Islamabad as PIA\'s direct Manchester route and its Karachi guide returns 404, consistent with no nonstop. PIA\'s own connecting product was not re-checked (that needs a booking-engine search, not authorised in B1); a 19 October 2026 Google Flights search for 15 December 2026 showed Etihad connections via Abu Dhabi. Result: INCONCLUSIVE; review date intentionally not extended.',
    },
    // SEO Domination — Manchester-Karachi Business (23 Aug 2026): targets
    // "business class flights to karachi" / "business class to karachi"
    // now that Business Fare Evidence Batch 1 plus the later Karachi
    // Business Deal product-completion PR (#169) together make a genuine,
    // current, checked Business fare visible on this page. Deliberately
    // does NOT encode today's fare shape into the title/description the
    // way an earlier draft of this decision proposed ("...Business Class:
    // Connecting Fare") — founder correction, 23 Aug 2026: this route's
    // own connecting status is itself under a normal review cycle
    // (reviewDueDate 2026-10-05) and the next Business observation could
    // just as easily be direct, use a different airline, or a different
    // connection city, all while the underlying SEO opportunity stays
    // exactly as valid. The static metadata below describes the durable
    // JetStash product (a tracked, checked Business fare with full
    // itinerary/connection/history detail) rather than freezing today's
    // Gulf Air/Bahrain routing into the title — the live Business Deal
    // card (data/deals.ts's man-khi-business, PR #169) is the one place
    // that time-sensitive fare truth (£2,553, Gulf Air, via Bahrain,
    // checked 22 August 2026) belongs. No BusinessClarityPanel/FAQ added
    // here — route and tracked fare already agree on "connecting", so
    // there is no direct-vs-connecting conflict to disambiguate the way
    // Lahore/Doha needed. Character budget: 53 chars + the automatic
    // " | JetStash" suffix = 64, under the site's ≤65 guideline.
    seoTitle: 'Manchester–Karachi Business Class Fares & Route Guide',
    seoDescription:
      'Track checked Business Class fares for Manchester–Karachi, with itinerary, connection and fare-history details kept separate from the route’s verified service status.',
    intro:
      'Manchester to Karachi is a connecting journey, not a nonstop flight. A live search on PIA\'s own booking engine (21 August 2026) showed routings via Islamabad on PIA\'s own aircraft, alongside codeshare options via Dubai or Jeddah — the exact routing varies by date and fare class, so check the live itinerary for your own dates rather than assuming a fixed hub.',
    bookingWindowNote:
      'Because this is a connecting route, compare the full itinerary PIA actually offers for your dates rather than a headline duration. Book 2 to 3 months ahead of Eid or wedding season regardless of routing.',
    peakPeriodIds: ['eid-al-fitr', 'eid-al-adha', 'wedding-season', 'uk-summer-holidays'],
  },
  {
    slug: 'birmingham-lahore',
    airportSlug: 'birmingham',
    destinationSlug: 'lahore',
    flightTime: 'Connecting; routing and journey time vary (PIA\'s own booking engine showed Istanbul on 21 August 2026)',
    frequency: 'Connecting options exist; exact schedules and frequency have not been independently established',
    airlineSlugs: ['pia'],
    isDirect: false,
    verification: {
      status: 'verified',
      sourceName: 'PIA\'s own live booking engine (book-pia.crane.aero) — a direct BHX-LHE availability search, not a marketing or aggregator page',
      sourceUrl: 'https://book-pia.crane.aero/ibe/availability?tripType=ROUND_TRIP&depPort=BHX&arrPort=LHE',
      verifiedDate: '2026-08-21',
      reviewDueDate: '2026-10-05',
      note: 'COV-001 verification-gap audit (21 August 2026): a live Birmingham-Lahore search run directly on PIA\'s own ticketing engine (round trip, 1-15 Sep 2026, the dates sampled) returned 6 fare results, both directions. Every result — 6 of 6 — routed via Istanbul New Airport on a PIA-ticketed connecting itinerary (PK-5968/PK-5970 into PK-5714/PK-5744). No nonstop option appeared, and the via-city was consistent across every sampled result, unlike the mixed pattern found on Manchester-Karachi the same session — Istanbul is recorded here because the evidence supports it as the currently observed routing, not because it is assumed to be permanent. Scope: this is what PIA\'s own live booking results showed for the sampled 1-15 Sep 2026 window on 21 August 2026, and should be re-checked on the normal CONNECTING/STRUCTURAL cadence rather than treated as a one-time settled fact. Supersedes the prior DISPUTED classification: Birmingham Airport\'s absence of Lahore from its own destination directory (Route Verification Refresh Batch 1/2, corroborating but not conclusive on its own) is now explained — there genuinely is no Birmingham-originating PIA flight to Lahore, only a through-ticketed connection via Istanbul. B1 route re-verification (19 October 2026): Birmingham Airport\'s current destination index (birminghamairport.co.uk/destinations/where-we-fly/) lists no Lahore page, consistent with no direct service. PIA\'s own routing via Istanbul was not re-checked (that needs a booking-engine search, not authorised in B1), and a 19 October 2026 Google Flights search for 15 December 2026 showed connecting itineraries via other hubs. Result: INCONCLUSIVE; review date intentionally not extended.',
    },
    // routeServiceConnections ({ outbound: ['IST'], return: ['IST'] }, set
    // 22 Aug 2026 from the 21 Aug PIA booking-engine search) was removed in
    // B1 route re-verification (19 Oct 2026): that search has not been
    // re-run, and a 19 Oct 2026 Google Flights search for December showed
    // connecting itineraries via other hubs, so Istanbul is no longer kept
    // as a structured standing routing claim. The dated observation stays in
    // the verification note and intro.
    intro:
      'Birmingham to Lahore is a connecting journey, not a nonstop flight. When checked on 21 August 2026, PIA\'s own booking engine routed every result through Istanbul New Airport; other connecting itineraries via different hubs are also sold, so check the live itinerary for your own dates to confirm the current routing and connection time.',
    bookingWindowNote:
      'Because this is a connecting route, compare the full itinerary PIA actually offers for your dates rather than a headline duration. Book 2 to 3 months ahead of Eid or wedding season regardless of routing.',
    peakPeriodIds: ['eid-al-fitr', 'eid-al-adha', 'wedding-season', 'uk-summer-holidays'],
  },
  {
    slug: 'birmingham-islamabad',
    airportSlug: 'birmingham',
    destinationSlug: 'islamabad',
    flightTime: 'Connecting; routing and journey time vary (PIA\'s own booking engine showed Istanbul on 21 August 2026)',
    frequency: 'Connecting options exist; exact schedules and frequency have not been independently established',
    airlineSlugs: ['pia'],
    isDirect: false,
    verification: {
      status: 'verified',
      sourceName: 'PIA\'s own live booking engine (book-pia.crane.aero) — a direct BHX-ISB availability search, not a marketing or aggregator page',
      sourceUrl: 'https://book-pia.crane.aero/ibe/availability?tripType=ROUND_TRIP&depPort=BHX&arrPort=ISB',
      verifiedDate: '2026-08-21',
      reviewDueDate: '2026-10-05',
      note: 'COV-001 verification-gap audit (21 August 2026): a live Birmingham-Islamabad search run directly on PIA\'s own ticketing engine (round trip, 1-15 Sep 2026, the dates sampled) returned 6 fare results, both directions. Every result — 6 of 6 — routed via Istanbul New Airport on a PIA-ticketed connecting itinerary (PK-5968/PK-5970 into PK-5710/PK-5711). No nonstop option appeared, and the via-city was consistent across every sampled result. Scope: this is what PIA\'s own live booking results showed for the sampled 1-15 Sep 2026 window on 21 August 2026, and should be re-checked on the normal CONNECTING/STRUCTURAL cadence rather than treated as a one-time settled fact. Supersedes the prior DISPUTED classification: Birmingham Airport\'s absence of Islamabad from its own destination directory (Route Verification Refresh Batch 1/2, corroborating but not conclusive on its own) is now explained — there genuinely is no Birmingham-originating PIA flight to Islamabad, only a through-ticketed connection via Istanbul. B1 route re-verification (19 October 2026): Birmingham Airport\'s current destination index (birminghamairport.co.uk/destinations/where-we-fly/) lists no Islamabad page, consistent with no direct service. PIA\'s own routing via Istanbul was not re-checked (that needs a booking-engine search, not authorised in B1), and a 19 October 2026 Google Flights search for 15 December 2026 showed connecting itineraries via other hubs. Result: INCONCLUSIVE; review date intentionally not extended.',
    },
    // routeServiceConnections ({ outbound: ['IST'], return: ['IST'] }, set
    // 22 Aug 2026 from the 21 Aug PIA booking-engine search) was removed in
    // B1 route re-verification (19 Oct 2026): that search has not been
    // re-run, and a 19 Oct 2026 Google Flights search for December showed
    // connecting itineraries via other hubs, so Istanbul is no longer kept
    // as a structured standing routing claim. The dated observation stays in
    // the verification note and intro.
    intro:
      'Birmingham to Islamabad is a connecting journey, not a nonstop flight. When checked on 21 August 2026, PIA\'s own booking engine routed every result through Istanbul New Airport; other connecting itineraries via different hubs are also sold, so check the live itinerary for your own dates to confirm the current routing and connection time.',
    bookingWindowNote:
      'Because this is a connecting route, compare the full itinerary PIA actually offers for your dates rather than a headline duration. If travelling for Eid, book 2 to 3 months ahead regardless of the exact connection.',
    peakPeriodIds: ['eid-al-fitr', 'eid-al-adha', 'uk-summer-holidays'],
  },
  {
    slug: 'leeds-bradford-amritsar',
    airportSlug: 'leeds-bradford',
    destinationSlug: 'amritsar',
    // P1 route-truth correction (20 Sept 2026, Astra): the previous "9h 30m,
    // one stop" / "Daily, connecting via Delhi or the Gulf" /
    // ['air-india','etihad-airways'] claims were not supported by any
    // verification source and were directly contradicted by JetStash's own
    // recorded fare observations for this route — every genuine check found
    // a 2-stop itinerary (e.g. via Amsterdam/Bangalore on KLM/IndiGo, or via
    // Amsterdam/Mumbai on KLM/IndiGo/Air India), never the claimed one-stop
    // Delhi or Abu Dhabi routing. Restated as evidence-limited rather than
    // replaced with a different unverified specific claim.
    flightTime: 'Unverified — actual stop count and journey time vary by date',
    frequency: 'Unverified — no confirmed daily schedule; check the live search for your dates',
    airlineSlugs: [],
    isDirect: false,
    verification: { status: 'unverified', sourceName: 'JetStash portfolio evidence audit', verifiedDate: '2026-10-04', reviewDueDate: '2026-10-18', note: 'No qualifying external route-level source is recorded. Existing fare observations prove only that individual connecting itineraries appeared for their searched dates; they do not prove a stable operator, hub, frequency or journey time.' },
    intro:
      "There is no current direct service from Leeds Bradford to Amritsar. This is a connecting route, and JetStash's own recorded fare checks have found two-stop itineraries via different hubs on different dates — not a single stable one-stop routing. Check the live itinerary for your own dates, including the actual airlines, hub and stop count, before booking.",
    bookingWindowNote:
      'Because this route always involves a connection, total journey time and layover length matter as much as the headline price. A cheaper fare with a long overnight layover isn\'t always the better choice for family travel with children or elderly relatives.',
    peakPeriodIds: ['baisakhi', 'diwali', 'uk-summer-holidays'],
  },
  {
    slug: 'leeds-bradford-islamabad',
    airportSlug: 'leeds-bradford',
    destinationSlug: 'islamabad',
    // P1 route-truth correction (20 Sept 2026, Astra): the previous "9h 45m,
    // one stop" / "Daily, connecting via the Gulf" /
    // ['emirates','qatar-airways'] claims were not supported by any
    // verification source and were directly contradicted by JetStash's own
    // recorded fare observations for this route — the genuine checks found a
    // 2-stop itinerary via Dublin and Abu Dhabi on Aer Lingus/Etihad Airways,
    // never the claimed one-stop Dubai/Doha routing on Emirates/Qatar
    // Airways. Restated as evidence-limited rather than replaced with a
    // different unverified specific claim.
    flightTime: 'Unverified — actual stop count and journey time vary by date',
    frequency: 'Unverified — no confirmed daily schedule; check the live search for your dates',
    airlineSlugs: [],
    isDirect: false,
    verification: { status: 'unverified', sourceName: 'JetStash portfolio evidence audit', verifiedDate: '2026-10-04', reviewDueDate: '2026-10-18', note: 'No qualifying external route-level source is recorded. Existing fare observations prove only that individual connecting itineraries appeared for their searched dates; they do not prove a stable operator, hub, frequency or journey time.' },
    intro:
      "Leeds Bradford has no current confirmed direct service to Islamabad. Claims of a direct route have circulated periodically, but none have turned into a stable, ongoing schedule. This is a connecting route, and JetStash's own recorded fare checks have found the actual hub and airlines vary by date — not a single stable Gulf routing. Check the live search for your own dates, or compare against Manchester's direct PIA service, before booking.",
    bookingWindowNote:
      // B1 route re-verification (19 Oct 2026, Codex review): removed the
      // unsourced claim that Manchester's direct PIA service "ends up both
      // cheaper and faster" for "many Bradford-based travellers".
      'Compare a Leeds Bradford connection with departing from Manchester on the total fare, travel to the departure airport, connections, layovers and overall journey time for your dates before booking.',
    peakPeriodIds: ['eid-al-fitr', 'eid-al-adha', 'uk-summer-holidays'],
  },
  {
    slug: 'london-heathrow-mumbai',
    airportSlug: 'london-heathrow',
    destinationSlug: 'mumbai',
    flightTime: '9h direct',
    frequency: 'Air India and Virgin Atlantic each confirmed 2x daily; British Airways confirmed direct, exact daily count not separately confirmed',
    airlineSlugs: ['british-airways', 'air-india', 'virgin-atlantic'],
    isDirect: true,
    verification: { status: 'verified', sourceName: 'Air India official Mumbai–London Heathrow product deployment release', sourceUrl: 'https://www.airindia.com/in/en/newsroom/press-release/Air-India-elevates-Mumbai-London-Heathrow-services-with-brand-new-B787-9-featuring-new-premium-cabins.html', verifiedDate: '2026-09-14', reviewDueDate: '2026-12-13', note: 'Portfolio structure repair (4 October 2026): route-level verification now explicitly records what the existing current Air India airline-verification already proves — direct LHR-BOM service, including two daily Air India flights, corroborated by Heathrow live schedule evidence. British Airways and Virgin Atlantic remain governed by their own per-airline records below.' },
    airlineVerifications: [
      {
        airlineSlug: 'british-airways',
        status: 'verified',
        sourceName: "British Airways' own \"Direct flights to India\" page (britishairways.com/content/flights/india), stated as \"Last updated: 1 July 2026\"",
        sourceUrl: 'https://www.britishairways.com/content/flights/india',
        verifiedDate: '2026-08-14',
        reviewDueDate: '2026-09-14',
        effectivePeriod: 'Current as of the page\'s own "Last updated: 1 July 2026" stamp',
        supportedClaim: 'Confirms BA flies direct London Heathrow/Gatwick to Mumbai among 5 India destinations. Does NOT confirm a Mumbai-specific frequency — the page states only an aggregate "up to 70 flights from the UK a week" across all 5 cities combined.',
        remainingUncertainty: 'The previously published "3 daily BA" figure came from a 1 Jun 2025 press release and is not reconfirmed by any current source — removed from public copy. Mumbai-specific BA frequency is unconfirmed.',
      },
      {
        airlineSlug: 'air-india',
        status: 'verified',
        sourceName: 'Air India\'s own newsroom press release, "Air India elevates Mumbai-London Heathrow services with brand-new B787-9..." (airindia.com), dated 1 Jul 2026, corroborated 14 Sep 2026 by Heathrow\'s own live arrivals system showing flight AI131 scheduled and by independent flight-tracking data confirming AI131 operated on the route in September 2026',
        sourceUrl: 'https://www.airindia.com/in/en/newsroom/press-release/Air-India-elevates-Mumbai-London-Heathrow-services-with-brand-new-B787-9-featuring-new-premium-cabins.html',
        verifiedDate: '2026-09-14',
        reviewDueDate: '2026-12-13',
        effectivePeriod: 'Effective 1 Jul 2026 (press release\'s own effective date); re-corroborated 14 Sep 2026',
        supportedClaim: 'Confirms flights AI131/AI130 on the new Boeing 787-9, and explicitly states "Air India\'s second daily service between Mumbai and London Heathrow will continue to be served by its... Boeing 777-300ER" — i.e. two daily Air India flights, both named. Heathrow\'s own arrivals system (heathrow.com) independently lists AI131 as a scheduled Terminal 2 flight, re-checked this session.',
        remainingUncertainty: 'None significant — this is a dated, current, airline-issued primary source naming both daily flight numbers, now corroborated by Heathrow\'s own live schedule.',
      },
      {
        airlineSlug: 'virgin-atlantic',
        status: 'verified',
        sourceName: "Virgin Atlantic's own Mumbai destination page (virginatlantic.com/where-we-fly/asia/india/mumbai), re-checked live 14 Sep 2026",
        sourceUrl: 'https://www.virginatlantic.com/where-we-fly/asia/india/mumbai',
        verifiedDate: '2026-09-14',
        reviewDueDate: '2026-12-13',
        effectivePeriod: 'Current at access',
        supportedClaim: 'States directly: "Flights depart twice a day" from London Heathrow to Mumbai, flight time 8.5h — confirms 2x daily Heathrow–Mumbai, re-read live this session.',
        remainingUncertainty: 'None significant for the frequency claim itself.',
      },
    ],
    intro:
      'Heathrow to Mumbai has genuine multi-carrier competition. Air India and Virgin Atlantic each confirmed via their own current sources to run twice daily; British Airways also operates the route direct, though its exact daily count isn\'t separately confirmed. With several carriers operating this route, compare the fare, itinerary and booking details for your own dates rather than booking the first result.',
    bookingWindowNote:
      'Less sensitive to booking window than the Punjab and Pakistan routes. Diwali and the December to January window remain the two periods when fares rise sharply, and February to April and September to October offer the most reliable value.',
    peakPeriodIds: ['diwali', 'christmas-new-year', 'uk-summer-holidays'],
  },
  {
    slug: 'london-heathrow-bengaluru',
    airportSlug: 'london-heathrow',
    destinationSlug: 'bengaluru',
    flightTime: "10h direct (Virgin Atlantic's own route page)",
    frequency: 'British Airways and Virgin Atlantic each independently confirmed daily direct via their own current sources; Air India is not verified',
    airlineSlugs: ['british-airways', 'virgin-atlantic'],
    isDirect: true,
    verification: { status: 'verified', sourceName: 'Virgin Atlantic official Bengaluru destination page', sourceUrl: 'https://www.virginatlantic.com/where-we-fly/asia/india/bengaluru', verifiedDate: '2026-08-29', reviewDueDate: '2026-11-27', note: 'Portfolio structure repair (4 October 2026): route-level verification now explicitly records what the existing current Virgin Atlantic airline-verification already proves — daily direct LHR-BLR service with a published 10-hour planning duration. British Airways remains governed by its separate per-airline record below.' },
    airlineVerifications: [
      {
        airlineSlug: 'british-airways',
        status: 'verified',
        sourceName: 'British Airways\' own press release, "British Airways celebrates 20 years of connecting Bengaluru and London with launch of flash sale offering 20% off fares" (mediacentre.britishairways.com), dated 12 Nov 2025, corroborated by BA\'s own later press release, "British Airways expands in-person support for Indian customers travelling to Canada" (mediacentre.britishairways.com), dated 31 Mar 2026',
        sourceUrl: 'https://mediacentre.britishairways.com/pressrelease/details/25098',
        verifiedDate: '2026-08-29',
        reviewDueDate: '2026-11-27',
        effectivePeriod: 'As stated in the 12 Nov 2025 press release, reconfirmed by the 31 Mar 2026 press release',
        supportedClaim: 'The 12 Nov 2025 release states directly: "The airline operates a daily service on its 777-200 fleet, connecting Bengaluru to London" and separately confirms the London airport as Heathrow specifically ("British Airways now operates daily flights from Kempegowda International Airport to London Heathrow"). Route Verification (29 August 2026): the 31 Mar 2026 release independently reconfirms this is still current, stating "British Airways currently operates 56 direct flights from five cities in India, including ... daily flights from Bengaluru, Chennai, and Hyderabad" — a genuinely later BA-owned source restating the same daily claim, not a stale carry-forward of the Nov 2025 figure alone.',
        remainingUncertainty: 'Neither release gives an exact weekly flight count isolated to the Bengaluru route alone (both state an aggregate figure across five Indian cities combined) — no per-route weekly number is claimed here beyond "daily". The 31 Mar 2026 release does not itself restate the aircraft type or the word "Heathrow" against Bengaluru specifically; that detail is carried from the 12 Nov 2025 release, which remains a real, dated primary source for it, not superseded or contradicted by the newer release.',
      },
      {
        airlineSlug: 'virgin-atlantic',
        status: 'verified',
        sourceName: "Virgin Atlantic's own Bengaluru destination page (virginatlantic.com/where-we-fly/asia/india/bengaluru)",
        sourceUrl: 'https://www.virginatlantic.com/where-we-fly/asia/india/bengaluru',
        verifiedDate: '2026-08-29',
        reviewDueDate: '2026-11-27',
        effectivePeriod: 'Current at access; page carries no "last updated" date or effective period of its own',
        supportedClaim: 'States directly: "We fly to Bengaluru daily", names "London Heathrow (LHR)" explicitly as the departure airport, and lists all seven days of the week as scheduled — confirms a current daily direct Heathrow-Bengaluru service, with a stated flight time of 10 hours.',
        remainingUncertainty: 'The page does not disclose whether Virgin Atlantic operates every rotation itself or via a codeshare/joint-venture partner, and names no aircraft type or effective date — recorded as a sold/marketed daily direct service, not an operating-carrier guarantee on the same footing as British Airways\' claim.',
      },
    ],
    intro:
      'British Airways and Virgin Atlantic each currently confirm, via their own primary sources, a daily direct London Heathrow to Bengaluru service — British Airways explicitly as its own operated 777-200 service (12 Nov 2025 press release), independently reconfirmed as still current by a later BA press release (31 Mar 2026); Virgin Atlantic via its own route page (10h stated flight time, operating detail not disclosed). Air India is not named here: its official pages give contradictory information about a direct London-Bengaluru service, and JetStash has not been able to resolve that contradiction against a current, unambiguous Air India primary source.',
    bookingWindowNote:
      'This is a newly added route guide with no JetStash-logged fare history yet. Compare current prices directly with the airline and check the live schedule before booking, rather than assuming a fixed booking window.',
    peakPeriodIds: ['diwali', 'christmas-new-year', 'uk-summer-holidays'],
  },
  {
    slug: 'london-heathrow-dhaka',
    airportSlug: 'london-heathrow',
    destinationSlug: 'dhaka',
    flightTime: 'Current London Heathrow–Dhaka Biman service is confirmed; exact stop pattern and duration must be checked for your date',
    frequency: 'Service confirmed; frequency and routing are not established, so check the exact flight for your date',
    airlineSlugs: ['biman-bangladesh'],
    isDirect: true,
    serviceShape: 'unspecified',
    verification: {
      status: 'verified',
      sourceName: "Heathrow's own live flight-tracking pages for flights BG201 and BG202, plus Heathrow's own airline-directory page for Biman Bangladesh Airlines",
      sourceUrl: 'https://www.heathrow.com/departures/terminal-4/flight-details/BG202',
      verifiedDate: '2026-10-05',
      reviewDueDate: '2026-11-04',
      note: 'Heathrow\'s current flight-tracking pages for named Biman flights BG201 and BG202 confirm that the exact LHR–DAC service operates. This supports the neutral claim that Biman currently operates between Heathrow and Dhaka. The reviewed primary evidence does not establish nonstop status, frequency, duration or any Sylhet stop pattern, so those claims are intentionally not made.',
    },
    intro:
      'Biman currently operates between London Heathrow and Dhaka. The exact stop pattern, duration and schedule can vary or remain unconfirmed for a particular date, so check the exact flight before booking.',
    bookingWindowNote:
      'No JetStash-logged fare history exists for this route, and its exact stop pattern is unconfirmed. Check directly with Biman Bangladesh Airlines for the current routing and schedule before planning around any assumed booking window.',
    peakPeriodIds: [],
  },
  {
    slug: 'manchester-dhaka',
    airportSlug: 'manchester',
    destinationSlug: 'dhaka',
    // Read after the label "Typical flight time:", so it answers the duration
    // question first: the recorded notice establishes the stop, not a duration.
    flightTime: 'Not confirmed; one stop via Sylhet per Biman\'s notice as checked on 18 August 2026, current routing not re-confirmed',
    frequency: 'Biman\'s notice, as checked on 18 August 2026, listed Tuesdays and Saturdays; current operating days are not re-confirmed, so check with Biman',
    airlineSlugs: ['biman-bangladesh'],
    isDirect: false,
    verification: {
      status: 'verified',
      sourceName: 'Biman Bangladesh Airlines current official notice: "BIMAN BANGLADESH AIRLINES WILL RESUME DHAKA-MANCHESTER-DHAKA (VIA SYLHET) FLIGHTS FROM 01 JULY 2026 (EVERY TUESDAY & SATURDAY)." — cross-checked against independent Bangladeshi press reporting of the 1 July 2026 resumption',
      sourceUrl: 'https://biman-airlines.com/',
      verifiedDate: '2026-08-18',
      reviewDueDate: '2026-10-02',
      note: 'Route Verification Refresh Batch 1 (18 August 2026): re-checked. Independent Bangladeshi press reporting (BSS News, Dhaka Tribune) corroborates Biman\'s own notice: the Dhaka-Sylhet-Manchester service resumed 1 July 2026 after a four-month suspension (the suspension itself ran roughly February/March-June 2026, i.e. entirely before both the original 30 July check and this refresh — not a new development), operating two weekly flights every Tuesday and Saturday via Sylhet, matching this record\'s existing frequency claim exactly. No suspension or further disruption found since the 1 July resumption. The notice still does not identify aircraft, terminal or transfer arrangements, so none is claimed. This is a connecting, multi-leg service pattern with a documented volatile history — classified CONNECTING / STRUCTURAL. 45-day review window per the locked verification cadence policy (shorter than the 90-day STABLE window, given the route\'s own suspension/relaunch history).',
    },
    // routeServiceConnections (22 Aug 2026, Connecting Journey Structure):
    // both legs evidenced by the same single source quoted above — Biman's
    // own official notice names the rotation itself as "DHAKA-MANCHESTER-
    // DHAKA (VIA SYLHET)", i.e. a single named stop for both the outbound
    // and return half of one round-trip service, not two independently
    // sourced legs. Sylhet's Osmani International Airport IATA code is ZYL.
    routeServiceConnections: { outbound: ['ZYL'], return: ['ZYL'] },
    intro:
      "Manchester to Dhaka is a connecting journey with one stop via Sylhet, not a nonstop service. When JetStash last checked it on 18 August 2026, Biman Bangladesh Airlines' official notice said this route resumed from 1 July 2026 and operated every Tuesday and Saturday; JetStash has not re-confirmed the current schedule since. The notice does not establish aircraft, terminal or transfer arrangements, and this service has a documented history of suspension and relaunch — confirm the live routing and schedule directly with Biman before booking.",
    bookingWindowNote:
      'This route\'s service history has been too unstable for a reliable booking-window pattern. If currently operating, confirm the live schedule and exact stop pattern directly with Biman Bangladesh Airlines before booking, especially around Eid, when demand and disruption risk both rise.',
    peakPeriodIds: ['eid-al-fitr', 'eid-al-adha', 'uk-summer-holidays'],
  },
  {
    slug: 'manchester-sylhet',
    airportSlug: 'manchester',
    destinationSlug: 'sylhet',
    flightTime: 'Being verified: a Biman Manchester to Sylhet flight was tracked operating on 13 October 2026',
    frequency: 'One flight tracked as operated (13 October 2026), with further departures scheduled for 20 and 24 October 2026; no operating pattern or December schedule is confirmed',
    airlineSlugs: ['biman-bangladesh'],
    isDirect: true,
    verification: {
      status: 'unverified',
      sourceName: "Manchester Airport's own current Sylhet destination page (manchesterairport.co.uk/destinations-and-guides/sylhet/), directly fetched, set against Biman Bangladesh Airlines' current official Manchester-Dhaka-via-Sylhet notice",
      sourceUrl: 'https://www.manchesterairport.co.uk/destinations-and-guides/sylhet/',
      verifiedDate: '2026-09-04',
      reviewDueDate: '2026-09-18',
      note: 'A genuine, current, directly-fetched contradiction, not a stale or secondary one: Manchester Airport\'s own Sylhet destination page states plainly, "We\'re not flying to this location at the moment, but check back soon for updates!" Biman\'s current official notice says its Dhaka-Manchester-Dhaka flights operate via Sylhet every Tuesday and Saturday. Neither source explains whether that via-Sylhet stop is separately bookable or listed by Manchester Airport as a standalone destination. Kept Verification Pending rather than resolved either way until a source addresses this specific gap. Given the live contradiction, this record carries a shorter review window than the routes.ts default. Route Verification Refresh Batch 2 (19 August 2026): re-checked directly — the Sylhet page is unchanged. Manchester Airport\'s own Dhaka destination page, checked for contrast, carries no equivalent "not flying" notice, suggesting Manchester Airport\'s content system treats Dhaka as currently served and Sylhet as not, specifically. Still does not confirm whether a Sylhet stop is separately bookable. Rolling Reverification Batch 4 (4 September 2026): re-checked directly again -- wording unchanged, still "We\'re not flying to this location at the moment, but check back soon for updates!" Genuinely reconfirmed, still unresolved against Biman\'s notice. B1 route re-verification Batch 2 (19 October 2026): Manchester Airport’s Sylhet page, reread, no longer shows the “not flying to this location” notice; it is now a neutral destination guide (flight time 8 hours). Flight-tracker data (planefinder.net, BG208, a secondary source) shows Manchester to Sylhet operated on 13 October 2026, scheduled again on Tuesday 20 and Saturday 24 October, continuing Sylhet to Dhaka. Biman’s own site remained behind a bot check (not bypassed). The outdated “not served” wording was replaced; the record stays unverified because the evidence is tracker-only and covers October, not the December schedule.',
    },
    intro:
      'A Biman Bangladesh Airlines flight from Manchester to Sylhet, continuing to Dhaka, was tracked operating on 13 October 2026, with further departures scheduled for 20 and 24 October 2026. Biman’s own schedule could not be checked, so no regular operating pattern or December schedule is confirmed. Check the current routing and operating days directly with Biman before booking.',
    bookingWindowNote:
      'This route\'s service history has been too unstable for a reliable booking-window pattern. If currently operating, confirm the live schedule and exact stop pattern directly with Biman Bangladesh Airlines before booking, especially around Eid, when demand and disruption risk both rise.',
    peakPeriodIds: ['eid-al-fitr', 'eid-al-adha', 'uk-summer-holidays'],
  },
  {
    slug: 'london-heathrow-sylhet',
    airportSlug: 'london-heathrow',
    destinationSlug: 'sylhet',
    flightTime: 'Being verified: Biman BG202 from Heathrow to Sylhet was tracked operating in October 2026',
    frequency: 'Tracked October 2026 departures only; the December schedule is not confirmed',
    airlineSlugs: ['biman-bangladesh'],
    isDirect: true,
    verification: {
      status: 'unverified',
      sourceName: "Heathrow's own live flight-tracking page for flight BG202, plus multiple independent flight-schedule aggregators describing BG202 as routing via Sylhet",
      sourceUrl: 'https://www.heathrow.com/departures/terminal-4/flight-details/BG202',
      verifiedDate: '2026-09-04',
      reviewDueDate: '2026-09-18',
      note: 'Added this session (founder-directed correction: the earlier "zero evidence" rejection was inaccurate — real signal exists, even if not yet primary-source-confirmed). Heathrow\'s own site confirms live, current flight-tracking pages for BG201 and BG202 — real evidence of a currently operating London-Dhaka Biman service. Several independent flight-schedule aggregators (flightmapper.net, Skyscanner, FlightsFrom.com and others — not treated as primary sources here, per this project\'s sourcing standard) consistently describe BG202 as making a scheduled stop at Sylhet, and some describe London-Sylhet as a separately bookable itinerary on that same flight. Biman\'s current official Manchester notice separately confirms a Manchester-Dhaka service via Sylhet, but neither that notice nor a Heathrow primary source confirms the stop or schedule for this Heathrow service. Held as Verification Pending rather than added as confirmed or excluded outright: real signal, not yet primary-source-proof. Do not publish a specific duration, frequency or stop-pattern claim until a genuine Biman or Heathrow route-specific source resolves this. Route Verification Refresh Batch 2 (19 August 2026): re-opened BG201/BG202 directly on Heathrow\'s own site — both are tracked only under Dhaka as the named endpoint, with no distinct London-Sylhet flight-detail page in Heathrow\'s own system; the source URL above has been corrected to the current live page (the previous URL pointed at a stale terminal designation). Biman\'s own site was inaccessible this session (persistent Cloudflare check). Rolling Reverification Batch 4 (4 September 2026): re-opened BG202 directly again -- still tracked only under Dhaka as the named endpoint on Heathrow\'s own system, no distinct Sylhet flight-detail page. Biman\'s own site attempted again directly, still returns a Cloudflare "Just a moment..." challenge -- BLOCKED, not bypassed. Genuinely reconfirmed, still unresolved. B1 route re-verification Batch 2 (19 October 2026): flight-tracker data (planefinder.net, BG202, a secondary source) shows BG202 operating London Heathrow to Sylhet on 16, 17 and 19 October 2026 and continuing Sylhet to Dhaka, with flights scheduled 22 to 25 October. This resolves the earlier question of whether BG202 stops at Sylhet for October operations. Heathrow’s BG202 page rendered no flight details and Biman’s site remained behind a bot check, so the record stays unverified (tracker-only, October only).',
    },
    intro:
      'Biman Bangladesh Airlines flight BG202 from London Heathrow to Sylhet, continuing to Dhaka, was tracked operating in October 2026. This has not been confirmed against Biman’s or Heathrow’s own schedule, so no duration, frequency or December schedule is published here. Check directly with Biman Bangladesh Airlines for the current routing before booking.',
    bookingWindowNote:
      'No JetStash-logged fare history exists for this route, and the underlying schedule itself is unconfirmed. Check directly with Biman Bangladesh Airlines for the current routing and schedule before planning around any assumed booking window.',
    peakPeriodIds: [],
  },
  {
    slug: 'manchester-doha',
    airportSlug: 'manchester',
    destinationSlug: 'doha',
    flightTime: 'Direct service listed by Manchester Airport; check the exact flight for duration',
    frequency: 'Qatar Airways direct service listed by Manchester Airport; frequency not published there',
    airlineSlugs: ['qatar-airways'],
    isDirect: true,
    verification: {
      status: 'verified',
      sourceName: 'Manchester Airport official Qatar Airways operator page',
      sourceUrl: 'https://www.manchesterairport.co.uk/flight-operators/qatar-airways/',
      verifiedDate: '2026-12-06',
      reviewDueDate: '2027-03-06',
      note: '6 December 2026: reopened the Manchester Airport Qatar Airways operator page, which still explicitly says Qatar Airways flies direct from Manchester to Doha. The airport’s own day boards also showed Qatar Airways QR024 to Doha and QR023 from Doha for Sunday 6 December. These are corroboration of a direct service on the pair, not evidence of a repeating timetable, frequency or typical journey time. Retained the stable 90-day review cadence and the existing qualified wording; no fare or new timings are inferred. Previous verification: Founder-approved truth correction (21 October 2026): Manchester Airport\'s own Qatar Airways operator page was fetched directly (HTTP 200; copy, headers and SHA-256 hashes kept outside the repository in C:\\Users\\faiz2\\jetstash-route-reverification-2026-10-21\\doha\\). It states "Qatar Airways flies direct to Doha, with onward connections through Hamad International Airport" and that Qatar Airways flights use Terminal 2. It gives no flight duration, operating days or frequency. Qatar Airways\' own Manchester-Doha page, read the same day, now says only "Qatar Airways operates flights from Manchester to Doha" and gives no duration or frequency, so the earlier "Under 7h" flight time, the "regular"/"high frequency" wording, the comparison with South Asia routes and the route-specific school-holiday premium and peak-demand periods are removed as unsupported. No route-status event or route warning exists for this pair and no schedule instability was found, so it stays STABLE under ROUTE_VERIFICATION_CADENCE_POLICY.md (90-day window, review due 19 January 2027). The review date is when JetStash will recheck, not a guarantee that the service holds until then. Previous verification follows. Route Verification Refresh Batch 1 (18 August 2026): Qatar Airways\' own booking route for this pair remains live and direct; no active route-status event or announced schedule change found specific to this pair (unlike the London Heathrow-Doha pairing, see that record\'s own note). Classified STABLE — 90-day review window per the locked verification cadence policy.',
    },
    intro:
      'Qatar Airways flies direct from Manchester to Doha, giving the North of England access to the Gulf without travelling to London first. It works both as a destination and as a connecting gateway onward through Hamad International Airport.',
    bookingWindowNote:
      'JetStash has no evidence yet of when fares on this route rise or fall. Compare the direct Qatar Airways option with connecting itineraries for your exact dates, and check baggage and ticket conditions before booking.',
    peakPeriodIds: [],
  },
  {
    slug: 'manchester-jeddah',
    airportSlug: 'manchester',
    destinationSlug: 'jeddah',
    // B1 route re-verification (19 Oct 2026): fail-closed. The previous
    // record claimed "10h, one stop", "Daily, connecting via Doha", Qatar
    // Airways as the operator and "no current direct service" (isDirect:
    // false), none of it sourced (4 Oct 2026 audit note, preserved below).
    // A 19 Oct 2026 Google Flights search for 15 Dec 2026 listed a Saudia
    // nonstop MAN-JED row, which contradicts "no direct" but is not
    // airline-confirmed. Per the standing rule for a route under genuine
    // dispute, the shape is left unspecified with an 'unverified' record, so
    // the page shows neutral verification-pending copy and no fare until
    // Saudia's own schedule confirms or rules out the nonstop.
    flightTime: 'Being re-checked: stop pattern and journey time are not confirmed',
    frequency: 'Being re-checked: operators and schedule are not confirmed',
    airlineSlugs: [],
    isDirect: true,
    serviceShape: 'unspecified',
    // verifiedDate/reviewDueDate are the original 4 October 2026 audit dates,
    // deliberately not extended by B1 (no qualifying evidence was found).
    verification: { status: 'unverified', sourceName: 'JetStash portfolio evidence audit', verifiedDate: '2026-10-04', reviewDueDate: '2026-10-18', note: 'No qualifying route-level source is recorded for the stated Doha routing, daily frequency or journey time. A booking-engine result may prove an itinerary for a searched date, but not these standing claims. B1 route re-verification (19 October 2026): a Google Flights search made on 19 October 2026 for 15 December 2026 listed a Saudia nonstop Manchester-Jeddah option. That is not confirmation from Saudia\'s own schedule, so neither a direct service nor its absence is asserted, and the previously stated Doha routing, daily frequency, journey time and no-direct claims were removed. Manchester Airport\'s current Jeddah guide names no airline. Result: FAIL on the previous claims, now verification-pending; review date intentionally not extended.' },
    intro:
      'Manchester to Jeddah service details are being re-checked. Connecting itineraries are sold, and a possible seasonal nonstop has not been confirmed from the airline\'s own schedule. Check the exact flight, stops and journey time for your dates before booking.',
    bookingWindowNote:
      'Ramadan and the weeks immediately before Hajj season are typically the highest-demand windows for Jeddah travel. Check the exact itinerary, stops and fare conditions for your dates before booking.',
    peakPeriodIds: ['ramadan', 'pre-hajj', 'school-half-terms-umrah'],
  },
  {
    slug: 'birmingham-madinah',
    airportSlug: 'birmingham',
    destinationSlug: 'madinah',
    // B1 route re-verification (19 Oct 2026): Qatar Airways and Saudia were
    // removed and "8h 50m" / "Daily" hedged; none was sourced. Turkish
    // Airlines' own route page markets this pair. The record stays
    // 'unverified' with its original dates (INCONCLUSIVE, not extended).
    flightTime: 'Connecting; stops and journey time vary by itinerary',
    frequency: 'Connecting options exist; exact schedules and frequency have not been independently established',
    airlineSlugs: ['turkish-airlines'],
    isDirect: false,
    verification: { status: 'unverified', sourceName: 'JetStash portfolio evidence audit', verifiedDate: '2026-10-04', reviewDueDate: '2026-10-18', note: 'No qualifying route-level source is recorded for the stated operators, hubs, daily frequency or journey time. Those claims require fresh external verification before they can be treated as current. B1 route re-verification (19 October 2026): Turkish Airlines\' own Birmingham-Medina route page (turkishairlines.com/en/flights-from-birmingham-1-to-medina) markets this pair for November and December 2026 dates; Birmingham Airport\'s destination index lists no Madinah page. Qatar Airways, Saudia, the 8h 50m duration and daily frequency were not supported and were removed. Result: INCONCLUSIVE; review date intentionally not extended.' },
    intro:
      'Birmingham has no direct Madinah service. Turkish Airlines markets a connecting itinerary for this route, and other connecting options may exist. Stops and journey time vary, so check the exact itinerary for your dates before booking.',
    bookingWindowNote:
      'For Umrah travel specifically, compare flying into Jeddah and travelling overland to Madinah against a connection into Madinah itself. Check the exact itineraries, total journey time and current fares for both options before booking.',
    peakPeriodIds: ['ramadan', 'pre-hajj', 'school-half-terms-umrah'],
  },
  {
    slug: 'birmingham-mumbai',
    airportSlug: 'birmingham',
    destinationSlug: 'mumbai',
    flightTime: 'Journey duration varies by connection and has not been independently established.',
    frequency: 'Connecting options exist; exact schedules and frequency have not been independently verified — check directly with the airline or a booking site.',
    // Only the airlines Birmingham Airport's own Mumbai page actually names
    // AND that already exist in data/airlines.ts — the source also lists
    // Air France, KLM, Lufthansa and Swiss, which are omitted here because
    // they have no registry entry, not because the source doesn't name
    // them. See the route-level verification note below: the source names
    // these airlines and separately names hub cities, but never maps any
    // specific airline to any specific hub — no such mapping is asserted
    // anywhere in this route's copy either.
    airlineSlugs: ['air-india', 'emirates', 'qatar-airways', 'saudia', 'turkish-airlines'],
    isDirect: false,
    verification: {
      status: 'verified',
      sourceName: "Birmingham Airport's own official Mumbai destination page (airport.birminghamairport.co.uk)",
      sourceUrl: 'https://airport.birminghamairport.co.uk/destinations/where-we-fly/mumbai/',
      verifiedDate: '2026-10-19',
      reviewDueDate: '2026-12-03',
      note: 'B1 route re-verification (19 October 2026): the same official Birmingham Airport Mumbai page was reread directly and still states "There are currently no direct flights to Mumbai", lists hub cities Amsterdam, Delhi, Dubai, Istanbul and Paris, and names Air France, Air India, Emirates, KLM, Lufthansa, Qatar Airways, Turkish Airlines, Saudia and Swiss. Re-dated on the same CONNECTING / STRUCTURAL 45-day cadence (previous record: verified 18 August 2026, review due 2 October 2026). Route Verification Refresh Batch 1 (18 August 2026): re-checked against Birmingham Airport\'s own current Mumbai destination page (search-indexed content, per this project\'s standing rule that a direct-fetch block does not itself block evidence when the same official page is independently reachable another way) — unchanged in substance from the prior check. This source confirms only that no direct Birmingham–Mumbai flight currently exists ("There are currently no direct flights to Mumbai"), and separately names hub cities (Amsterdam, Delhi, Dubai, Istanbul, Paris) and airlines (Air France, Air India, Emirates, KLM, Lufthansa, Qatar Airways, Turkish Airlines, Saudia, Swiss) it associates with reaching Mumbai from Birmingham. It does not map any specific airline to any specific hub, and does not establish total journey duration, frequency, demand periods, fare behaviour, or self-transfer risk for any named itinerary — none of those are claimed anywhere in this route\'s public copy. Does not by itself change the public "Connecting route" display, which already follows from isDirect: false regardless of this record. This is a structural "no direct service" claim depending on the airport\'s own current destination list staying accurate, not a single schedule fact — classified CONNECTING / STRUCTURAL, 45-day review window per the locked verification cadence policy.',
    },
    intro:
      'Birmingham has no direct service to Mumbai. Birmingham Airport\'s own destination page confirms this, and separately lists Air India, Emirates, Qatar Airways, Saudia and Turkish Airlines among the airlines connecting Birmingham to Mumbai and hub cities including Amsterdam, Delhi, Dubai, Istanbul and Paris — the source does not say which airline uses which hub, so treat any specific routing as unconfirmed and compare options directly before booking.',
    bookingWindowNote:
      'Every itinerary on this route involves at least one connection, so total journey time, layover length, baggage-transfer conditions and ticket flexibility matter as much as the headline fare. Compare these details directly with the airline or a booking site — this route does not currently have an independently verified duration, frequency or fare pattern to base timing advice on.',
    peakPeriodIds: [],
  },
  {
    slug: 'glasgow-dubai',
    airportSlug: 'glasgow',
    destinationSlug: 'dubai',
    flightTime: 'About 7h 20m direct to Dubai; 8h 15m back (Emirates timetable, mid-November 2026; varies by season)',
    frequency: '7 flights per week (Emirates; seasonal variation possible)',
    airlineSlugs: ['emirates'],
    isDirect: true,
    verification: {
      status: 'verified',
      sourceName: 'Emirates official Glasgow-Dubai route page',
      sourceUrl: 'https://www.emirates.com/english/destinations/gla/dxb/flights-from-glasgow-to-dubai/',
      verifiedDate: '2026-11-10',
      reviewDueDate: '2027-02-08',
      note: 'Route Verification Refresh (10 November 2026): re-read in Chrome on Emirates\' own Glasgow–Dubai route page. Its schedule for 11–17 November shows EK 28 on all seven days (13:35, 7h 20m, Airbus A380) and EK 27 back on all seven days (07:15, 8h 15m), so 7 flights per week is unchanged. The earlier 7h 40m figure was the August reading; the displayed duration is now the current Emirates timetable figure, and Emirates durations vary by season. No active route-status event found. Classified STABLE — 90-day review window per the locked verification cadence policy.',
    },
    intro:
      'Emirates\' Glasgow to Dubai service is Scotland\'s longest-established direct long-haul route, giving the West of Scotland genuine non-stop access to the Gulf without travelling south first.',
    bookingWindowNote:
      'Less sensitive to booking window than the South Asia routes. UK school holidays and the winter months carry the clearest premium; outside those, fares are comparatively stable year-round.',
    peakPeriodIds: ['christmas-new-year', 'february-half-term', 'easter-holidays'],
  },
  {
    slug: 'edinburgh-dubai',
    airportSlug: 'edinburgh',
    destinationSlug: 'dubai',
    flightTime: 'About 7h 15m direct to Dubai; 8h 15m back (Emirates timetable, mid-November 2026; varies by season)',
    frequency: '7 flights per week (Emirates; seasonal variation possible)',
    airlineSlugs: ['emirates'],
    isDirect: true,
    verification: {
      status: 'verified',
      sourceName: 'Emirates official Edinburgh-Dubai route page',
      sourceUrl: 'https://www.emirates.com/uk/english/destinations/edi/dxb/flights-from-edinburgh-to-dubai/',
      verifiedDate: '2026-11-10',
      reviewDueDate: '2027-02-08',
      note: 'Route Verification Refresh (10 November 2026): re-read in Chrome on Emirates\' own Edinburgh–Dubai route page. Its schedule for 11–17 November shows EK 24 on all seven days (20:50 on six days and 20:25 on Tuesday; 7h 15m, Airbus A350) and EK 23 back on all seven days (14:40, or 14:15 on Tuesday; 8h 15m), so 7 flights per week is unchanged. The earlier 7h 55m figure was the August reading; the displayed duration is now the current Emirates timetable figure, and Emirates durations vary by season. No active route-status event found. Classified STABLE — 90-day review window per the locked verification cadence policy.',
    },
    intro:
      'Emirates operates a direct Edinburgh to Dubai service after a four-year gap, giving Scotland\'s capital a long-haul gateway independent of Glasgow. Both Scottish airports are worth comparing on the same dates, because schedules and fares can differ.',
    bookingWindowNote:
      'As one of two regular Scotland to Dubai options, fares here are comparatively stable outside UK school holidays. Worth comparing against the Glasgow service on the same dates before booking, since operating days and pricing can differ between the two.',
    peakPeriodIds: ['christmas-new-year', 'february-half-term', 'easter-holidays'],
  },
  {
    slug: 'newcastle-dubai',
    airportSlug: 'newcastle',
    destinationSlug: 'dubai',
    flightTime: 'About 7h 10m direct to Dubai; 7h 55m back (Emirates timetable, mid-November 2026; varies by season)',
    frequency: '7 flights per week (Emirates; seasonal variation possible)',
    airlineSlugs: ['emirates'],
    isDirect: true,
    verification: {
      status: 'verified',
      sourceName: 'Emirates official Newcastle-Dubai route page',
      sourceUrl: 'https://www.emirates.com/uk/english/destinations/ncl/dxb/flights-from-newcastle-to-dubai/',
      verifiedDate: '2026-11-10',
      reviewDueDate: '2027-02-08',
      note: 'Route Verification Refresh (10 November 2026): re-read in Chrome on Emirates\' own Newcastle–Dubai route page. Its schedule for 11–17 November shows EK 36 on all seven days (13:15, 7h 10m) and EK 35 back on all seven days (07:25, 7h 55m), so 7 flights per week is unchanged. The earlier 7h 45m figure was the August reading; the displayed duration is now the current Emirates timetable figure, and Emirates durations vary by season. No active route-status event found. Classified STABLE — 90-day review window per the locked verification cadence policy.',
    },
    intro:
      'Emirates\' Newcastle to Dubai service gives the North East genuine long-haul access to the Gulf without the drive to Manchester, and it doubles as a connecting gateway onward to South Asia.',
    bookingWindowNote:
      'Comparatively stable pricing outside UK school holidays. For onward South Asia connections via Dubai, book the connecting leg as part of the same itinerary rather than as separate tickets, to protect against missed-connection risk.',
    peakPeriodIds: ['christmas-new-year', 'february-half-term', 'easter-holidays'],
  },
  {
    slug: 'london-gatwick-ahmedabad',
    airportSlug: 'london-gatwick',
    destinationSlug: 'ahmedabad',
    flightTime: 'Unverified — genuinely conflicting sources',
    frequency: 'Unverified — genuinely conflicting sources',
    airlineSlugs: ['air-india'],
    isDirect: true,
    verification: {
      status: 'unverified',
      sourceName: "Air India's own current booking/schedule surfaces and current commercial offer terms, genuinely conflicting",
      sourceUrl: 'https://www.airindia.com/en-in/book-flights/ahmedabad-to-london-flights',
      verifiedDate: '2026-09-04',
      reviewDueDate: '2026-09-18',
      note: 'Route Verification Refresh Batch 1 correction (18 August 2026): a same-session re-check initially treated a 2025-dated Air India "Safety Pause" announcement (Ahmedabad-London moving from Gatwick to Heathrow, 1 August-30 September) as current 2026 operational fact — it was not; that announcement is dated 2025 and describes August-September 2025, not 2026, and was corrected after independent founder verification. Current 2026 primary Air India surfaces genuinely conflict: Air India\'s own current Ahmedabad-London booking page presently resolves August 2026 schedule results to Heathrow (LHR), while a current Air India commercial offer explicitly advertises Ahmedabad-London Gatwick travel valid through 31 December 2026, and Air India\'s own May 2026 international network-rationalisation announcement (through August 2026) does not list this route as moved to Heathrow. No confirmed 2026 relocation or service change is established here — only a genuine, current contradiction across Air India\'s own surfaces. Kept unverified pending resolution; re-check directly with Air India before assuming either airport. 14-day review window per the locked verification cadence policy\'s DISPUTED category. Route Verification Refresh Batch 2 (19 August 2026): re-opened Air India\'s own London-Ahmedabad pages directly, both directions — both header as "London (LHR)" with no Gatwick reference found anywhere on either page, and AI171 (historically the Ahmedabad-Gatwick flight) remains the one flight shown as direct, with no airport label of its own beyond the page\'s generic LHR heading. A live, date-specific Air India booking search that could confirm AI171\'s actual current arrival airport could not be completed this session (the interactive date-picker did not respond to automated interaction). This is genuinely new but inconclusive — consistent with either a real move to Heathrow or a generic "LHR" template label — so the airport assignment remains unresolved. Rolling Reverification Batch 4 (4 September 2026): re-opened both of Air India\'s own current directional pages for this exact pair. They now directly contradict each other by name, not just by generic heading: the Ahmedabad-to-London page carries its own sub-heading "Airport Information on AMD to LGW flight" and identifies the London airport as "London Gatwick Airport, IATA code LGW, South terminal" -- while the reverse London-to-Ahmedabad page, fetched in the same session, carries the sub-heading "Airport Information on LHR to AMD flight" and identifies "Heathrow Airport, IATA code LHR, Terminal 1". Neither page has moved off its own stated airport since being checked, but the two pages disagree with each other outright. Both pages also show different named "first/last flight" numbers than were recorded in the 19 August check (AI2918/AI2546 and AI162/AI130 rather than AI171), a further sign this specific page template\'s flight-number and airport fields are not a stable, trustworthy single source of truth. This deepens rather than resolves the existing contradiction; still genuinely unresolved. B1 route re-verification Batch 2 (19 October 2026): Gatwick’s own departures board listed Air India AI160 to Ahmedabad at 21:00 on 19 October 2026; flight-tracker data (planefinder.net, secondary) shows AI160 London Gatwick to Ahmedabad flown on 12, 13, 15 and 17 October 2026 (Boeing 777-300ER) and scheduled to 26 October; an AeroRoutes schedule-filing report (28 September 2026, secondary) shows Ahmedabad-Gatwick continuing at 4 weekly, reducing to 3 weekly from 1 March 2027. Air India’s own London-Ahmedabad page still states “Direct flight from London to Ahmedabad: 0” with connecting first and last flights. Conflict preserved; the record stays unverified and is not re-dated.',
    },
    intro:
      'Air India flight AI160 from London Gatwick to Ahmedabad was seen on Gatwick’s own departures board and tracked operating in October 2026. Air India’s own London–Ahmedabad page still lists no direct flight, so the sources conflict and this route is not yet confirmed. Confirm the airport, operating days and itinerary directly with Air India before booking.',
    bookingWindowNote:
      "Because this route's own current airport is unresolved, compare the full itinerary Air India actually offers for your dates — including which London airport it lists — rather than assuming Gatwick. Navratri and Diwali are the periods most likely to move demand and fares on any Gujarat route regardless.",
    peakPeriodIds: ['navratri', 'diwali', 'uk-summer-holidays'],
  },
  {
    slug: 'london-gatwick-amritsar',
    airportSlug: 'london-gatwick',
    destinationSlug: 'amritsar',
    flightTime: 'Direct; check the live schedule for duration',
    frequency: 'Non-stop service shown by Air India; exact operating days vary',
    airlineSlugs: ['air-india'],
    isDirect: true,
    verification: {
      status: 'verified',
      sourceName: 'Air India official London-Amritsar booking route and newsroom press release',
      sourceUrl: 'https://www.airindia.com/en-in/book-flights/london-to-amritsar-flights',
      verifiedDate: '2026-09-17',
      reviewDueDate: '2026-10-17',
      note: 'Route Verification Refresh Batch 1 (18 August 2026): Air India\'s own current booking route and its own newsroom press release both still identify London Gatwick (LGW) to Amritsar (ATQ) as a nonstop route (3x weekly, Boeing 787-8); no cancellation or suspension found. However, Air India\'s Gatwick India network is not currently stable — its sibling Gatwick-Ahmedabad service was found this same session to be temporarily inoperative, replaced by a Heathrow service, as part of Air India\'s wider "Safety Pause" operational adjustment (1 Aug-30 Sept 2026; see london-gatwick-ahmedabad\'s own record, left unrefreshed this batch). No evidence was found that Amritsar is specifically affected, but given the adjacent disruption on the same Gatwick-India network, this is classified RECENT / CHANGING rather than STABLE as a precaution — 30-day review window per the locked verification cadence policy, not the 90-day STABLE window. Due-date reverification (17 September 2026, Batch 6): the 18 August check\'s own cited booking-route URL, reopened fresh today, still shows the same self-contradicting template already documented on this route\'s sibling disputed pairs (london-gatwick-ahmedabad, birmingham-ahmedabad) — a structured "0 direct flights connect London and Amritsar" field alongside marketing copy that still says "fly directly", with no clear Gatwick-vs-Heathrow airport distinction anywhere on the page. That page alone is not treated as sufficient current evidence. The 27 March 2023 launch press release, while still live and uncontradicted, is HISTORICAL launch-announcement evidence and is not relied on alone to renew a September 2026 claim. Genuine current primary evidence was found instead: Air India\'s own 16 February 2026 newsroom press release on its Northern Summer Schedule 2026 product deployment, reopened and reread in full today, states under "From 01 August 2026" (already passed) that "Air India\'s flights to Birmingham from Amritsar and Delhi, and to London (Gatwick) from Ahmedabad and Amritsar will be operated with Air India\'s legacy B777-300ER, replacing the currently deployed legacy B787-8". This is current, dated, primary confirmation that the route\'s continued existence and Air India as the operator are both CURRENTLY SUPPORTED — but it also directly contradicts this record\'s own prior "Boeing 787-8" note, corrected here to B777-300ER. No current 2026 primary source (only the 2023 press release, historical-only) reconfirms the "3x weekly"/"Mon-Thu-Sat" frequency or operating-days detail, so that specificity is not restated as current fact — consistent with this route\'s own public frequency field, already deliberately hedged to "exact operating days vary" since the 28 July 2026 truth correction (see the resolved lgw-atq-reduced-frequency route-warning, data/route-warnings.ts). Gatwick Airport\'s own site was checked again this session; no route-specific Amritsar destination page exists there (404), consistent with the 18 August finding. Net effect: retained verified — direct-service-exists and Air India-operated are the two claims current primary evidence actually supports — with the stale aircraft detail corrected and the frequency/operating-days claim left unasserted rather than administratively renewed. No public-facing field required a wording change: flightTime/frequency/intro/bookingWindowNote were already appropriately hedged, named no specific frequency or aircraft, and remain truthful under this evidence; only this internal verification note (never publicly rendered) is corrected. Remains RECENT / CHANGING given the unresolved booking-page evidence-quality concern — 30-day review window per the locked verification cadence policy. B1 route re-verification Batch 2 (19 October 2026): Air India’s own London-Amritsar page showed “Direct flight from London to Amritsar: 1 (from LGW)”. An AeroRoutes schedule-filing report (28 September 2026, secondary) states Amritsar-London Gatwick 3 weekly service cancelled from 25 October 2026. Not confirmed by Air India; the route is left unresolved (verification-pending) and is NOT labelled ended. Re-check after 25 October 2026.',
    },
    intro:
      'Air India runs a direct Gatwick to Amritsar service. If you are starting in the Midlands, compare it with the connection options from Birmingham on your exact dates rather than assuming the two airports offer the same routing.',
    bookingWindowNote:
      'This service does not operate daily. Confirm the specific flight day before booking, and compare Gatwick with the connection options from Birmingham for your travel dates rather than assuming either airport offers the same routing.',
    peakPeriodIds: ['baisakhi', 'diwali', 'uk-summer-holidays'],
  },
  {
    // Canonical route addition (7 Sept 2026): a genuine current direct
    // Qatar Airways Gatwick-Doha service existed in Manchester's and
    // Heathrow's own sibling records' evidence pattern (see
    // manchester-doha, london-heathrow-doha) but had no Route record of
    // its own — Gatwick's own longHaulRoutes list (data/airports.ts)
    // already named Doha without any backing Route, the same class of
    // catalogue gap already found and fixed for Karachi/Madinah elsewhere
    // this session, but here the underlying service is genuinely real
    // rather than unsupported. Independently reverified before adding,
    // per this file's own verification note below.
    slug: 'london-gatwick-doha',
    airportSlug: 'london-gatwick',
    destinationSlug: 'doha',
    // Deliberately not a specific duration, matching london-heathrow-doha's
    // own established wording for this exact city pair — a single-day
    // flight-status observation supports a real flight (see verification
    // note) but not a durable "typical duration" claim across the wider
    // schedule.
    flightTime: 'Direct; duration varies by schedule',
    // Deliberately no specific weekly/daily figure — see verification note.
    frequency: 'Qatar Airways direct service; current weekly frequency not reconfirmed, so check your date.',
    airlineSlugs: ['qatar-airways'],
    isDirect: true,
    verification: {
      status: 'verified',
      sourceName: 'Qatar Airways Gatwick to Doha booking guide',
      sourceUrl: 'https://www.qatarairways.com/en-pl/destinations/flights-to-doha/from-london-gatwick.html',
      verifiedDate: '2026-12-07',
      reviewDueDate: '2027-01-06',
      note: "7 December 2026: Qatar Airways names the exact Gatwick to Doha route in its direct-flights guide. Gatwick Airport names Doha in its route list and Qatar Airways in its North Terminal directory. The flight record for QR330 on 6 December corroborates operation on the exact pair. This is not evidence of a repeating frequency or a typical duration. Review after 30 days. Previous evidence: canonical route addition (7 September 2026): Qatar Airways' own dedicated \"Book flights to Doha (DOH) from London Gatwick (LGW)\" page is live, matching the identical from-<origin>.html pattern already used as primary evidence for this airline's Heathrow-Doha and Manchester-Doha sibling records. Independently corroborated the same session via Qatar Airways' own live Flight Status search (fs.qatarairways.com/flightstatus): flight QR330, Gatwick (LGW) to Doha (DOH), status SCHEDULED, checked for 7 September 2026 (the same day), departing 09:00 local London and arriving 17:40 local Doha. This is a single-day live-schedule observation, not a published multi-day frequency table, so no specific weekly frequency is asserted from it and this is classified RECENT/CHANGING (30-day window) rather than STABLE for this first verification, per the locked verification cadence policy — matching london-heathrow-doha's own current classification for the same reason (a newly-added record gets the cautious window; a longer verification history can earn STABLE later). Qatar Airways' generic 'flights to Doha from London' marketing page resolves to Heathrow only and does not mention Gatwick, so it was not used as evidence for this specific pairing.",
    },
    previousVerifications: [{
      status: 'verified',
      sourceName: "Qatar Airways' own official Gatwick-Doha booking route, corroborated by the airline's own live Flight Status system",
      sourceUrl: 'https://www.qatarairways.com/en-gb/destinations/flights-to-doha/from-london-gatwick.html',
      verifiedDate: '2026-09-07',
      reviewDueDate: '2026-10-07',
      note: "Canonical route addition (7 September 2026): Qatar Airways' own dedicated \"Book flights to Doha (DOH) from London Gatwick (LGW)\" page is live, matching the identical from-<origin>.html pattern already used as primary evidence for this airline's Heathrow-Doha and Manchester-Doha sibling records. Independently corroborated the same session via Qatar Airways' own live Flight Status search (fs.qatarairways.com/flightstatus): flight QR330, Gatwick (LGW) to Doha (DOH), status SCHEDULED, checked for 7 September 2026 (the same day), departing 09:00 local London and arriving 17:40 local Doha. This is a single-day live-schedule observation, not a published multi-day frequency table, so no specific weekly frequency is asserted from it and this is classified RECENT/CHANGING (30-day window) rather than STABLE for this first verification, per the locked verification cadence policy — matching london-heathrow-doha's own current classification for the same reason (a newly-added record gets the cautious window; a longer verification history can earn STABLE later). Qatar Airways' generic 'flights to Doha from London' marketing page resolves to Heathrow only and does not mention Gatwick, so it was not used as evidence for this specific pairing.",
    }],
    intro:
      'Qatar Airways operates a direct Gatwick to Doha service, confirmed via the airline\'s route guide and a recent flight record. Check the current schedule directly with Qatar Airways before booking.',
    bookingWindowNote:
      'No route-specific demand pattern has been independently established yet for this pairing — compare fares and schedule for your own dates before booking.',
    peakPeriodIds: [],
  },
  {
    slug: 'manchester-delhi',
    airportSlug: 'manchester',
    destinationSlug: 'delhi',
    flightTime: '9h 30m direct (currently)',
    frequency: '3x weekly direct (reduced from 5x weekly in Feb 2026)',
    airlineSlugs: ['indigo'],
    isDirect: true,
    verification: {
      status: 'verified',
      sourceName: "IndiGo official press release: \"IndiGo Adjusts Wide-body Network to Enhance Operational Resilience and Schedule Reliability\" (4 Feb 2026)",
      sourceUrl: 'https://www.goindigo.in/press-releases/indigo-adjusts-wide-body-network-to-enhance-operational-resilience-and-schedule-reliability.html',
      verifiedDate: '2026-07-23',
      reviewDueDate: '2026-08-31',
      note: 'Primary-sourced directly from IndiGo\'s own press office. This release describes the reduced post-cut schedule (Delhi–Manchester 6E0033/6E0034, Mon/Thu/Sun and Mon/Wed/Thu, effective from 7 and 19 Feb 2026) — it supports the current-schedule claim only. IndiGo\'s separate 2 June 2026 announcement discontinuing Manchester service from 31 August 2026 is a different claim, tracked as its own sourced event in data/route-status-events.ts (Route Status ledger) rather than duplicated or blended into this record.',
    },
    // Truth Reset (final audit): this prose must never duplicate the
    // ledger's own current-change claim — a cancellation or reschedule
    // recorded in data/route-status-events.ts must not leave this text
    // stating a stale date/announcement. The Route Status panel (driven by
    // getRouteStatus()/getRouteStatusCopy()) is the only place the current
    // change is asserted; this intro keeps only the independently verified
    // historical facts and points readers to that panel for current status.
    intro:
      'IndiGo launched the first non-stop Manchester to Delhi service in 25 years in November 2025, flying a two-class Boeing 787-9 leased from Norse Atlantic Airways. It\'s currently the only airline flying this route direct. IndiGo cut frequency from 5x to 3x weekly in February 2026 citing airspace-related operational strain. See the Route Status panel below for the latest verified service status.',
    bookingWindowNote:
      'Diwali and the December to January window are the two periods when fares often rise on this route. This is a single-airline direct service, so it\'s worth comparing against the well-established one-stop Gulf-carrier options on price and schedule regardless of season.',
    peakPeriodIds: ['diwali', 'christmas-new-year', 'uk-summer-holidays'],
    connectingAlternative: {
      typicalStops: 1,
      hubAirports: ['Dubai', 'Doha', 'Abu Dhabi', 'Istanbul'],
      typicalAirlines: ['Emirates', 'Qatar Airways', 'Etihad Airways', 'Turkish Airlines', 'British Airways'],
      typicalJourneyTime: '12 to 15h total, depending on layover length',
    },
  },
  {
    slug: 'manchester-mumbai',
    airportSlug: 'manchester',
    destinationSlug: 'mumbai',
    // 4 Oct 2026 funnel audit: all 37 Search Console queries for this page (522
    // impressions, 90d) are flight/flights/direct-flight searches, and UK SERP
    // titles lead with 'Flights'. Manchester to Delhi is deliberately NOT changed
    // (no query evidence retrieved for it).
    serviceEndedSeoTitle: 'Manchester to Mumbai Flights: Direct Service Ended',
    flightTime: '9h 45m direct (currently)',
    frequency: '4x weekly direct (Mon/Tue/Sat/Sun ex-Manchester, per Feb 2026 schedule)',
    airlineSlugs: ['indigo'],
    isDirect: true,
    verification: {
      status: 'verified',
      sourceName: "IndiGo official press release: \"IndiGo Adjusts Wide-body Network to Enhance Operational Resilience and Schedule Reliability\" (4 Feb 2026)",
      sourceUrl: 'https://www.goindigo.in/press-releases/indigo-adjusts-wide-body-network-to-enhance-operational-resilience-and-schedule-reliability.html',
      verifiedDate: '2026-07-23',
      reviewDueDate: '2026-08-31',
      note: 'Primary-sourced directly from IndiGo\'s own press office. This release describes the reduced post-cut schedule (Mumbai–Manchester 6E0031/6E0032, departing Manchester Mon/Tue/Sat/Sun) — it supports the current-schedule claim only. IndiGo\'s separate 2 June 2026 announcement discontinuing Manchester service from 31 August 2026 is a different claim, tracked as its own sourced event in data/route-status-events.ts (Route Status ledger) rather than duplicated or blended into this record.',
    },
    // Truth Reset (final audit): see manchester-delhi's identical comment
    // above — this prose keeps only independently verified historical
    // facts; the Route Status panel is the sole owner of the current
    // change, so a cancellation or reschedule in the ledger never leaves a
    // stale date/announcement stranded here.
    // Stale-tense fix (31 Aug 2026, User 3 validation): "remains the only
    // non-stop link" was a present-tense claim baked into permanent launch
    // narrative, with no expiry mechanism of its own — it stayed live
    // exactly as written for as long as the route was verified direct,
    // regardless of what the Route Status ledger later established.
    // Rewritten as a time-bounded historical fact ("at the time") so it
    // can never contradict a later ledger-verified status change.
    intro:
      'IndiGo launched its Mumbai to Manchester service in July 2025 — the airline\'s first ever long-haul route — creating Manchester\'s only non-stop link to Mumbai at the time. As with the Delhi route, it\'s a single-airline direct service rather than a long-established one. See the Route Status panel below for the latest verified service status.',
    bookingWindowNote:
      'Diwali and the December to January window are the two periods when fares often rise on this route. The well-established one-stop Gulf-carrier options below run far more frequently and are worth comparing on price and convenience regardless of season, since this is a single-airline direct service.',
    peakPeriodIds: ['diwali', 'christmas-new-year', 'uk-summer-holidays'],
    connectingAlternative: {
      typicalStops: 1,
      hubAirports: ['Dubai', 'Doha', 'Abu Dhabi'],
      typicalAirlines: ['Emirates', 'Qatar Airways', 'Etihad Airways', 'British Airways'],
      // B1 route re-verification (19 Oct 2026): "12 to 14h total" was not
      // supported; the cheapest December 2026 connecting itineraries seen
      // on 19 Oct ran 20 to 29 hours, so the duration is hedged.
      typicalJourneyTime: 'Varies widely by connection and layover length',
    },
  },
  {
    slug: 'manchester-amritsar',
    airportSlug: 'manchester',
    destinationSlug: 'amritsar',
    // B1 route re-verification (19 Oct 2026): IndiGo removed (it stopped
    // flying to and from Manchester on 31 Aug 2026, per its own 2 Jun 2026
    // release). British Airways and Air India removed as unsourced. "13h
    // 20m", "usually 1 stop" and "multiple daily" were hedged, and the
    // "genuine direct" Birmingham/Gatwick comparison was removed (Gatwick's
    // own Amritsar verification has expired): none was re-verified here. Qatar
    // Airways' own route page markets this pair. connectingAlternative was
    // removed because its stops, hubs and journey time were unsourced. The
    // record stays 'unverified' with its original dates (not extended).
    flightTime: 'Connecting; stops and journey time vary by itinerary',
    frequency: 'Connecting options exist; exact schedules and frequency have not been independently established',
    airlineSlugs: ['qatar-airways'],
    isDirect: false,
    verification: { status: 'unverified', sourceName: 'JetStash portfolio evidence audit', verifiedDate: '2026-10-04', reviewDueDate: '2026-10-18', note: 'No qualifying route-level source is recorded for the stated operators, one-stop pattern, frequency or journey time. Existing fare observations are itinerary-specific and do not establish these standing route claims. B1 route re-verification (19 October 2026): IndiGo, previously listed as an operator, stopped flying to and from Manchester on 31 August 2026 (IndiGo press release, 2 June 2026), so it was removed. Qatar Airways\' own Manchester-Amritsar route page markets this pair but states no stop pattern or duration. British Airways, Air India, the 13h 20m duration and one-stop pattern were not supported and were removed. Result: FAIL on the IndiGo operator claim, now corrected; review date intentionally not extended.' },
    intro:
      'There is no direct Manchester to Amritsar service. Qatar Airways markets a connecting itinerary for this route, and other connecting options may exist; the number of stops and total journey time vary. Check the exact itinerary for your dates before booking.',
    bookingWindowNote:
      'Because every option here involves a connection, total journey time and layover length matter as much as the headline price. Compare the full itinerary for your dates, particularly for family travel with young children or elderly relatives.',
    peakPeriodIds: ['baisakhi', 'diwali', 'uk-summer-holidays'],
  },
  {
    slug: 'manchester-ahmedabad',
    airportSlug: 'manchester',
    destinationSlug: 'ahmedabad',
    // B1 route re-verification (19 Oct 2026): removed the unsourced claim
    // that Doha is "chosen on the large majority of one-stop itineraries
    // booked on this route". "Around 13h", "usually 1 stop" and "multiple
    // daily" were hedged. Etihad Airways and Emirates were removed because
    // no airline-owned source was re-checked for them; Qatar Airways' own
    // route page markets this pair. The Gatwick "UK's only direct service"
    // claim was removed outright (Codex review, 19 Oct 2026): the London
    // airport for that service is itself unresolved in
    // london-gatwick-ahmedabad's own record, so no other airport is named
    // in its place. connectingAlternative was removed because its hubs and
    // journey time were unsourced. The record stays 'unverified' with its
    // original dates (not extended).
    flightTime: 'Connecting; stops and journey time vary by itinerary',
    frequency: 'Connecting options exist; exact schedules and frequency have not been independently established',
    airlineSlugs: ['qatar-airways'],
    isDirect: false,
    verification: { status: 'unverified', sourceName: 'JetStash portfolio evidence audit', verifiedDate: '2026-10-04', reviewDueDate: '2026-10-18', note: 'No qualifying route-level source is recorded for the stated operators, hubs, frequency or journey time. Existing fare observations are itinerary-specific and do not establish these standing route claims. B1 route re-verification (19 October 2026): Qatar Airways\' own Manchester-Ahmedabad route page markets this pair but states no stop pattern or duration. The unsourced statement that Doha is chosen on the large majority of one-stop itineraries was removed, along with Etihad Airways, Emirates, the 13h duration and the one-stop and daily-frequency claims. Result: INCONCLUSIVE; review date intentionally not extended.' },
    intro:
      'There is no direct Manchester to Ahmedabad service. Qatar Airways markets a connecting itinerary for this route, and other connecting options may exist; the number of stops and total journey time vary. Check the exact itinerary for your dates before booking.',
    bookingWindowNote:
      'Compare the full connecting itinerary from Manchester for your dates, including total journey time and layovers, particularly around Navratri and Diwali when demand on India routes tends to rise.',
    peakPeriodIds: ['navratri', 'diwali', 'uk-summer-holidays'],
  },
  {
    slug: 'manchester-madinah',
    airportSlug: 'manchester',
    destinationSlug: 'madinah',
    // B1 route re-verification (19 Oct 2026): Saudia, EgyptAir and Royal
    // Jordanian removed as unsourced; "9h 15m", "usually 1 stop" and
    // "multiple daily" hedged; the historic Saudia direct line removed
    // because it was not re-checked; and the bookingWindowNote's claim that
    // Manchester's Jeddah service runs via Doha removed (manchester-jeddah
    // is now verification-pending). Turkish Airlines' own route page markets
    // this pair. connectingAlternative was removed because its hubs and
    // journey time were unsourced. The record stays 'unverified' with its
    // original dates (not extended).
    flightTime: 'Connecting; stops and journey time vary by itinerary',
    frequency: 'Connecting options exist; exact schedules and frequency have not been independently established',
    airlineSlugs: ['turkish-airlines'],
    isDirect: false,
    verification: { status: 'unverified', sourceName: 'JetStash portfolio evidence audit', verifiedDate: '2026-10-04', reviewDueDate: '2026-10-18', note: 'No qualifying route-level source is recorded for the stated operators, hubs, frequency or journey time. Existing fare observations are itinerary-specific and do not establish these standing route claims. B1 route re-verification (19 October 2026): Turkish Airlines\' own Manchester-Medina route page (turkishairlines.com/en/flights-from-manchester-1-to-medina) markets this pair for November and December 2026 dates. Saudia, EgyptAir, Royal Jordanian, the 9h 15m duration and the one-stop and daily-frequency claims were not supported and were removed. Result: INCONCLUSIVE; review date intentionally not extended.' },
    intro:
      'There is no current direct Manchester to Madinah service. Turkish Airlines markets a connecting itinerary for this route, and other connecting options may exist. Stops and journey time vary, so check the exact itinerary for your dates before booking.',
    bookingWindowNote:
      'For Umrah travel specifically, compare flying into Jeddah and travelling overland to Madinah against a connection into Madinah itself. Check the exact itinerary, stops and journey time for both options before booking.',
    peakPeriodIds: ['ramadan', 'pre-hajj', 'school-half-terms-umrah'],
  },
  {
    slug: 'manchester-barcelona', airportSlug: 'manchester', destinationSlug: 'barcelona',
    flightTime: 'Published planning duration: 2h 30m; check the exact flight for your dates',
    frequency: 'Manchester Airport lists direct service; exact operators, dates and frequency vary', airlineSlugs: [], isDirect: true,
    verification: { status: 'verified', sourceName: "Manchester Airport's official Barcelona destination guide", sourceUrl: 'https://www.manchesterairport.co.uk/destinations-and-guides/barcelona/', verifiedDate: '2026-10-05', reviewDueDate: '2026-11-04', note: 'Manchester Airport lists Barcelona as a direct destination and publishes a 2h30m flight-time planning figure. Exact operator, operating days and duration should be checked for the selected flight. Rolling Reverification Batch 4 (4 September 2026): reconfirmed via the same page, still live -- still lists Barcelona as a direct destination (tagged Beach, City Break, Sightseeing, Summer Sun) and its own text states Barcelona "fizzes all year round", not a summer-only claim. The fresh reread confirms the page\'s published 2h30m planning figure. No operator is named on this page, so no airline evidence exists either way. Kept RECENT / CHANGING (30-day window): route existence is reconfirmed, but with no named operator and no explicit stability signal, STABLE is not yet supported on the current evidence. Route Verification Recovery Batch 1 (5 October 2026): the official Manchester Barcelona guide was reread and still lists Barcelona as a direct destination, states that it operates all year round and gives a 2h30 planning flight time. No operator or frequency claim is added.' },
    intro: 'Manchester Airport lists direct service to Barcelona and publishes a 2h30m planning figure. Operators, operating days and the exact duration vary by flight, so check your dates before booking.',
    bookingWindowNote: 'Check the exact operating airline, departure time, fare conditions and baggage terms for your dates before booking.', peakPeriodIds: [],
  },
  {
    slug: 'birmingham-barcelona', airportSlug: 'birmingham', destinationSlug: 'barcelona',
    flightTime: 'Published direct service; exact duration varies by flight', frequency: 'Birmingham Airport lists direct Barcelona service; exact operators and frequency vary', airlineSlugs: [], isDirect: true,
    verification: { status: 'verified', sourceName: "Birmingham Airport's official Barcelona destination page", sourceUrl: 'https://airport.birminghamairport.co.uk/destinations/where-we-fly/barcelona/', verifiedDate: '2026-09-20', reviewDueDate: '2026-12-19', note: 'Astra2-B1 route-truth maintenance (20 September 2026): reconfirmed via Birmingham Airport\'s own dedicated Barcelona destination page, reopened live today, which states "Airlines that fly direct: easyJet, Jet2.com, Ryanair and Vueling" and "Approximate flight time: 2 hours 05 minutes" — evidence recorded here for the record, but not surfaced in public copy: this batch\'s purpose is reconfirming the existing direct-service claim, not enriching the page, and a partial airlineSlugs list (only easyJet/Jet2 are catalogued; Ryanair/Vueling are not) would render as though those were the only operators via the route page\'s unqualified "Airlines" stat. The page\'s own "Seasons: High = March-August, Low = November-March" field is not treated as a seasonal-service signal — the identical field already appears on multiple confirmed year-round routes elsewhere in this file (see birmingham-faro\'s own note), so it is established generic tourism best-time-to-visit content, not flight-schedule evidence. With four confirmed current operators and no seasonal/volatility signal, reclassified STABLE (90-day window) per the locked verification cadence policy.' },
    intro: 'Birmingham Airport lists Barcelona among its direct destinations. Exact airline, operating days and journey time vary by flight, so check the live schedule for your dates.',
    bookingWindowNote: 'Compare the exact departure time, fare conditions and baggage terms shown for your dates before booking.', peakPeriodIds: [],
  },
  {
    slug: 'london-gatwick-barcelona', airportSlug: 'london-gatwick', destinationSlug: 'barcelona',
    flightTime: 'Direct destination listed by Gatwick; check the exact flight for duration', frequency: 'Gatwick destination information lists Barcelona; exact operators and frequency vary', airlineSlugs: [], isDirect: true,
    verification: { status: 'verified', sourceName: "easyJet's official London Gatwick to Barcelona route page and flight tracker", sourceUrl: 'https://www.easyjet.com/en/cheap-flights/london-gatwick/barcelona', verifiedDate: '2026-10-03', reviewDueDate: '2026-11-02', note: 'Route Verification Refresh (3 October 2026): easyJet\'s official route page lists London Gatwick to Barcelona (BCN), and easyJet\'s official flight tracker lists EZY8055 as London Gatwick to Barcelona (07:30 on 4 October 2026, arriving Barcelona Terminal 2C, operated by easyJet UK). Gatwick\'s own live departures board also lists the 07:30 easyJet Barcelona departure. Exact dates, operator and fare remain itinerary-specific; no airport-specific affiliate handoff is assumed.' },
    intro: 'Gatwick destination information lists Barcelona as a direct destination. Exact airline, operating days, duration and fare depend on the selected flight, so check your dates carefully.',
    bookingWindowNote: 'This guide provides route context only. Gatwick-specific booking continuation is not currently available through JetStash for this pair.', peakPeriodIds: [],
  },
  {
    slug: 'bristol-barcelona', airportSlug: 'bristol', destinationSlug: 'barcelona',
    flightTime: 'Direct service listed by Bristol Airport; check the exact flight for duration', frequency: 'Bristol Airport lists Barcelona; exact operators, dates and frequency vary', airlineSlugs: [], isDirect: true,
    verification: { status: 'verified', sourceName: "Bristol Airport's official Barcelona destination page", sourceUrl: 'https://www.bristolairport.co.uk/where-can-i-fly/destinations/europe/spain/barcelona', verifiedDate: '2026-09-20', reviewDueDate: '2026-12-19', note: 'Astra2-B1 route-truth maintenance (20 September 2026): reconfirmed via Bristol Airport\'s own dedicated Barcelona destination page, reopened live today, which states plainly "We fly: All year round" and "Flight days: Mon, Tue, Wed, Thur, Fri, Sat & Sun" (i.e. daily), with confirmed live booking links naming easyJet (flights and holidays) and Ryanair as operators. Evidence recorded here for the record, but not surfaced in public copy: this batch\'s purpose is reconfirming the existing direct-service claim, not enriching the page, and a partial airlineSlugs list (only easyJet is catalogued; Ryanair is not) would render as though easyJet were the sole operator via the route page\'s unqualified "Airlines" stat. Reclassified STABLE (90-day window) on the airport\'s own explicit "all year round" and daily-frequency statement, per the locked verification cadence policy.' },
    intro: 'Bristol Airport lists Barcelona as a direct destination. Check the exact airline, operating day, duration and fare for your dates before booking.',
    bookingWindowNote: 'Confirm the live schedule, fare conditions and baggage terms for the exact flight you choose.', peakPeriodIds: [],
  },
  {
    slug: 'leeds-bradford-barcelona', airportSlug: 'leeds-bradford', destinationSlug: 'barcelona',
    flightTime: 'Direct destination listed by Leeds Bradford Airport; check the exact flight for duration', frequency: 'Leeds Bradford direct-destinations list includes Barcelona; exact operators and frequency vary', airlineSlugs: [], isDirect: true,
    verification: { status: 'verified', sourceName: "Leeds Bradford Airport's official direct destinations list", sourceUrl: 'https://www.leedsbradfordairport.co.uk/direct-destinations', verifiedDate: '2026-09-14', reviewDueDate: '2026-10-14', note: 'Route Verification Maintenance (14 September 2026, overdue batch): Leeds Bradford Airport\'s own destinations page, re-checked live this session, still lists Barcelona under its "City Breaks" category alongside 80+ other destinations. No specific operator or frequency figure could be independently corroborated this session, matching the prior check\'s depth — kept on RECENT/CHANGING (30-day window) rather than upgraded on unchanged evidence.' },
    intro: 'Leeds Bradford Airport lists Barcelona as a direct destination. Check the exact operating airline, date, duration and fare before booking.',
    bookingWindowNote: 'Compare the live schedule and fare conditions for your selected date; operating days can vary seasonally.', peakPeriodIds: [],
  },
  {
    slug: 'bristol-faro', airportSlug: 'bristol', destinationSlug: 'faro',
    flightTime: 'Direct service listed by Bristol Airport; check the exact flight for duration', frequency: "Bristol Airport's own page states it flies all year round, daily (Mon-Sun), with easyJet and Jet2.com; Ryanair is also named on the page but is not yet in JetStash's airline catalogue", airlineSlugs: ['easyjet', 'jet2'], isDirect: true,
    verification: {
      status: 'verified',
      sourceName: "Bristol Airport's official Faro destination page",
      sourceUrl: 'https://www.bristolairport.co.uk/where-can-i-fly/destinations/europe/portugal/faro',
      verifiedDate: '2026-09-04',
      reviewDueDate: '2026-12-03',
      note: 'Rolling Reverification Batch 5 (4 September 2026): a genuine evidence upgrade -- Bristol Airport\'s own page states plainly "We fly: All year round" and "Flight days: Mon, Tue, Wed, Thur, Fri, Sat & Sun" (i.e. daily), and names easyJet, Jet2.com and Ryanair as operators. easyJet and Jet2 are in the airline catalogue (data/airlines.ts) and are added to airlineSlugs; Ryanair is not currently catalogued, so it is recorded here only, not added to public airlineSlugs/frequency copy -- a separate decision, out of scope for a routine metadata refresh. Reclassified STABLE (90-day window) on the airport\'s own explicit "all year round" and daily-frequency statement.',
    },
    airlineVerifications: ['easyjet', 'jet2'].map((airlineSlug) => ({
      airlineSlug,
      status: 'verified' as const,
      sourceName: "Bristol Airport's official Faro destination page",
      sourceUrl: 'https://www.bristolairport.co.uk/where-can-i-fly/destinations/europe/portugal/faro',
      verifiedDate: '2026-09-04',
      reviewDueDate: '2026-12-03',
      effectivePeriod: 'Current at access',
      supportedClaim: 'Named as flying direct from Bristol to Faro, all year round, on the airport\'s own destination page.',
      remainingUncertainty: 'Exact daily frequency split between operators and duration are not stated on this page.',
    })),
    intro: "Bristol Airport's own page says it flies direct to Faro all year round, daily, naming easyJet and Jet2.com among its operators. Exact duration and the airline for your specific date still vary, so check the exact flight before booking.",
    bookingWindowNote: 'Confirm the live schedule, fare conditions and baggage terms for your selected flight.', peakPeriodIds: [],
  },
  {
    slug: 'manchester-faro', airportSlug: 'manchester', destinationSlug: 'faro',
    flightTime: 'Published planning duration: 3h; check the exact flight for your dates', frequency: 'Manchester Airport lists direct service; exact operators, dates and frequency vary', airlineSlugs: [], isDirect: true,
    verification: { status: 'verified', sourceName: "Manchester Airport's official Faro destination guide", sourceUrl: 'https://www.manchesterairport.co.uk/destinations-and-guides/faro/', verifiedDate: '2026-09-14', reviewDueDate: '2026-10-14', note: 'Route Verification Maintenance (14 September 2026, overdue batch): reconfirmed via the same primary source, still live, still lists Faro as a direct destination with the same 3h planning figure. No operator was independently identified this session, matching the prior check\'s depth — kept on RECENT/CHANGING (30-day window) rather than upgraded on unchanged evidence.' },
    intro: 'Manchester Airport lists direct service to Faro and publishes a 3h planning figure. Check the exact flight, operator and operating day for your dates.',
    bookingWindowNote: 'Compare the exact schedule, fare conditions and baggage terms before booking.', peakPeriodIds: [],
  },
  {
    slug: 'birmingham-faro', airportSlug: 'birmingham', destinationSlug: 'faro',
    flightTime: 'Published timings vary by source; check the exact flight for duration', frequency: 'Direct service listed by Birmingham Airport; easyJet, Jet2 and TUI are named on its destination page', airlineSlugs: ['easyjet', 'jet2', 'tui'], isDirect: true,
    verification: { status: 'verified', sourceName: "Birmingham Airport's official Faro destination page", sourceUrl: 'https://airport.birminghamairport.co.uk/destinations/where-we-fly/faro/', verifiedDate: '2026-09-04', reviewDueDate: '2026-12-03', note: 'Route Intelligence Freshness rolling-review Batch 3 (4 September 2026): reconfirmed via the same primary source, still live -- names easyJet, Jet2.com and TUI (matching the existing record) plus Ryanair, not previously recorded here. Ryanair is not currently in the airline catalogue (data/airlines.ts), so it is noted here rather than added to the public airlineSlugs/frequency copy -- a separate decision, out of scope for a routine metadata refresh. The page states an approximate 1h50m flight time, but the existing "timings vary by source" framing is left unchanged rather than overwritten from a single reading, since that framing was deliberately chosen to reflect a genuine known discrepancy across sources. Corrected on PR review (cadence validation) from an initial STABLE call to RECENT/CHANGING, then corrected back on a second PR review (4 September 2026 evidence-discipline check): the page\'s own "Seasons: High = July-August; Low = November-February" field, initially treated as a genuine seasonal-service signal, was withdrawn after the identical field was found on Birmingham Airport\'s Istanbul page too -- a route confirmed STABLE via Turkish Airlines\' own explicit year-round statement -- proving it is generic tourism/best-time-to-visit content, not flight-schedule evidence. With that invalid signal removed, the remaining evidence (four confirmed current operators, established service, no recent launch/relaunch, suspension or other volatility signal) supports STABLE (90-day window).' },
    intro: 'Birmingham Airport lists direct Faro service and names easyJet, Jet2 and TUI among the operators. Published timings vary by source, so check the exact flight and date.',
    bookingWindowNote: 'Operating days and fares vary by season and operator. Check baggage and fare conditions on the exact itinerary.', peakPeriodIds: [],
  },
  {
    slug: 'leeds-bradford-faro', airportSlug: 'leeds-bradford', destinationSlug: 'faro',
    flightTime: 'Direct destination listed by Leeds Bradford Airport; check the exact flight for duration', frequency: 'Leeds Bradford direct-destinations list includes Faro/Algarve; exact operators and frequency vary', airlineSlugs: [], isDirect: true,
    verification: { status: 'verified', sourceName: "Leeds Bradford Airport's own dedicated Faro/Algarve destination page", sourceUrl: 'https://www.leedsbradfordairport.co.uk/destinations/portugal/faro-algarve', verifiedDate: '2026-09-20', reviewDueDate: '2026-10-20', note: 'Astra2-B1 route-truth maintenance (20 September 2026): reconfirmed via a fresh, dedicated destination page (the prior source URL, the general direct-destinations list, no longer lists Faro under its curated highlight categories — Faro/Algarve was located instead via the site\'s full destinations index). The page groups Faro/Algarve alongside Porto under "We also fly direct to this other destination", consistent with continued direct-service listing, but names no operator, frequency or duration — no genuine evidence upgrade over the prior check\'s depth. Kept RECENT/CHANGING (30-day window) rather than upgraded on unchanged evidence, per the locked verification cadence policy.' },
    intro: 'Leeds Bradford Airport lists Faro and the Algarve among its direct destinations. Check the exact operator, date, duration and fare before booking.',
    bookingWindowNote: 'Operating days can vary seasonally; confirm the live schedule and baggage terms for your dates.', peakPeriodIds: [],
  },
  {
    slug: 'london-gatwick-faro', airportSlug: 'london-gatwick', destinationSlug: 'faro',
    flightTime: 'Direct destination listed by Gatwick; approximately 3h; check the exact flight for duration', frequency: 'Gatwick destination information lists Faro; exact operators and frequency vary', airlineSlugs: [], isDirect: true,
    verification: { status: 'verified', sourceName: "London Gatwick's official destinations information and easyJet's Gatwick–Faro route page, re-read 10 November 2026", sourceUrl: 'https://www.gatwickairport.com/flights/destinations.html', verifiedDate: '2026-11-10', reviewDueDate: '2026-12-10', note: 'Route Verification Maintenance (10 November 2026, previously 13 October): Gatwick\'s official destinations page continues to list Faro as a direct destination with an approximately 3-hour flight time and multiple airlines. easyJet\'s official London Gatwick–Faro page also presents flights on this exact route (https://www.easyjet.com/en/cheap-flights/london-gatwick/faro). Gatwick\'s page does not establish exact operators or weekly frequency, so the public operator/frequency wording remains generic and variable. Classified RECENT/CHANGING (30-day review cadence); no frequency claim was added.' },
    intro: 'Gatwick destination information lists Faro as a direct destination. Exact airline, operating days and duration vary by flight; check the live schedule for your dates.',
    bookingWindowNote: 'JetStash does not currently have an airport-specific Gatwick booking handoff for this pair. Check the exact itinerary directly before booking.', peakPeriodIds: [],
  },
  {
    slug: 'manchester-athens', airportSlug: 'manchester', destinationSlug: 'athens',
    flightTime: 'Published planning duration: 3h 50m; check the exact flight for your dates', frequency: 'Manchester Airport lists direct service; exact operators, dates and frequency vary', airlineSlugs: [], isDirect: true,
    verification: { status: 'verified', sourceName: "Manchester Airport's official Aegean Airlines page", sourceUrl: 'https://www.manchesterairport.co.uk/flight-operators/aegean-airlines/', verifiedDate: '2026-10-04', reviewDueDate: '2026-11-03', note: 'Portfolio truth review (4 October 2026): Manchester Airport\'s current official airline page states explicitly that Aegean flies direct from Manchester to Athens and directs travellers to live departures for exact times. This proves the current direct pairing and operator, but not a numeric frequency; the public frequency remains hedged. Aegean is not added to airlineSlugs because it is not yet present in JetStash\'s airline catalogue.' },
    intro: 'Manchester Airport lists direct service to Athens and publishes a 3h50m planning figure. Check the exact operator, schedule and fare for your dates.',
    bookingWindowNote: 'Confirm the live schedule, fare conditions and baggage terms for the selected flight.', peakPeriodIds: [],
  },
  {
    slug: 'birmingham-athens', airportSlug: 'birmingham', destinationSlug: 'athens',
    flightTime: 'Approximate published flight time: 3h 50m; check the exact flight', frequency: 'Direct service listed by Birmingham Airport; Jet2 is named on its destination page', airlineSlugs: ['jet2'], isDirect: true,
    verification: { status: 'verified', sourceName: "Birmingham Airport's official Athens destination page", sourceUrl: 'https://airport.birminghamairport.co.uk/destinations/where-we-fly/athens/?searchresult=true', verifiedDate: '2026-09-04', reviewDueDate: '2026-12-03', note: 'Birmingham Airport lists direct Athens service, names Jet2 and gives an approximate 3h50m duration. Rolling Reverification Batch 5 (4 September 2026): reconfirmed via the same primary source, still live, matching exactly -- Jet2 remains the sole named operator, 3h50m duration unchanged. Corrected on PR review (evidence-discipline check): the page also states "Seasons: High = June-September; Low = November-March", initially treated as a genuine seasonal-service signal -- but the identical field, in the identical position, appears on Birmingham Airport\'s Istanbul destination page too, a route independently confirmed STABLE via Turkish Airlines\' own explicit year-round statement. This proves the field is generic tourism/best-time-to-visit content applied uniformly across Birmingham\'s destination pages, not flight-schedule evidence, so it is withdrawn as a cadence signal here. A single confirmed operator alone is not disqualifying for STABLE (see the Batches 1-2 STABLE cadence consistency review), and no other volatility signal was found. Reclassified STABLE (90-day window).' },
    intro: 'Birmingham Airport lists direct Athens service and names Jet2 as an operator. The approximately 3h50m figure is a planning guide; check the exact flight and date.',
    bookingWindowNote: 'Confirm operating dates, fare conditions and baggage terms before booking.', peakPeriodIds: [],
  },
  {
    slug: 'london-gatwick-athens', airportSlug: 'london-gatwick', destinationSlug: 'athens',
    flightTime: 'Direct destination listed by Gatwick; check the exact flight for duration', frequency: 'Gatwick destination information lists Athens; exact operators and frequency vary', airlineSlugs: [], isDirect: true,
    verification: { status: 'verified', sourceName: "London Gatwick's current official flight information board", sourceUrl: 'https://www.gatwickairport.com/flights?destination=A', verifiedDate: '2026-10-05', reviewDueDate: '2026-11-04', note: 'Gatwick destination information lists Athens. Exact airline, dates, frequency and duration must be checked for the selected flight; no Gatwick affiliate fallback is used. Route Verification Recovery Batch 2 (5 October 2026): Gatwick\'s current official flight board was reread and showed direct easyJet flight EZY8188 to Athens. This supports the direct-destination claim only; no broader operator or frequency claim is added.' },
    intro: 'Gatwick destination information lists Athens as a direct destination. Check the exact airline, operating day, duration and fare for your dates.',
    bookingWindowNote: 'JetStash does not currently have an airport-specific Gatwick booking handoff for this pair. Check the exact itinerary directly before booking.', peakPeriodIds: [],
  },
  {
    slug: 'manchester-rome', airportSlug: 'manchester', destinationSlug: 'rome',
    flightTime: 'Manchester Airport lists Rome/FCO as a destination; duration is not established for the exact FCO itinerary', frequency: 'Rome/FCO is listed as a destination; operators, schedules and the type of service are not established', airlineSlugs: [], isDirect: true, serviceShape: 'unspecified',
    verification: { status: 'verified', sourceName: "Manchester Airport's official Rome destination guide", sourceUrl: 'https://www.manchesterairport.co.uk/destinations-and-guides/rome/', verifiedDate: '2026-10-05', reviewDueDate: '2026-11-04', note: 'Manchester Airport\'s current Rome destination guide lists Rome and the airport codes CIA and FCO. This supports the neutral route-information claim for the exact FCO destination, but does not establish an FCO-specific operator, frequency, schedule or duration. Those details must be checked on the exact itinerary.' },
    intro: 'Manchester Airport currently lists Rome/FCO as a destination. Operators, schedules and the type of service vary or are not established, so check the exact flight and airport before booking.',
    bookingWindowNote: 'Confirm the Rome airport, live schedule, fare conditions and baggage terms on the exact itinerary.', peakPeriodIds: [],
  },
  {
    slug: 'birmingham-rome', airportSlug: 'birmingham', destinationSlug: 'rome',
    flightTime: 'Approximate published flight time: 2h 35m; check the exact flight', frequency: 'Direct service listed by Birmingham Airport; Jet2 is named among the operators', airlineSlugs: ['jet2'], isDirect: true,
    verification: { status: 'verified', sourceName: "Birmingham Airport's official Rome destination page", sourceUrl: 'https://airport.birminghamairport.co.uk/destinations/where-we-fly/rome/', verifiedDate: '2026-09-04', reviewDueDate: '2026-12-03', note: 'Route Intelligence Freshness rolling-review Batch 3 (4 September 2026): reconfirmed via the same primary source, still live, matching exactly -- 2h35m, Jet2.com confirmed direct (matching the existing record), plus WIZZ and Ryanair named, not previously recorded here. Neither is currently in the airline catalogue (data/airlines.ts), so both are noted here rather than added to public copy -- a separate decision, out of scope for a routine metadata refresh. Corrected on PR review (cadence validation) from an initial STABLE call to RECENT/CHANGING, then corrected back on a second PR review (4 September 2026 evidence-discipline check): the original downgrade reasoned that no primary source affirmatively ruled out seasonal instability -- but that standard requires proving a negative and has since been rejected as too strict elsewhere in this project\'s own cadence consistency work (established scheduled service + no genuine volatility signal is sufficient; an explicit "rules out seasonality" statement is not required). This page also carries the same generic "Seasons: High/Low" field already shown (via Birmingham\'s Istanbul page) to be tourism content, not flight-schedule evidence, and is not relied on either way. With three confirmed current operators, an exact duration match, and no genuine volatility signal, this supports STABLE (90-day window).' },
    intro: 'Birmingham Airport lists direct service to Rome and names both FCO and CIA among the airports served. Its approximately 2h35m figure is a planning guide, so check the exact airport, operator and date.',
    bookingWindowNote: 'Check the airport, operating day, fare conditions and baggage terms for the exact flight before booking.', peakPeriodIds: [],
  },
  {
    slug: 'london-gatwick-rome', airportSlug: 'london-gatwick', destinationSlug: 'rome',
    flightTime: 'Direct destination listed by Gatwick; check the exact flight for duration', frequency: 'Gatwick destination information lists Rome; exact operators and frequency vary', airlineSlugs: [], isDirect: true,
    verification: { status: 'verified', sourceName: "easyJet's official London Gatwick to Rome Fiumicino route page and flight tracker", sourceUrl: 'https://www.easyjet.com/en/cheap-flights/london-gatwick/rome-fiumicino', verifiedDate: '2026-10-03', reviewDueDate: '2026-11-02', note: 'Route Verification Refresh (3 October 2026): easyJet\'s official route page lists London Gatwick to Rome Fiumicino (FCO), and easyJet\'s official flight tracker lists EZY8323 as London Gatwick to Rome Fiumicino (05:30 on 4 October 2026, operated by easyJet UK). Gatwick\'s own live departures board also lists the 05:30 easyJet Rome departure. Operating days, duration and fare remain itinerary-specific; no Gatwick affiliate fallback is used.' },
    intro: 'Gatwick destination information lists Rome as a direct destination. Rome can use more than one airport, so check the exact airport, airline, duration and fare for your dates.',
    bookingWindowNote: 'JetStash does not currently have an airport-specific Gatwick booking handoff for this pair. Check the exact itinerary directly before booking.', peakPeriodIds: [],
  },
  {
    slug: 'bristol-rome', airportSlug: 'bristol', destinationSlug: 'rome',
    flightTime: 'Direct service listed by Bristol Airport; check the exact flight for duration', frequency: "Bristol Airport's own page states it flies all year round, up to 7 times a week, with easyJet", airlineSlugs: ['easyjet'], isDirect: true,
    verification: {
      status: 'verified',
      sourceName: "Bristol Airport's official Rome destination page",
      sourceUrl: 'https://www.bristolairport.co.uk/where-can-i-fly/destinations/europe/italy/rome',
      verifiedDate: '2026-09-04',
      reviewDueDate: '2026-12-03',
      note: 'Rolling Reverification Batch 5 (4 September 2026): a genuine evidence upgrade -- Bristol Airport\'s own page states plainly "We fly: All year round", "Fly up to 7 times a week" and "Flight days: Mon, Tue, Wed, Thur, Fri, Sat & Sun", naming easyJet as the operator. easyJet is in the airline catalogue (data/airlines.ts) and is added to airlineSlugs. No specific Rome airport (Fiumicino/Ciampino) is named on this page, so the existing "check the exact airport" caution is kept. Reclassified STABLE (90-day window) on the airport\'s own explicit "all year round" and up-to-7x-weekly statement.',
    },
    airlineVerifications: [
      {
        airlineSlug: 'easyjet',
        status: 'verified' as const,
        sourceName: "Bristol Airport's official Rome destination page",
        sourceUrl: 'https://www.bristolairport.co.uk/where-can-i-fly/destinations/europe/italy/rome',
        verifiedDate: '2026-09-04',
        reviewDueDate: '2026-12-03',
        effectivePeriod: 'Current at access',
        supportedClaim: 'Named as flying direct from Bristol to Rome, all year round, up to 7 times a week, on the airport\'s own destination page.',
        remainingUncertainty: 'Exact Rome airport (Fiumicino/Ciampino), specific flight days and duration are not stated on this page.',
      },
    ],
    intro: "Bristol Airport's own page says it flies direct to Rome all year round, up to seven times a week, with easyJet. Rome can use more than one airport, so check the exact airport, duration and fare for your dates.",
    bookingWindowNote: 'Confirm the live schedule, fare conditions and baggage terms for the selected itinerary.', peakPeriodIds: [],
  },
  // Final Route-Guide Completion batch (13 August 2026) — see
  // docs/project-control/ROUTE_COVERAGE.md for the full 12-pair audit. Only
  // these two of twelve candidate pairs had current, authoritative
  // (airport- or airline-own) evidence reachable this session; the other
  // ten are documented there as evidence-blocked, not silently dropped.
  {
    slug: 'london-heathrow-lahore',
    airportSlug: 'london-heathrow',
    destinationSlug: 'lahore',
    flightTime: 'Approximately 8h, per Heathrow Airport\'s own announcement',
    frequency: 'Weekly (Mondays) from launch on 30 March 2026, per Heathrow Airport\'s own announcement; current frequency not independently confirmed beyond that launch figure',
    airlineSlugs: ['pia'],
    isDirect: true,
    verification: {
      status: 'verified',
      sourceName: 'Pakistan International Airlines official Heathrow operation notice',
      sourceUrl: 'https://www.piac.com.pk/help-contact/lhr-operation',
      verifiedDate: '2026-10-04',
      reviewDueDate: '2026-11-03',
      note: 'Portfolio truth review (4 October 2026): PIA\'s current official Heathrow operation notice states that, effective 29 March 2026, PIA operates from Heathrow Terminal 4 for passengers travelling to and from Lahore and Islamabad. This reconfirms the LHR-LHE pairing and operator. It does not reconfirm the launch-era weekly Monday frequency, so the public frequency wording continues to identify that figure as historical launch evidence rather than current schedule proof.',
    },
    // KEPT ON DEFAULT METADATA — CLUSTER SECONDARY (SEO Domination Batch
    // 1B, 23 Aug 2026): unlike the 22 Aug attempt this replaces, the
    // evidence gate for a Business Class override is now genuinely met —
    // Business Fare Evidence Batch 1 (PR #166) logged a real, current,
    // publishable Business observation for this route too
    // (obs-lhr-lhe-business-20260822-8w-v1, £2,205). This route is
    // deliberately still NOT given a seoTitle/seoDescription override,
    // to avoid cannibalising manchester-lahore's "business class to
    // lahore" targeting — manchester-lahore is the cluster's canonical
    // primary (it also has a working Trip.com CTA; this route does not,
    // a separate Heathrow structural gap). See manchester-lahore's own
    // seoTitle comment for the full reasoning.
    intro:
      'PIA relaunched a direct Heathrow to Lahore service on 30 March 2026 (confirmed via Heathrow Airport\'s own announcement), operating from Terminal 4 alongside PIA\'s parallel Islamabad relaunch. Check PIA\'s own booking system directly for the current schedule and fare.',
    bookingWindowNote:
      'Outside Eid and the summer school holidays, this window tends to be less pressured. Fares on peak-period routes often move in the final weeks before Eid — if your dates are fixed, aim to book at least 3 months ahead. Planning guidance, not a fare prediction.',
    peakPeriodIds: ['eid-al-fitr', 'eid-al-adha', 'uk-summer-holidays', 'wedding-season'],
  },
  {
    slug: 'london-gatwick-dubai',
    airportSlug: 'london-gatwick',
    destinationSlug: 'dubai',
    flightTime: '7-8 hours, per Gatwick\'s own destination listing',
    frequency: 'Emirates direct service; Gatwick Airport\'s website said "now flying four times daily" when last checked, not reconfirmed against a schedule, so check your date',
    airlineSlugs: ['emirates'],
    isDirect: true,
    verification: {
      status: 'verified',
      sourceName: 'London Gatwick\'s official destinations information',
      sourceUrl: 'https://www.gatwickairport.com/flights/destinations.html',
      verifiedDate: '2026-09-04',
      reviewDueDate: '2026-12-03',
      note: 'Route Intelligence Freshness rolling-review Batch 3 (4 September 2026): reconfirmed via the same primary source, still live, matching exactly -- "Dubai, UAE", "7-8 hours flight time", "Serviced by Emirates". A genuine evidence upgrade: Gatwick\'s own homepage this session displayed a current promotional headline, "Emirates to Dubai now flying four times daily" -- a specific, dated frequency claim not previously recorded, though not independently cross-checked against Emirates\' own schedule. No Gatwick-specific Trip.com handoff exists for this pair, matching the standing London-origin limitation (see lib/booking-providers.ts). Reclassified STABLE (90-day window) on this specific, matching, upgraded evidence.',
    },
    intro:
      'Gatwick\'s own destinations listing confirms direct Emirates service to Dubai, stating a 7-8 hour flight time. Exact frequency and schedule are not published on that page, so check the exact flight before booking.',
    bookingWindowNote:
      'Less sensitive to booking window than the South Asia routes. Winter, when UK schools are off, tends to carry the clearest premium; outside that, this route is generally less pressured.',
    peakPeriodIds: ['christmas-new-year', 'february-half-term', 'easter-holidays'],
  },
  // Final Route-Guide Completion — second evidence pass (13 August 2026).
  // The first pass wrongly treated a 403 from direct WebFetch as an
  // evidence blocker for several routes whose own official pages are
  // reachable via search-indexed content (Google/Bing/DDG's own crawl of
  // the same page, not a different or lesser source) even when this
  // session's direct-fetch tooling is blocked. Re-opened per founder
  // instruction; see docs/project-control/ROUTE_COVERAGE.md for the full
  // second-pass account, including the routes that stayed blocked.
  {
    slug: 'birmingham-dubai',
    airportSlug: 'birmingham',
    destinationSlug: 'dubai',
    flightTime: 'Approximately 7h, per Birmingham Airport\'s own destination page',
    frequency: 'Direct service; current frequency not confirmed by a current official schedule (Birmingham Airport\'s own historical announcements describe a since-superseded three-times-daily launch)',
    airlineSlugs: ['emirates'],
    isDirect: true,
    verification: {
      status: 'verified',
      sourceName: 'Birmingham Airport\'s own Dubai destination page, corroborated by Birmingham Airport\'s own historical Emirates service announcements',
      sourceUrl: 'https://www.birminghamairport.co.uk/destinations/where-we-fly/dubai/',
      verifiedDate: '2026-09-03',
      reviewDueDate: '2026-12-02',
      note: 'Route Intelligence Freshness rolling-review Batch 2 (3 September 2026): a genuine access upgrade over the prior check -- Birmingham Airport\'s own Dubai destination page was directly reachable to this session\'s browser tooling (unlike the 13 August check, which needed a search-indexed-content workaround for a 403 on direct fetch). Confirms exactly: "Approximate flight time: 7 hours... Airlines that fly direct: Emirates" -- matching the existing record precisely. Historical frequency announcements (three-times-daily, dated 2015) remain over a decade old and are not republished as current; only "direct, Emirates" is currently supported. Reclassified STABLE (90-day window) on this direct, current, matching confirmation.',
    },
    intro:
      'Birmingham Airport\'s own destination page confirms direct Emirates service to Dubai. Birmingham Airport has published this route consistently for over a decade, though the airport\'s own historical frequency announcements are no longer current — check the exact flight and current schedule before booking.',
    bookingWindowNote:
      'Less sensitive to booking window than the South Asia routes. Winter, when UK schools are off, tends to carry the clearest premium; outside that, this route is generally less pressured.',
    peakPeriodIds: ['christmas-new-year', 'february-half-term', 'easter-holidays'],
  },
  {
    slug: 'birmingham-doha',
    airportSlug: 'birmingham',
    destinationSlug: 'doha',
    flightTime: 'Direct; check the selected flight for its duration',
    frequency: 'Qatar Airways direct service; check frequency and timings for your dates',
    airlineSlugs: ['qatar-airways'],
    isDirect: true,
    verification: {
      status: 'verified',
      sourceName: 'Qatar Airways booking guide and Birmingham Airport departure board',
      sourceUrl: 'https://www.qatarairways.com/en-gb/destinations/flights-to-doha/from-birmingham.html',
      verifiedDate: '2026-12-07',
      reviewDueDate: '2027-03-07',
      note: '7 December 2026: Qatar Airways identifies Birmingham to Doha under direct flights. Birmingham Airport listed Qatar Airways QR034 from Birmingham to Doha Hamad; its recent board also recorded a departure on this exact pair. The airport evidence corroborates the direct service, not frequency or a typical duration. Keep the established 90-day window and recheck early if the airline flags changes. Previous evidence: Route Intelligence Freshness rolling-review Batch 1 (3 September 2026): a genuine evidence upgrade over the prior check — Qatar Airways\' own current booking page for this exact pair was directly reachable this session (unlike the 18 August check, which found it returning 403), and confirms the route is live today, not just at its 2023 launch. No specific frequency figure is published on this marketing page, so the launch-era "daily" figure in frequency above remains the launch figure, not independently reconfirmed as current -- unchanged from before. Reclassified STABLE (90-day window) on the strength of the airline\'s own current-route confirmation.',
    },
    previousVerifications: [{
      status: 'verified',
      sourceName: "Qatar Airways' own current Birmingham–Doha booking page, corroborated by Birmingham Airport's 2023 launch announcement",
      sourceUrl: 'https://www.qatarairways.com/en-gb/destinations/flights-to-doha/from-birmingham.html',
      verifiedDate: '2026-09-03',
      reviewDueDate: '2026-12-02',
      note: 'Route Intelligence Freshness rolling-review Batch 1 (3 September 2026): a genuine evidence upgrade over the prior check — Qatar Airways\' own current booking page for this exact pair was directly reachable this session (unlike the 18 August check, which found it returning 403), and confirms the route is live today, not just at its 2023 launch. No specific frequency figure is published on this marketing page, so the launch-era "daily" figure in frequency above remains the launch figure, not independently reconfirmed as current -- unchanged from before. Reclassified STABLE (90-day window) on the strength of the airline\'s own current-route confirmation.',
    }],
    intro:
      'Qatar Airways operates a direct Birmingham to Doha service, corroborated by Birmingham Airport. Check Qatar Airways for the current schedule and fare for your travel dates.',
    bookingWindowNote:
      'Less sensitive to booking window than the South Asia routes, though Ramadan and the wider Gulf-travel calendar can shift demand. Check the live schedule and fare conditions before booking.',
    peakPeriodIds: ['uk-summer-holidays', 'christmas-new-year', 'february-half-term', 'easter-holidays'],
  },
  {
    slug: 'birmingham-jeddah',
    airportSlug: 'birmingham',
    destinationSlug: 'jeddah',
    flightTime: 'Approximately 6h 15m, per Birmingham Airport\'s own service announcement',
    frequency: 'Three times weekly (Tuesdays, Thursdays, Sundays) from launch on 2 July 2023, per Birmingham Airport\'s own announcement; current frequency not independently confirmed beyond that launch figure',
    airlineSlugs: ['saudia'],
    isDirect: true,
    verification: {
      status: 'verified',
      sourceName: "Birmingham Airport's own current destinations page for Jeddah, corroborated by its 2023 launch announcement",
      sourceUrl: 'https://www.birminghamairport.co.uk/destinations/where-we-fly/jeddah/',
      verifiedDate: '2026-09-03',
      reviewDueDate: '2026-12-02',
      note: 'Route Intelligence Freshness rolling-review Batch 1 (3 September 2026): a genuine evidence upgrade over the prior check -- Birmingham Airport\'s own current "where we fly" page for Jeddah was directly reachable this session (unlike the 18 August check, which found the site returning 403), and lists Saudia as the direct operator with an approximate 6h15m flight time, matching the launch-era figures exactly and confirming the route is current today, not just at its 2023 launch. No frequency figure is published on this current page, so the launch-era "three times weekly" figure in frequency above remains the launch figure, not independently reconfirmed as current -- unchanged from before. Reclassified STABLE (90-day window) on the strength of the airport\'s own current-route confirmation.',
    },
    intro:
      'Saudia launched a direct Birmingham to Jeddah service on 2 July 2023 (confirmed via Birmingham Airport\'s own announcement), three times weekly at launch. Check Saudia\'s own booking system directly for the current schedule and fare.',
    bookingWindowNote:
      'Ramadan and the pre-Hajj period are the two periods most likely to move demand and fares on this route. Outside those, booking pressure is generally lower — check the live schedule before booking regardless.',
    peakPeriodIds: ['ramadan', 'pre-hajj'],
  },
  {
    slug: 'london-heathrow-dubai',
    airportSlug: 'london-heathrow',
    destinationSlug: 'dubai',
    flightTime: 'Approximately 7h 45m, based on Emirates\' published duration for its wider UK network',
    frequency: 'Direct service; current frequency not confirmed by a current official schedule',
    airlineSlugs: ['emirates'],
    isDirect: true,
    verification: {
      status: 'verified',
      sourceName: 'Heathrow Airport\'s own live flight-tracking system (multiple current Emirates flight-detail pages)',
      sourceUrl: 'https://www.heathrow.com/departures/terminal-3/flight-details/EK4',
      verifiedDate: '2026-09-03',
      reviewDueDate: '2026-12-02',
      note: 'Route Intelligence Freshness rolling-review Batch 2 (3 September 2026): a genuine access upgrade over the prior check -- this session\'s browser tooling directly rendered the live flight-detail page (unlike the 13 August check, which needed a search-indexed-content workaround for JS-rendered content). Confirms EK004, Emirates, "ON TIME", departing London (LHR) Terminal 3 on the actual check date (Thu 3 Sep), arriving Dubai (DXB) the following day -- genuine real-time operational confirmation, not just a listed page. Duration remains Emirates\' own published network figure (7h45m), not independently re-verified this session. British Airways\' separate, reduced Heathrow-Dubai service (Middle East airspace-related capacity cuts, reported since March 2026) remains excluded from airlineSlugs -- no primary BA source confirming current status was reachable this session either. Reclassified STABLE (90-day window) on this real-time, current confirmation of an established flagship route.',
    },
    intro:
      'Heathrow\'s own live flight-tracking system confirms current Emirates service to Dubai from Terminal 3. British Airways also serves this route but with reduced, currently-disrupted capacity — check directly with each airline for the current schedule before booking.',
    bookingWindowNote:
      'Less sensitive to booking window than the South Asia routes. Winter, when UK schools are off, tends to carry the clearest premium; outside that, this route is generally less pressured.',
    peakPeriodIds: ['christmas-new-year', 'february-half-term', 'easter-holidays'],
  },
  {
    slug: 'birmingham-delhi',
    airportSlug: 'birmingham',
    destinationSlug: 'delhi',
    flightTime: 'Connecting via Amritsar — journey time depends on the connection',
    frequency: 'Three times weekly on the confirmed tag-service pattern; exact current frequency not independently re-verified',
    airlineSlugs: ['air-india'],
    isDirect: false,
    verification: {
      status: 'verified',
      sourceName: 'Air India\'s own current route-information page for this exact pair, reconciled against Birmingham Airport\'s own 2019 press release describing the same tag-service structure',
      sourceUrl: 'https://www.airindia.com/en/book-flights/birmingham-to-delhi-flights',
      verifiedDate: '2026-10-19',
      reviewDueDate: '2026-12-03',
      note: 'B1 route re-verification (19 October 2026): Air India\'s own Birmingham-Delhi page (airindia.com/en-gb/book-flights/birmingham-to-delhi-flights) was reread and still states "Direct flight from Birmingham to Delhi: No direct flights available" and "AI 118 departs at 20:30 (via ATQ)". Birmingham Airport\'s own Delhi page was also reread and still says "Airlines that fly direct: Air India" with an approximate 7h 55m flight time, so the two-source conflict described below remains open in the sources themselves; Air India\'s own page stays the governing source for the stop. Frequency was not re-verified. Re-dated on the same 45-day cadence (previous record: verified 21 August 2026, review due 5 October 2026). COV-001 verification-gap audit (21 August 2026): the two-source conflict identified in Route Verification Refresh Batch 2 (19 August 2026) — Birmingham Airport\'s own page naming Air India as "direct", 7h55m, against Air India\'s own page stating "No direct flights available" — is now reconciled, not merely re-observed. Air India\'s own current page explicitly names the routing: "Last flight from Birmingham airport AI 118 departs at 20:30 (via ATQ)" — AI118 is the same flight number Birmingham Airport\'s own 2019 press release ("Air India Resumes Six Direct Weekly Services to India from Birmingham Airport") already described as a Boeing 787 tag-service running three times weekly to Delhi and onward to Amritsar, and three times weekly to Amritsar and onward to Delhi, on one flight number. Both sources describe the same real service; the apparent conflict was a difference in each source\'s own use of "direct" (Birmingham Airport: single flight number, no aircraft change) versus "nonstop" (Air India\'s own FAQ and structured field: no scheduled stop) — Air India\'s own current schedule confirms the stop is real. Recorded here as connecting via Amritsar because Air India\'s own current page is the source that names the routing explicitly; frequency (three times weekly) is carried over from the 2019 tag-service pattern and is not independently re-verified for the current 2026 schedule, so it is flagged as such rather than stated as freshly confirmed.',
    },
    // routeServiceConnections (22 Aug 2026, Connecting Journey Structure;
    // corrected 22 Aug 2026, founder remediation): outbound is Air India's
    // own current page, directly quoted above ("Last flight from
    // Birmingham airport AI 118 departs at 20:30 (via ATQ)") — the
    // strongest evidence tier this field ever uses. `return` is
    // deliberately left absent: the 2019 Birmingham Airport press release
    // quoted above ("three times weekly to Delhi and onward to Amritsar,
    // and three times weekly to Amritsar and onward to Delhi") describes
    // two alternating weekly patterns of AI118 itself — the single
    // Birmingham-departing (outbound) flight — not the inbound
    // (Delhi/Amritsar-to-Birmingham) flight's stop pattern. No primary
    // source in this route's evidence base says anything about the return
    // direction, so it stays genuinely unknown per this field's own "never
    // populate a guess" rule, rather than assuming outbound/return
    // symmetry. This doesn't weaken the connecting-journey comparison for
    // this route: the outbound direction alone (ATQ vs. the tracked fare's
    // BGY/CAI/JED) is already sufficient to prove a different connecting
    // journey.
    routeServiceConnections: { outbound: ['ATQ'] },
    intro:
      'Air India\'s Birmingham to Delhi service is a connecting tag-flight via Amritsar, not a nonstop service — Air India\'s own current schedule names AI118 as routing via Amritsar (ATQ) on its way to Delhi, the same pattern Birmingham Airport\'s own 2019 announcement described. Check the live itinerary directly with Air India for your own dates and the current stop pattern before booking.',
    bookingWindowNote:
      'Because this is a connecting route, compare the full itinerary Air India actually offers for your dates rather than a headline duration. Diwali and the December-January window are the periods most likely to move demand and fares on any India route regardless.',
    peakPeriodIds: ['diwali', 'christmas-new-year', 'uk-summer-holidays'],
  },
  {
    slug: 'birmingham-ahmedabad',
    airportSlug: 'birmingham',
    destinationSlug: 'ahmedabad',
    // B1 route re-verification Batch 2 (19 Oct 2026): no direct service is
    // evidenced. Air India's own page states 0 direct flights and Birmingham
    // Airport has no Ahmedabad destination page, so the direct model is
    // removed (isDirect: false). The connecting service itself is not yet
    // verified, so serviceShape 'unspecified' with an 'unverified' record keeps
    // the route verification-pending (fail-closed): no fare, no schedule claim.
    flightTime: 'No direct service evidenced; connecting routing not yet verified',
    frequency: 'No direct service evidenced; connecting schedules not yet verified',
    airlineSlugs: ['air-india'],
    isDirect: false,
    serviceShape: 'unspecified',
    verification: {
      status: 'unverified',
      sourceName: 'Air India\'s own current live booking page for this exact pair, which contradicts itself',
      sourceUrl: 'https://www.airindia.com/en/book-flights/birmingham-to-ahmedabad-flights',
      verifiedDate: '2026-09-04',
      reviewDueDate: '2026-09-18',
      note: 'A genuine, currently unresolved contradiction within a single Air India source, not a stale or secondary one. Air India\'s own current page for Birmingham to Ahmedabad is internally inconsistent: its marketing copy describes flying to Ahmedabad and references a direct-flight duration, while the same page\'s structured route information and FAQ section separately state there are 0 direct flights between Birmingham and Ahmedabad. Neither statement is discarded in favour of the other, and no other current authoritative primary source reached this session resolves the contradiction. No specific connecting hub (Delhi, Mumbai or otherwise) is asserted here: no source reached this session confirms the exact hub, if any, Air India\'s own Birmingham-Ahmedabad itineraries actually route through, so none is published. Kept Verification Pending with a shortened review window given the live contradiction. Route Verification Refresh Batch 2 (19 August 2026): re-checked directly (not a search snippet) — the same internal inconsistency persists. Marketing copy still states travel is "with our direct flights" and quotes duration "(for direct flight)", while the structured field still states "Direct flights from Birmingham to Ahmedabad: 0". The single flight shown (AI114, 20:15 departure) carries no connection-airport annotation, unlike genuinely connecting examples elsewhere on Air India\'s own site. No hub confirmed. Rolling Reverification Batch 4 (4 September 2026): re-checked directly again -- the identical contradiction persists verbatim: marketing copy "fly directly from Birmingham to Ahmedabad...with our direct flights", duration "12 hours 55 minutes (for direct flight)", against the structured field "Direct flights from Birmingham to Ahmedabad: 0". Same flight AI114, 20:15, no connection-airport annotation. Genuinely reconfirmed, still unresolved. B1 route re-verification Batch 2 (19 October 2026): Air India’s own Birmingham-Ahmedabad page (airindia.com/en-gb/book-flights/birmingham-to-ahmedabad-flights) still states “Direct flights from Birmingham to Ahmedabad: 0”, lists only AI114, and its marketing copy still says “fly directly” (template wording). Birmingham Airport’s own where-we-fly page for Ahmedabad returns 404. Two primary signals contradict a direct service and none supports it, so the direct model was removed (isDirect: false) and the route is kept verification-pending with serviceShape unspecified; no connecting hub is asserted. Result: FAIL on the direct claim.',
    },
    intro:
      'There is no evidenced direct Birmingham to Ahmedabad service. Air India’s own page is in conflict with itself: its marketing text says “fly directly”, but its structured route information shows 0 direct flights for this pair, and Birmingham Airport does not list Ahmedabad as a destination. Connecting itineraries have not yet been verified by JetStash, so confirm the full routing, stops and journey time directly with the airline before booking.',
    bookingWindowNote:
      'Compare the full connecting itinerary offered for your dates, including stops and total journey time. Navratri and Diwali are the periods most likely to move demand and fares on any Gujarat route.',
    peakPeriodIds: ['navratri', 'diwali', 'uk-summer-holidays'],
  },
];

export function getRouteBySlug(slug: string) {
  return routes.find((r) => r.slug === slug);
}

const routesByAirportAndDestination = new Map(routes.map((r) => [`${r.airportSlug}|${r.destinationSlug}`, r]));

export function getRouteByAirportAndDestination(airportSlug: string, destinationSlug: string) {
  return routesByAirportAndDestination.get(`${airportSlug}|${destinationSlug}`);
}

export function getRoutesByAirport(airportSlug: string) {
  return routes.filter((r) => r.airportSlug === airportSlug);
}

export function getRoutesByDestination(destinationSlug: string) {
  return routes.filter((r) => r.destinationSlug === destinationSlug);
}

export function getRouteAirport(route: Route) {
  return airports.find((a) => a.slug === route.airportSlug);
}

export function getRouteDestination(route: Route) {
  return destinations.find((d) => d.slug === route.destinationSlug);
}

export function getRoutePeakPeriods(route: Route) {
  return getPeakPeriodsByIds(route.peakPeriodIds);
}

export type DisplayDirectness = 'direct' | 'connecting' | 'unspecified' | 'unverified';

export function isVerificationCurrent(v: { status: RouteVerificationStatus; reviewDueDate: string } | undefined, nowIso: string): boolean {
  if (!v) return false;
  if (v.status !== 'verified') return false;
  if (v.reviewDueDate < nowIso) return false;
  return true;
}

/** Use the most recent route-level receipt that already existed on the evaluation date. */
export function getRouteVerificationAt(route: Pick<Route, 'verification' | 'previousVerifications'>, nowIso: string): RouteVerification | undefined {
  if (!route.previousVerifications) return route.verification;
  // Before the oldest retained receipt, preserve the prior static-catalogue
  // behaviour used by historical reports. Never use a newer receipt to fill
  // a gap between two real checks.
  return [route.verification, ...route.previousVerifications]
    .filter((v): v is RouteVerification => v !== undefined && v.verifiedDate <= nowIso)
    .sort((a, b) => b.verifiedDate.localeCompare(a.verifiedDate))[0] ?? route.previousVerifications[0];
}

/** Look up one airline's own verification record on a route, if one was recorded. */
export function getAirlineVerification(route: Route, airlineSlug: string): AirlineVerification | undefined {
  return route.airlineVerifications?.find((v) => v.airlineSlug === airlineSlug);
}

/**
 * Per-airline display gate (founder correction, Truth Reset continuation) —
 * a route-level `verification` proves the route itself is direct, never
 * that every airline in `airlineSlugs` is individually confirmed. This
 * returns 'verified' only when THAT SPECIFIC airline has its own current,
 * 'verified' record — never because a different airline on the same route
 * was verified, and never because the route overall shows "Direct".
 */
export function getAirlineDisplayStatus(route: Route, airlineSlug: string, nowIso: string): 'verified' | 'unverified' {
  return isVerificationCurrent(getAirlineVerification(route, airlineSlug), nowIso) ? 'verified' : 'unverified';
}

/**
 * Deal-card airline attribution gate (founder correction, final Truth Reset
 * pass) — a narrower sibling of getAirlineDisplayStatus() for the one case
 * that function deliberately never covers on its own: a route with exactly
 * one airline in `airlineSlugs` and no separate `airlineVerifications`
 * array, where the route-level `verification` record's own evidence is
 * inherently about that single airline (e.g. Manchester–Lahore's route-level
 * source is literally "PIA runs direct Manchester to Lahore services" — the
 * airline is embedded in the only evidence that exists, just never
 * duplicated into an `airlineVerifications` entry). This fallback is
 * deliberately narrow: a route with more than one airline in `airlineSlugs`
 * NEVER falls back to route-level verification here, even if it happens to
 * have one, because that would risk exactly the mistake this whole model
 * exists to prevent — one airline's evidence silently verifying another. If
 * `route.airlineVerifications` exists at all (meaning airlines were
 * deliberately split), no fallback applies even for a single matching
 * airline, since the split itself signals the evidence needs airline-level
 * precision.
 */
export function getDealAirlineDisplayStatus(route: Route, airlineSlug: string, nowIso: string): 'verified' | 'unverified' {
  if (isVerificationCurrent(getAirlineVerification(route, airlineSlug), nowIso)) return 'verified';
  const isSoleUnsplitAirline =
    !route.airlineVerifications && route.airlineSlugs.length === 1 && route.airlineSlugs[0] === airlineSlug;
  if (isSoleUnsplitAirline && isVerificationCurrent(getRouteVerificationAt(route, nowIso), nowIso)) return 'verified';
  return 'unverified';
}

/**
 * The single gate every public "Direct route" badge must go through
 * (Truth Reset, July 2026) — never render `route.isDirect` directly.
 * Returns 'direct' when either the route-level record is fresh and
 * 'verified', OR at least one airline on the route has its own fresh,
 * 'verified' record supporting a direct operation (founder correction:
 * "a route may display Direct only when at least one current airline claim
 * supports a direct operation" — this is the same requirement, expressed
 * either at route level for single-operator routes or per-airline for
 * multi-operator ones). Returns 'connecting' only for routes that were
 * never claimed direct (`isDirect: false`) — this codebase's standing rule
 * is that a route under genuine dispute stays `isDirect: true` with an
 * 'unverified' record rather than being flipped to `isDirect: false`, so
 * 'connecting' here always reflects a recorded, uncontested shape decision,
 * not a guess. 'unverified' covers everything else: a missing record, a
 * non-'verified' status, or an expired `reviewDueDate` — never silently
 * back to 'direct', and never conflated with 'connecting' either.
 */
export function getDisplayDirectness(route: Route, nowIso: string): DisplayDirectness {
  const routeLevelCurrent = isVerificationCurrent(getRouteVerificationAt(route, nowIso), nowIso);
  const anyAirlineCurrent = (route.airlineVerifications ?? []).some((v) => isVerificationCurrent(v, nowIso));
  if (route.serviceShape === 'unspecified') {
    const verifiedDate = getRouteVerificationAt(route, nowIso)?.verifiedDate;
    const evidenceEffective = !verifiedDate || verifiedDate <= nowIso;
    return evidenceEffective && (routeLevelCurrent || anyAirlineCurrent) ? 'unspecified' : 'unverified';
  }
  if (route.serviceShape === 'connecting') return 'connecting';
  if (route.serviceShape === 'direct') {
    return routeLevelCurrent || anyAirlineCurrent ? 'direct' : 'unverified';
  }
  if (!route.isDirect) return 'connecting';
  return routeLevelCurrent || anyAirlineCurrent ? 'direct' : 'unverified';
}

/**
 * Alias for getDealAirlineDisplayStatus() (below) used from non-deal route
 * surfaces (the route page's own Airlines stat, getRoutePresentation()).
 * Same exact gate, no duplicated logic — deal cards were simply the first
 * surface this was built for, but "is this specific airline individually
 * confirmed on this specific route, with the sole-unsplit-airline fallback
 * for a single uncontested operator" is the same question regardless of
 * which surface is asking.
 */
export function getRouteAirlineDisplayStatus(route: Route, airlineSlug: string, nowIso: string): 'verified' | 'unverified' {
  return getDealAirlineDisplayStatus(route, airlineSlug, nowIso);
}

/**
 * Deliberately no "facts confidence" or "evidence" concept lives here.
 * getDisplayDirectness() returning 'connecting' for an `isDirect: false`
 * route is correct for the public "Connecting route" badge (Truth Reset: a
 * connecting route is a recorded, uncontested SHAPE decision, not a guess)
 * — but it does not mean the route's specific duration, frequency, or named
 * airline were independently verified, and even a 'direct' route's own
 * `verification` record does not mean *every* field is confirmed (see
 * AirlineVerification's doc comment for the airline case; the same applies
 * to frequency — several 'direct' routes' own `frequency` string explicitly
 * says the current frequency isn't confirmed by an official schedule, e.g.
 * manchester-lahore). An earlier version of this file exposed a
 * `factsConfidence: 'verified' | 'editorial-estimate'` field that collapsed
 * all of that into one label per route and called a 'direct' route's whole
 * fact bundle "verified" — which was false, and unused by any UI besides.
 * It was removed rather than renamed, since no currently-accurate single
 * label covers "direct service is evidenced, frequency may not be, airline
 * attribution is handled separately" — see getRouteAirlineDisplayStatus for
 * the one sub-claim (airline attribution) that already has its own honest,
 * per-field gate. A future connecting-route claim (e.g. Birmingham–Mumbai)
 * should be evidenced and gated field-by-field the same way, not through a
 * single bundled confidence flag.
 */
function pendingRouteCopy(airportCity: string | undefined, destCity: string | undefined) {
  const pair = airportCity && destCity ? `${airportCity} to ${destCity}` : 'This route';
  return {
    summary: `We don't currently have confirmed service details for ${pair} — the operating airline, schedule and duration are still being checked. Confirm directly with airlines serving ${airportCity ?? 'this departure airport'} before booking, or compare other routes below.`,
    metadataDescription: `${pair}: route details are currently being verified. Check the latest options directly before booking.`,
    shareText: `${pair}: route verification in progress — check the latest options directly.`,
  };
}

/**
 * Longest a social/OG detail line is allowed to be before falling back to a
 * short generic label instead. Not every route's own `flightTime` is safe
 * to render on a 1200×630 image at a glance-readable size — several honest
 * hedged fields (and, most sharply, a route like Birmingham–Mumbai whose
 * `flightTime` is itself a full disclaimer sentence, not a duration) run
 * well past what fits on one line with no wrapping. This is a general,
 * per-route check, not a special case for any one slug.
 */
const MAX_SOCIAL_DETAIL_LENGTH = 50;

/**
 * A concise, centrally-derived line for metadata/OG surfaces — deliberately
 * separate from the full `flightTime`/`frequency` fields used on the route
 * page itself, which are allowed to be as long and as hedged as the truth
 * requires. `frequency` in particular is excluded here entirely: several
 * routes' frequency strings carry a full confirmation caveat (e.g.
 * manchester-islamabad's is well over 100 characters) that reads fine as
 * page copy but was never designed to fit a social-image line, direct or
 * connecting. Never invents a duration, schedule, or airline fact — the
 * fallback labels name only the route's status, nothing more specific.
 */
function buildSocialDetail(status: 'direct' | 'connecting' | 'unspecified', flightTime: string, statusLabel: string): string {
  if (flightTime.length <= MAX_SOCIAL_DETAIL_LENGTH) return flightTime;
  if (status === 'unspecified') return `${statusLabel} — see route guide for details`;
  return status === 'direct' ? `${statusLabel} — see route guide for details` : 'Connecting — compare options before booking';
}

/**
 * Strips the redundant word "direct" from a direct route's flightTime
 * before it's folded into share text — the sentence around it ("has a
 * direct option") already establishes directness, so keeping it produced
 * "direct option (9h 45m direct (currently))". Any parenthetical qualifier
 * (a hedge like "(currently)", or an attribution like "(per BA's own
 * destination page)") is preserved verbatim. A no-op for any flightTime
 * that doesn't contain the word, so this never mangles a value it wasn't
 * written to expect.
 */
function cleanDirectDurationFragment(flightTime: string): string {
  return flightTime.replace(/\bdirect\b\s*/, '').replace(/\s+/g, ' ').trim();
}

/**
 * Share text must stay concise and avoid unsupported facts — never the raw
 * frequency/bookingWindowNote (long, hedged prose that also caused doubled
 * punctuation), and flightTime only when short enough to read as a clean
 * fragment. The duration fragment is joined with an em dash rather than
 * wrapped in its own parentheses — flightTime can already carry a
 * parenthetical qualifier, and nesting one pair inside another read badly
 * (see cleanDirectDurationFragment).
 */
function buildShareText(status: 'direct' | 'connecting' | 'unspecified', pair: string, flightTime: string): string {
  if (status === 'connecting') {
    return `${pair} is a connecting route — no confirmed direct service currently exists. Compare total journey time, schedules and ticket conditions before booking.`;
  }
  if (status === 'unspecified') {
    return `${pair} service is confirmed, but the type of service and its schedule are not established. Check the exact flight, airport and schedule before booking.`;
  }
  const cleaned = flightTime.length <= MAX_SOCIAL_DETAIL_LENGTH ? cleanDirectDurationFragment(flightTime) : '';
  const durationFragment = cleaned ? ` — ${cleaned}` : '';
  return `${pair} has a direct option${durationFragment}. Compare current prices, confirm the exact schedule and check ticket conditions before booking.`;
}

interface RoutePresentationBase {
  /** The one canonical short label for this status — 'Direct', 'Connecting', or 'Verification pending'. Every surface should use this instead of re-deriving its own ternary. */
  statusLabel: string;
  /**
   * The one canonical sentence that explains statusLabel in the route hero.
   * Authored here, next to statusLabel, so the badge and its explanation can
   * never disagree. Route trust corrections (22 Oct 2026): the hero used to
   * build this sentence separately, so 'unspecified' routes showed a
   * "Service confirmed" badge above "Current service is not yet
   * independently confirmed".
   */
  statusHeadline: string;
  /**
   * Airline slugs safe to name as an operator on this route right now.
   * - 'unverified' (pending) routes: always empty — nothing can be
   *   attributed to a service that isn't itself confirmed to exist.
   * - 'direct' routes: only individually-verified airlines (via
   *   getRouteAirlineDisplayStatus, including its sole-unsplit-airline
   *   fallback) — a route showing "Direct" never implies every named
   *   airline is confirmed (see AirlineVerification's doc comment).
   * - 'connecting' routes: every listed airline, unfiltered — this
   *   dataset's existing, accepted convention treats a connecting route's
   *   airline list as researched informational content, not an individual
   *   confirmed-operator claim. Unchanged by this fix.
   */
  airlineSlugs: string[];
  /** Safe hero/summary copy: route.intro for direct/connecting routes (unchanged, already hand-authored honestly), or centrally-authored neutral copy for pending routes that never depends on an intro string being hedged correctly. */
  summary: string;
  /** Safe <meta description>: the existing route.intro-derived summary for direct/connecting, or a short claim-free sentence for pending. */
  metadataDescription: string;
  /**
   * Safe <title>: content-aware, not a fixed template. "Booking Windows &
   * Peak Periods" is only used when the route actually has peak-period
   * content (route.peakPeriodIds is non-empty) — a route like
   * Birmingham–Mumbai, with no peak-period data, gets a truthful generic
   * title instead. Checked generically per-route, not special-cased to any
   * one slug, so any future sparse route gets the same treatment.
   */
  metadataTitle: string;
  /** Safe WhatsApp/share message body (URL is appended separately by the share component). Omits booking-window, demand, fare-urgency, airline and routing claims entirely when pending. */
  shareText: string;
  /** Concise line for the Open Graph/social image — see buildSocialDetail's doc comment. Never the full flightTime+frequency pairing (frequency alone can run past 100 characters on some routes), and never longer than fits a single image line. */
  socialDetail: string;
  /** Concise, universally-truthful footer line for the Open Graph/social image. Never advertises a specific section (e.g. "Peak periods", "Fare history") that may not exist for this route. */
  socialFooter: string;
}

/**
 * Discriminated on `status` so every consumer gets real compile-time
 * narrowing — inside `status !== 'unverified'`, TypeScript already knows
 * flightTime/frequency are `string`, not `string | null`, with no non-null
 * assertions needed anywhere. This is deliberate: a route fact leak is
 * exactly the kind of mistake a type system should catch, not just a
 * runtime convention.
 */
export type RoutePresentation =
  | (RoutePresentationBase & {
      status: 'unverified';
      flightTime: null;
      frequency: null;
      /**
       * False exactly when status is 'unverified' (pending). This means
       * "not blocked by pending status" — it is a pending-suppression flag,
       * not a claim that the booking-window content itself (for a
       * 'connecting' route in particular) has been independently verified.
       * route.bookingWindowNote / logged booking-window records are a
       * route-specific factual claim about when to book *this* service,
       * which cannot be safely shown at all for a route that isn't itself
       * confirmed to exist.
       */
      canShowBookingGuidance: false;
      /** Same "not pending" meaning as canShowBookingGuidance, applied to peak-period guidance — false only because the route itself isn't evidenced to exist, not a statement about how well-evidenced the peak-period content is otherwise. */
      canShowPeakPeriods: false;
      /** Same "not pending" meaning as canShowBookingGuidance — false for pending routes because route.connectingAlternative (stops, hubs, journey time, airlines) must never render for a route whose own service isn't evidenced, regardless of what data happens to be recorded on it. */
      canShowConnectingAlternative: false;
    })
  | (RoutePresentationBase & {
      status: 'direct' | 'connecting' | 'unspecified';
      flightTime: string;
      frequency: string;
      /**
       * True whenever status is not 'unverified' — i.e. this route is
       * allowed to show booking-window guidance because it is not in the
       * verification-pending state, NOT because the guidance content
       * itself has been independently verified. For a 'connecting' route
       * in particular, this content has always been researched editorial
       * copy (see route.bookingWindowNote's own doc comment), never
       * source-verified fact-by-fact — that is unchanged by this flag and
       * unchanged by this fix. Only the pending case is newly suppressed.
       */
      canShowBookingGuidance: true;
      /** Same "not pending" meaning as canShowBookingGuidance, applied to peak-period guidance. */
      canShowPeakPeriods: true;
      /** Same "not pending" meaning as canShowBookingGuidance, applied to route.connectingAlternative. */
      canShowConnectingAlternative: true;
    })
  | (RoutePresentationBase & {
      /**
       * A previously-verified direct service that a fresh, verified Route
       * Status ledger event proves has actually ended (never a status a
       * route reaches merely because an announcement's effective date
       * passed — see getRouteStatus()'s 'transition-boundary' handling,
       * which stays 'unverified' instead). Distinct from 'unverified': the
       * customer-facing label and copy must say "ended", never
       * "Verification pending" or "still being checked" — see the Route
       * Status V1 final errata §3.
       */
      status: 'service-ended';
      flightTime: null;
      frequency: null;
      /**
       * Deliberately false — a route whose direct service has ended must
       * never show booking-window or peak-period content as if the route's
       * OWN service were still live. Unaffected by the commercial-funnel
       * fix below: neither answers "does a connecting journey exist", only
       * "is this specific direct service's booking-window/peak-period
       * guidance still valid" (it isn't).
       */
      canShowBookingGuidance: false;
      canShowPeakPeriods: false;
      /**
       * Commercial funnel fix (12 Sept 2026, founder-approved, following the
       * 12 Sept read-only dead-end audit): previously hard-coded `false` —
       * "the direct service ended" and "a connecting journey exists" are
       * separate facts requiring separate evidence, and this ledger event
       * proves only the former (Route Status V1 implementation addendum
       * §4). That reasoning is preserved exactly: this is still never
       * inferred, defaulted, or assumed true. It is now `true` only when
       * `route.connectingAlternative` itself is independently, canonically
       * present on the record (see buildServiceEndedPresentation below) —
       * i.e. only when separate evidence for the connecting journey already
       * exists. A service-ended route with no `connectingAlternative` data
       * stays `false`, exactly as before.
       */
      canShowConnectingAlternative: boolean;
    });

/**
 * Metadata audit follow-up (Final Route-Guide Completion, 13 August 2026):
 * "London" is the one city shared by two distinct airports (Heathrow,
 * Gatwick — see data/airports.ts) — the first time this repository had two
 * live routes from different London airports to the exact same destination
 * (london-heathrow-dubai, london-gatwick-dubai) exposed a real,
 * previously-latent bug: metadataTitle built its origin half from
 * airport.city alone, so both pages generated the identical <title>, a
 * genuine SEO defect (duplicate titles read as the same page to a search
 * engine), not a cosmetic one.
 *
 * Deliberately NOT a blanket "always use airport.name for London" fix —
 * that would have lengthened every existing Heathrow/Gatwick route's title
 * (most already near the ~65-character guideline) and pushed roughly a
 * dozen of them over it for no reason, since most have no actual collision
 * to resolve. Instead this checks, per route, whether a REAL collision
 * exists — another current route to the same destination from the other
 * London airport — and only disambiguates (using the full airport.name,
 * "London Heathrow"/"London Gatwick") in that specific case; every route
 * with no such collision keeps the plain "London" origin exactly as
 * before. Scoped to metadataTitle only — the visible H1, breadcrumb, share
 * text and social copy everywhere else in this file still say "London to
 * Dubai" by design (the breadcrumb's own separate airport.name crumb
 * already disambiguates for a visitor); only the invisible <title> tag
 * needed a fix.
 */
function disambiguatedTitleOrigin(route: Route, airport: ReturnType<typeof getRouteAirport>): string | undefined {
  if (!airport || airport.city !== 'London') return airport?.city;
  const collides = getRoutesByDestination(route.destinationSlug).some((r) => {
    if (r.slug === route.slug) return false;
    const otherAirport = getRouteAirport(r);
    return otherAirport?.city === 'London' && otherAirport.slug !== airport.slug;
  });
  return collides ? airport.name : airport.city;
}

/**
 * The 'unverified' (pending) branch of RoutePresentation, extracted so the
 * Route Status V1 adapter (getEffectiveRoutePresentation, in
 * lib/route-status-copy.ts) can render this exact safe shape unconditionally
 * for a ledger-managed route in 'verification-pending' — never by first
 * checking the legacy, inclusive getDisplayDirectness() gate, which can
 * still read 'direct' at the same nowIso a strict ledger check reads
 * 'pending' (see isCurrentClaimValid's doc comment on why it's deliberately
 * stricter). getRoutePresentation() itself still calls this for its own
 * non-ledger 'unverified' case below.
 */
export function buildUnverifiedPresentation(route: Route): RoutePresentation {
  const airport = getRouteAirport(route);
  const dest = getRouteDestination(route);
  const pair = airport && dest ? `${airport.city} to ${dest.city}` : 'This route';
  const copy = pendingRouteCopy(airport?.city, dest?.city);
  const statusLabel = 'Verification pending';
  // Same London-disambiguation fix as getRoutePresentation() above, applied
  // here too so a future unverified route from the other London airport to
  // an existing unverified destination can never silently reintroduce the
  // same duplicate-<title> bug.
  const titleOriginLabel = disambiguatedTitleOrigin(route, airport);
  const titlePair = titleOriginLabel && dest ? `${titleOriginLabel} to ${dest.city}` : pair;
  return {
    status: 'unverified',
    statusLabel,
    statusHeadline: 'Current service is not yet independently confirmed',
    flightTime: null,
    frequency: null,
    airlineSlugs: [],
    summary: copy.summary,
    metadataDescription: copy.metadataDescription,
    // Metadata audit (Aug 2026): dropped "Route" — "Verification in
    // Progress" alone is unambiguous on a page whose URL and h1 already
    // say it's a route, and the shorter form keeps this title (and the
    // handful of longer city pairs using it) comfortably within the
    // ~65-character guideline.
    metadataTitle: `${titlePair}: Verification in Progress`,
    shareText: copy.shareText,
    socialDetail: statusLabel,
    socialFooter: 'Route verification in progress · jetstash.co.uk',
    canShowBookingGuidance: false,
    canShowPeakPeriods: false,
    canShowConnectingAlternative: false,
  };
}

/**
 * The 'service-ended' branch — a fresh, verified Route Status ledger event
 * proves a previously-verified direct service has actually ended. Every
 * former direct-service fact (duration, frequency, airline-as-current) is
 * suppressed. canShowConnectingAlternative is now conditional (commercial
 * funnel fix, 12 Sept 2026) — see its own doc comment on the
 * RoutePresentation type above — true only when this exact route record
 * independently carries `connectingAlternative` evidence, never inferred.
 *
 * Old-news repetition fix (12 Sept 2026, same founder brief): the read-only
 * dead-end audit found the hero rendering TWO near-duplicate "has ended"
 * paragraphs back to back (this `summary` field, plus a second, separately
 * hard-coded sentence in app/routes/[slug]/page.tsx's hero note box) before
 * a reader ever reached the one detailed, sourced Route Status explanation
 * below it. `summary` here is now the ONE current-status answer — plain,
 * unrepeated — and the route page's own former second paragraph is removed
 * at the call site rather than duplicated here.
 */
export function buildServiceEndedPresentation(route: Route): RoutePresentation {
  const airport = getRouteAirport(route);
  const dest = getRouteDestination(route);
  const pair = airport && dest ? `${airport.city} to ${dest.city}` : 'This route';
  const statusLabel = 'Direct service ended';
  const hasConnectingAlternative = Boolean(route.connectingAlternative);
  // The pivot sentence only ever promises what canShowConnectingAlternative
  // (below) can actually deliver on this exact record — a future
  // service-ended route with no connectingAlternative evidence gets the
  // plain "ended" statement only, never a forward reference to content
  // that won't render.
  const summary = hasConnectingAlternative
    ? `There's no current nonstop service on ${pair} — the previously-verified direct service has ended. See below for the current connecting journey and how to check today's price.`
    : `The direct service on ${pair} that was previously verified has ended. Check current options directly with airlines before booking.`;
  return {
    status: 'service-ended',
    statusLabel,
    // Same evidence rule as `summary` above: only promise connecting flights
    // when this exact record carries connectingAlternative evidence.
    statusHeadline: hasConnectingAlternative
      ? 'Former direct service ended · connecting flights available'
      : 'Former direct service ended',
    flightTime: null,
    frequency: null,
    airlineSlugs: [],
    summary,
    metadataDescription: `${pair}: the previously verified direct service has ended. Check current options before booking.`,
    metadataTitle: route.serviceEndedSeoTitle ?? `${pair}: Route Guide`,
    shareText: `${pair}'s previously verified direct service has ended. Check current options directly with airlines before booking.`,
    socialDetail: statusLabel,
    socialFooter: 'Route status updated · jetstash.co.uk',
    canShowBookingGuidance: false,
    canShowPeakPeriods: false,
    canShowConnectingAlternative: hasConnectingAlternative,
  };
}

/**
 * Metadata audit (Aug 2026): every direct/connecting route's
 * metadataDescription used to be `${route.intro.slice(0, 150)}...` — a raw
 * character-count slice that could land mid-word, and unconditionally
 * appended "..." even on the (common) routes whose intro was already
 * short enough that nothing was actually cut. Replaced with a real
 * boundary-aware truncation: prefer ending on a genuine sentence (reads as
 * a complete thought, no ellipsis needed), fall back to the last whole
 * word before the limit, and never touch text that's already within
 * range. `route.intro` itself — the full, hand-authored hero copy — is
 * completely untouched; this only affects what ships in <meta
 * description>.
 */
const MAX_METADATA_DESCRIPTION_LENGTH = 170;
// A sentence- or word-boundary found before this fraction of the limit is
// rejected as too short a fragment to be a useful summary on its own —
// falls through to the next strategy instead of returning a near-empty string.
const MIN_USEFUL_BOUNDARY_RATIO = 0.5;

export function truncateMetadataDescription(text: string, maxLength: number = MAX_METADATA_DESCRIPTION_LENGTH): string {
  if (text.length <= maxLength) return text;
  const window = text.slice(0, maxLength);
  const minBoundary = maxLength * MIN_USEFUL_BOUNDARY_RATIO;

  const lastSentenceEnd = Math.max(window.lastIndexOf('. '), window.lastIndexOf('! '), window.lastIndexOf('? '));
  if (lastSentenceEnd >= minBoundary) return window.slice(0, lastSentenceEnd + 1);

  const lastSpace = window.lastIndexOf(' ');
  const safe = lastSpace >= minBoundary ? window.slice(0, lastSpace) : window;
  return `${safe.trimEnd()}…`;
}

/**
 * The single reusable source of truth for everything a customer-facing
 * surface renders about a route: not just duration/frequency/airline, but
 * hero copy, metadata, share text, and whether booking-guidance/peak-period/
 * connecting-alternative sections may render at all. Every surface that
 * would otherwise read route.intro, route.flightTime, route.frequency,
 * route.airlineSlugs, route.bookingWindowNote, route.peakPeriodIds, or
 * route.connectingAlternative directly should go through this instead — or,
 * for a route that may be ledger-managed, through
 * getEffectiveRoutePresentation() in lib/route-status-copy.ts, which wraps
 * this function.
 *
 * Pending ('unverified') routes get their own branch entirely — they are
 * never treated as a variant of 'connecting'. Nothing here depends on a
 * route's author remembering to hedge free-text copy: the pending branch's
 * summary/metadataDescription/shareText are generated centrally from the
 * airport/destination names only, so a brand-new pending route is safe by
 * construction the moment isDirect/verification make it 'unverified'.
 */
export function getRoutePresentation(route: Route, nowIso: string): RoutePresentation {
  const status = getDisplayDirectness(route, nowIso);
  const airport = getRouteAirport(route);
  const dest = getRouteDestination(route);
  const pair = airport && dest ? `${airport.city} to ${dest.city}` : 'This route';

  if (status === 'unverified') {
    return buildUnverifiedPresentation(route);
  }

  const statusLabel = status === 'direct' ? 'Direct' : status === 'connecting' ? 'Connecting' : 'Service confirmed';
  // 'unspecified' confirms the airport pairing is served, never a stop
  // pattern, frequency or operating days.
  const statusHeadline =
    status === 'direct'
      ? 'Direct flights available'
      : status === 'connecting'
        ? 'Connecting flights available'
        : 'Service confirmed · stop pattern and schedule not established';
  const airlineSlugs =
    status === 'direct' || status === 'unspecified'
      ? route.airlineSlugs.filter((slug) => getRouteAirlineDisplayStatus(route, slug, nowIso) === 'verified')
      : route.airlineSlugs;

  // Content-aware title: "Booking Windows & Peak Periods" is only truthful
  // when the route actually has peak-period data behind it. Checked against
  // route.peakPeriodIds generically, not special-cased to Birmingham–Mumbai
  // — any future route with no peak-period content gets the same fallback.
  //
  // Peak-period title fix (Search Console opportunity audit, 20 Aug 2026):
  // "Flights" is back in this branch. The prior Aug 2026 metadata audit
  // dropped it here because inserting it naively pushed titles well past
  // the ~65-character guideline — but live Search Console data then showed
  // every peak-period route sitting at 0% CTR despite real impressions
  // (290 for London Heathrow–Jeddah alone), and a title reading as an
  // editorial "Booking Windows & Peak Periods" piece, with no word
  // signalling a bookable route, is the plausible reason: it doesn't read
  // like the commercial result a flight search expects. "Flights" earns
  // its place back by recovering the character budget elsewhere rather
  // than by exceeding it: the origin–destination connector drops from
  // " to " to an en dash, and "Windows" drops from the trailing phrase
  // ("Booking Windows & Peak Periods" → "Booking & Peak Periods"),
  // preserving "Booking" and "Peak Periods" — the two words carrying the
  // actual intent — intact. Checked against the full current peak-period
  // route set (see tests/peak-period-title-flights.test.ts): every one
  // lands at or under 65 characters, so this needs no per-route exception
  // list, unlike the previous version. The non-peak-period branch below is
  // untouched — it already said "Flights" and was never the problem.
  const titleOriginLabel = disambiguatedTitleOrigin(route, airport);
  const titlePair = titleOriginLabel && dest ? `${titleOriginLabel} to ${dest.city}` : pair;
  const hasPeakPeriodContent = route.peakPeriodIds.length > 0;
  const defaultMetadataTitle = hasPeakPeriodContent
    ? `${titlePair.replace(' to ', '–')} Flights: Booking & Peak Periods`
    : `${titlePair} Flights: ${status === 'direct' ? 'Route Guide' : status === 'connecting' ? 'Connection Guide' : 'Route Information'}`;

  return {
    status,
    statusLabel,
    statusHeadline,
    flightTime: route.flightTime,
    frequency: route.frequency,
    airlineSlugs,
    summary: route.intro,
    metadataDescription: route.seoDescription ?? truncateMetadataDescription(route.intro),
    metadataTitle: route.seoTitle ?? defaultMetadataTitle,
    shareText: buildShareText(status, pair, route.flightTime),
    socialDetail: buildSocialDetail(status, route.flightTime, statusLabel),
    socialFooter: 'Travel intelligence · jetstash.co.uk',
    canShowBookingGuidance: true,
    canShowPeakPeriods: true,
    canShowConnectingAlternative: true,
  };
}

// ── Route Status V1 (Phase 1 derivation + Phase 2 view-model contract) ──

/**
 * The only four labels a ledger-managed route can carry in V1. No
 * 'connecting' — neither isDirect:false nor connectingAlternative may
 * prove a current connecting service operates, and there is no separately
 * sourced current-connecting-service model yet. A route with zero ledger
 * events is simply not managed by Route Status at all — see
 * getRouteStatus()'s null return.
 */
export type RouteStatusLabel = 'verified-direct' | 'withdrawal-announced' | 'service-ended' | 'verification-pending';

/**
 * One piece of evidence backing a 'verified-direct' result — either the
 * route-level `verification` record, or one airline's own
 * `AirlineVerification` entry. Deliberately NOT a RouteStatusEvent: a
 * verified-direct claim's evidence is the existing route/airline
 * verification model (data/routes.ts), not the withdrawal/lifecycle ledger.
 */
export interface VerifiedDirectBasis {
  kind: 'route' | 'airline';
  /** Present only when kind === 'airline'. */
  airlineSlug?: string;
  sourceName: string;
  sourceUrl?: string;
  verifiedDate: string;
  reviewDueDate: string;
}

/**
 * A structural fact only — no baked-in customer-facing copy. Attached to
 * the route's overall 'verified-direct' result when one airline's service
 * is withdrawing, ended, or has reached its announced change date without
 * reverification, but another airline's own current, explicit verification
 * proves the route still operates direct. `drivingEventId` lets the copy
 * layer (lib/route-status-copy.ts) resolve and validate the exact ledger
 * event behind the notice rather than trusting the label alone.
 */
export interface ServiceLevelNotice {
  airlineSlug: string;
  kind: 'withdrawal-announced' | 'service-ended' | 'status-reverification-pending';
  effectiveFrom: string;
  drivingEventId: string;
}

/**
 * Every reason a route can land in 'verification-pending', fully
 * enumerated so no pending result can leave a caller guessing why. Every
 * `verification-pending` RouteStatusResult below sets exactly one of
 * these — see the Route Status V1 final errata §2.
 *
 * `transition-boundary-reached` carries the driving event's id, its scope,
 * and the effective date reached — this is the one pending reason that is
 * itself a sourced claim ("a publisher's announced date has passed") and
 * so is the only one the copy layer may attach a citation to (see
 * RouteStatusViewModel's 'transition-boundary-pending' variant in
 * lib/route-status-copy.ts). Every other reason is deliberately evidence-
 * free: there is nothing to cite for "no current evidence" or an internal
 * data contradiction, so none is ever exposed to a customer.
 */
export type PendingReason =
  | { kind: 'transition-boundary-reached'; drivingEventId: string; effectiveFrom: string; scope: RouteStatusScope }
  | { kind: 'no-current-direct-evidence' }
  | {
      kind: 'conflicting-ledger-evidence';
      /** Internal diagnostic only — tests and founder ops. Never surfaced in customer copy. */
      diagnostic:
        | 'duplicate-ended-claims'
        | 'lifecycle-ordering-ambiguous'
        | 'inconsistent-active-service-scope'
        | 'multiple-active-route-services'
        | 'multiple-active-airline-services'
        | 'mixed-active-route-and-airline-services';
    };

/**
 * Discriminated on `status` so every field a given result needs is
 * enforced at compile time — a 'verified-direct' result can never be
 * constructed with an empty evidence basis (NonEmptyArray), and a
 * 'verification-pending' result can never omit its reason. Replaces the
 * earlier flat, all-optional-fields interface, which allowed a
 * 'verification-pending' result with no explanation of why.
 */
export type RouteStatusResult =
  | { status: 'verified-direct'; verifiedDirectBasis: NonEmptyArray<VerifiedDirectBasis>; serviceNotices: ServiceLevelNotice[] }
  | { status: 'withdrawal-announced'; effectiveFrom: string; drivingEventId: string; scope: RouteStatusScope; serviceNotices: ServiceLevelNotice[] }
  | { status: 'service-ended'; effectiveFrom: string; drivingEventId: string; scope: RouteStatusScope; serviceNotices: ServiceLevelNotice[] }
  | { status: 'verification-pending'; pendingReason: PendingReason };

type PlanEvent = Extract<RouteStatusEvent, { type: 'withdrawal-announced' | 'withdrawal-rescheduled' | 'withdrawal-cancelled' }>;
type EndedEvent = Extract<RouteStatusEvent, { type: 'service-ended' }>;

/**
 * `transition-boundary` is reached when the latest plan decision's
 * effective date has passed but no fresh, verified 'service-ended' event
 * exists — the announcement alone is never treated as proof of occurrence.
 * It is a DISTINCT, permanent state, never silently converted to 'ended':
 * see resolveServiceLifecycle's doc comment for why `currentClaimValidBefore`
 * does not gate it. `ambiguous` now carries which kind of contradiction was
 * found, so getRouteStatus() can report an exact diagnostic rather than a
 * bare boolean.
 */
export type ServiceLifecycleState =
  | { kind: 'none' }
  | { kind: 'ambiguous'; reason: 'duplicate-ended-claims' | 'lifecycle-ordering-ambiguous' }
  | { kind: 'planned'; effectiveFrom: string; eventId: string }
  | { kind: 'transition-boundary'; effectiveFrom: string; eventId: string }
  | { kind: 'ended'; effectiveFrom: string; eventId: string };

/**
 * Resolves the latest decision among two or more still-current plan events
 * for the SAME service (an announcement plus a later cancellation or
 * reschedule, say). Order is established only by an explicit
 * relatedEventId chain within the set, or — failing that — by a later
 * announcedAt date. Two same-day decisions with no relatedEventId link
 * between them cannot be ordered and must not be picked by event-id or
 * array-position convention — that case returns 'ambiguous'.
 */
function determineLatestPlan(plans: PlanEvent[]): PlanEvent | 'ambiguous' {
  if (plans.length === 1) return plans[0];

  const byId = new Map(plans.map((p) => [p.id, p] as const));
  const referencedIds = new Set(
    plans
      .map((p) => p.relatedEventId)
      .filter((id): id is string => Boolean(id) && byId.has(id as string))
  );
  // An event referenced by another event IN THIS SET is earlier in the
  // chain; whatever remains un-referenced is the terminal (latest) node.
  // Defensive by construction: never call reduce()/index [0] on an empty
  // array. A well-formed, validated ledger can't produce zero terminal
  // nodes (validateStatusLedger's lifecycle-cycle check rules that out),
  // but this function must stay safe even if malformed data reaches
  // derivation directly, bypassing validation (e.g. a relatedEventId cycle
  // among these plans) — that case falls straight through to 'ambiguous'
  // rather than throwing.
  const terminal = plans.filter((p) => !referencedIds.has(p.id));
  if (terminal.length === 0) return 'ambiguous';
  if (terminal.length === 1) return terminal[0];

  const maxAnnouncedAt = terminal.reduce((max, p) => (p.announcedAt > max ? p.announcedAt : max), terminal[0].announcedAt);
  const atMax = terminal.filter((p) => p.announcedAt === maxAnnouncedAt);
  if (atMax.length === 1) return atMax[0];

  // Same announcedAt, no relatedEventId chain distinguishing them: order
  // genuinely cannot be established from the evidence on hand.
  return 'ambiguous';
}

/**
 * Resolves ONE service's lifecycle in isolation — never combined with any
 * other service on the route. Occurrence (a fresh, verified 'service-ended')
 * always beats a plan: an announced withdrawal is not proof the service
 * actually ended, no matter how long ago effectiveFrom passed.
 *
 * Route Status V1 final errata §1 fix: the plan-ordering step below is
 * deliberately UNFILTERED by currentClaimValidBefore. The earlier version
 * filtered plan events to only those still "fresh" before ever determining
 * which was latest — since the real IndiGo events set
 * currentClaimValidBefore === effectiveFrom, the moment nowIso reached that
 * date the event was filtered out before any state could be assigned, and
 * derivation silently fell through to 'none', losing the driving event
 * entirely. Ordering ("which decision is latest") is a structural question
 * independent of freshness; only AFTER the latest decision is identified
 * does this function ask what nowIso means for it. currentClaimValidBefore
 * still gates whether an event may drive the POSITIVE 'planned' claim (an
 * announcement stops being citable as "upcoming" once stale) — it does NOT
 * gate whether the same event may be cited as the cause of a neutral
 * 'transition-boundary' state, since that state asserts nothing positive
 * and exists precisely to explain the uncertainty the event created.
 */
function resolveServiceLifecycle(serviceEvents: RouteStatusEvent[], nowIso: string): ServiceLifecycleState {
  const ended = serviceEvents.filter(
    (e): e is EndedEvent => e.type === 'service-ended' && isCurrentClaimValid(e.currentClaimValidBefore, nowIso) && nowIso >= e.effectiveFrom
  );
  if (ended.length > 1) return { kind: 'ambiguous', reason: 'duplicate-ended-claims' }; // more than one live 'ended' claim for one service is a data contradiction, not a pick
  if (ended.length === 1) return { kind: 'ended', effectiveFrom: ended[0].effectiveFrom, eventId: ended[0].id };

  const allPlans = serviceEvents.filter(
    (e): e is PlanEvent => e.type === 'withdrawal-announced' || e.type === 'withdrawal-rescheduled' || e.type === 'withdrawal-cancelled'
  );
  if (allPlans.length === 0) return { kind: 'none' };

  const latest = determineLatestPlan(allPlans);
  if (latest === 'ambiguous') return { kind: 'ambiguous', reason: 'lifecycle-ordering-ambiguous' };
  // A cancellation is itself the latest decision: there is no pending boundary to report.
  if (latest.type === 'withdrawal-cancelled') return { kind: 'none' };

  const effectiveDate = latest.type === 'withdrawal-rescheduled' ? latest.newEffectiveFrom : latest.effectiveFrom;

  if (nowIso >= effectiveDate) {
    // The announced date has been reached with no verified occurrence —
    // a distinct, permanent transition-boundary state, regardless of
    // whether the event's own currentClaimValidBefore has also expired.
    return { kind: 'transition-boundary', effectiveFrom: effectiveDate, eventId: latest.id };
  }

  if (isCurrentClaimValid(latest.currentClaimValidBefore, nowIso)) {
    return { kind: 'planned', effectiveFrom: effectiveDate, eventId: latest.id };
  }

  // The effective date is still in the future, but the plan event's own
  // claim horizon has already expired (a stale, superseded-in-spirit but
  // not formally superseded record). Not a positive 'planned' claim, and
  // explicitly NOT transition-boundary either — the date genuinely hasn't
  // been reached yet. Falls through to 'none': the route/airline base
  // verification fallthrough in getRouteStatus() decides honestly from
  // there.
  return { kind: 'none' };
}

/** Strict (non-inclusive) current-verification check — deliberately separate from isVerificationCurrent(), which is inclusive and must never drive a Route Status result. */
function isRouteVerificationCurrentStrict(route: Route, nowIso: string): boolean {
  const v = getRouteVerificationAt(route, nowIso);
  return v?.status === 'verified' && isCurrentClaimValid(v.reviewDueDate, nowIso);
}

/** Strict per-airline current-verification check. Only explicit, current AirlineVerification evidence counts — route-level verification on a multi-airline route never identifies which airline it is. */
function isAirlineVerificationCurrentStrict(route: Route, airlineSlug: string, nowIso: string): boolean {
  const v = getAirlineVerification(route, airlineSlug);
  return v?.status === 'verified' && isCurrentClaimValid(v.reviewDueDate, nowIso);
}

/**
 * Whether `airlineSlug` can be treated as the route's verifiably sole
 * direct operator. True only for the trivial, by-construction case (the
 * route's airlineSlugs list itself names exactly one airline). Never true
 * by elimination on a multi-airline route — there is no "verified NOT
 * direct" fact in this data model, so absence of evidence about other
 * airlines is never read as proof they don't operate.
 */
function isVerifiablySoleOperator(route: Route, airlineSlug: string): boolean {
  return route.airlineSlugs.length === 1 && route.airlineSlugs[0] === airlineSlug;
}

function airlineBasis(route: Route, airlineSlug: string): VerifiedDirectBasis {
  const v = getAirlineVerification(route, airlineSlug)!;
  return { kind: 'airline', airlineSlug, sourceName: v.sourceName, sourceUrl: v.sourceUrl, verifiedDate: v.verifiedDate, reviewDueDate: v.reviewDueDate };
}

/**
 * Every currently fresh, explicit source of evidence that the route
 * operates direct — the route-level `verification` record (if fresh) plus
 * every airline's own fresh `AirlineVerification` entry. Used for the base
 * "no active plan/ended state" fallthrough, where the whole route's direct
 * status is being asserted, not one specific airline's.
 */
function buildVerifiedDirectBasis(route: Route, nowIso: string): VerifiedDirectBasis[] {
  const basis: VerifiedDirectBasis[] = [];
  const v = getRouteVerificationAt(route, nowIso);
  if (isRouteVerificationCurrentStrict(route, nowIso) && v) {
    basis.push({
      kind: 'route',
      sourceName: v.sourceName,
      sourceUrl: v.sourceUrl,
      verifiedDate: v.verifiedDate,
      reviewDueDate: v.reviewDueDate,
    });
  }
  for (const airlineSlug of route.airlineSlugs) {
    if (isAirlineVerificationCurrentStrict(route, airlineSlug, nowIso)) basis.push(airlineBasis(route, airlineSlug));
  }
  return basis;
}

/**
 * Fresh evidence from airlines OTHER than `excludeAirlineSlug` only —
 * route-level verification is deliberately excluded here, since on a
 * multi-airline route it never identifies which specific airline it
 * supports (see AirlineVerification's doc comment). Used whenever one
 * named airline's service is ended/withdrawing/in transition and the
 * question is specifically whether some OTHER airline's own explicit
 * evidence still supports a 'verified-direct' route result.
 */
function buildVerifiedDirectBasisExcluding(route: Route, excludeAirlineSlug: string, nowIso: string): VerifiedDirectBasis[] {
  const basis: VerifiedDirectBasis[] = [];
  for (const airlineSlug of route.airlineSlugs) {
    if (airlineSlug === excludeAirlineSlug) continue;
    if (isAirlineVerificationCurrentStrict(route, airlineSlug, nowIso)) basis.push(airlineBasis(route, airlineSlug));
  }
  return basis;
}

/**
 * Converts an array already proven non-empty by the caller (always guarded
 * by an `if (arr.length > 0)` immediately above every call site) into the
 * compile-time NonEmptyArray shape, without an unsafe `as` cast — TypeScript
 * accepts an array literal built this way against a NonEmptyArray-typed
 * return position. Never call this without first checking length > 0.
 */
function nonEmpty<T>(arr: T[]): NonEmptyArray<T> {
  const [first, ...rest] = arr;
  return [first, ...rest];
}

/**
 * The Route Status V1 derivation — pure, deterministic, no wall-clock read
 * (matches getDisplayDirectness()/computeBookBySnapshot()'s contract).
 *
 * Returns null for any route with zero ledger events: that route is simply
 * not managed by Route Status and continues through the existing
 * getRoutePresentation()/getDisplayDirectness() behaviour completely
 * unchanged (binding override: "ledger-managed routes only").
 *
 * Every active event is resolved per its OWN serviceId in isolation
 * (resolveServiceLifecycle) — a change to one airline's service never
 * silently combines with another's. Route-scoped events (not attributable
 * to a single airline) take precedence when present, since they describe
 * the whole route rather than one operator's slice of it.
 *
 * getDisplayDirectness()'s inclusive freshness is never consulted here —
 * every current-claim check in this function uses the strict
 * isCurrentClaimValid() (nowIso < validBefore) instead.
 */
export function getRouteStatus(route: Route, allEvents: RouteStatusEvent[], nowIso: string): RouteStatusResult | null {
  const routeEvents = getEventsForRoute(route.slug, allEvents);
  if (routeEvents.length === 0) return null;

  const active = getActiveEvents(routeEvents);
  const byService = groupByServiceId(active);

  const services: Array<{ scope: RouteStatusScope; state: ServiceLifecycleState }> = [];
  for (const serviceEvents of byService.values()) {
    // Defends against a caller bypassing validateStatusLedger(): a
    // serviceId's ACTIVE (supersession-filtered) events must agree on one
    // scope before events[0].scope is trusted — otherwise input order
    // could decide whether the service is treated as route-scoped or
    // airline-scoped. A real validated ledger can't reach this branch (see
    // validateStatusLedger's 'inconsistent-active-service-scope' check),
    // but this function must stay safe even if it does.
    const distinctScopes: RouteStatusScope[] = [];
    for (const e of serviceEvents) {
      if (!distinctScopes.some((s) => scopesMatch(s, e.scope))) {
        distinctScopes.push(e.scope);
      }
    }
    if (distinctScopes.length > 1) {
      return { status: 'verification-pending', pendingReason: { kind: 'conflicting-ledger-evidence', diagnostic: 'inconsistent-active-service-scope' } };
    }
    services.push({ scope: serviceEvents[0].scope, state: resolveServiceLifecycle(serviceEvents, nowIso) });
  }

  // Step: collect and classify every ambiguous service before anything else
  // is decided — a data contradiction anywhere on the route always wins
  // over a positive/pending call made from the rest of the (possibly
  // incomplete) picture.
  const ambiguousServices = services.filter(
    (s): s is { scope: RouteStatusScope; state: Extract<ServiceLifecycleState, { kind: 'ambiguous' }> } => s.state.kind === 'ambiguous'
  );
  if (ambiguousServices.length > 0) {
    const diagnostic = ambiguousServices.some((s) => s.state.reason === 'duplicate-ended-claims')
      ? 'duplicate-ended-claims'
      : 'lifecycle-ordering-ambiguous';
    return { status: 'verification-pending', pendingReason: { kind: 'conflicting-ledger-evidence', diagnostic } };
  }

  const isActiveKind = (k: ServiceLifecycleState['kind']) => k === 'ended' || k === 'planned' || k === 'transition-boundary';

  // Route-scoped and airline-scoped active services are collected — never
  // picked by array order, and never combined by an implicit "route beats
  // airline" precedence either. A route-scoped serviceId active AT THE
  // SAME TIME as an airline-scoped one is itself a contradiction: nothing
  // in the ledger explains how a whole-route lifecycle and one airline's
  // own separate lifecycle can both be currently live, so this is always
  // reported rather than silently resolved by picking one. See the Route
  // Status V1 implementation addendum §1.
  const routeScoped = services.filter((s) => s.scope.kind === 'route');
  const activeRouteScoped = routeScoped.filter((s) => isActiveKind(s.state.kind));
  const airlineScoped = services.filter(
    (s): s is { scope: { kind: 'airline'; airlineSlug: string }; state: ServiceLifecycleState } => s.scope.kind === 'airline'
  );
  const activeAirlineScoped = airlineScoped.filter((s) => isActiveKind(s.state.kind));

  if (activeRouteScoped.length > 0 && activeAirlineScoped.length > 0) {
    return {
      status: 'verification-pending',
      pendingReason: { kind: 'conflicting-ledger-evidence', diagnostic: 'mixed-active-route-and-airline-services' },
    };
  }

  if (activeRouteScoped.length > 1) {
    return { status: 'verification-pending', pendingReason: { kind: 'conflicting-ledger-evidence', diagnostic: 'multiple-active-route-services' } };
  }
  if (activeRouteScoped.length === 1) {
    const scope = activeRouteScoped[0].scope;
    const state = activeRouteScoped[0].state;
    if (state.kind === 'ended') {
      return { status: 'service-ended', effectiveFrom: state.effectiveFrom, drivingEventId: state.eventId, scope, serviceNotices: [] };
    }
    if (state.kind === 'transition-boundary') {
      return {
        status: 'verification-pending',
        pendingReason: { kind: 'transition-boundary-reached', drivingEventId: state.eventId, effectiveFrom: state.effectiveFrom, scope },
      };
    }
    if (state.kind === 'planned') {
      // A withdrawal notice must not substitute for fresh current-service
      // evidence: even a currently-active plan cannot assert
      // 'withdrawal-announced' unless the route's own direct-service
      // verification is itself still fresh.
      if (isRouteVerificationCurrentStrict(route, nowIso)) {
        return { status: 'withdrawal-announced', effectiveFrom: state.effectiveFrom, drivingEventId: state.eventId, scope, serviceNotices: [] };
      }
      return { status: 'verification-pending', pendingReason: { kind: 'no-current-direct-evidence' } };
    }
  }

  // Airline-scoped: never picked by array order, and never by an implicit
  // "ended beats planned/transition-boundary across different airlines"
  // rule either — that would silently let one airline's occurrence
  // dominate an unrelated airline's still-open plan. If more than one
  // distinct airline-scoped service is simultaneously active, that is an
  // unresolved ambiguity: V1 does not aggregate notices or infer which
  // operator remains when two operators' lifecycles are both live at once.
  if (activeAirlineScoped.length > 1) {
    return { status: 'verification-pending', pendingReason: { kind: 'conflicting-ledger-evidence', diagnostic: 'multiple-active-airline-services' } };
  }
  if (activeAirlineScoped.length === 1) {
    const { airlineSlug } = activeAirlineScoped[0].scope;
    const scope: RouteStatusScope = { kind: 'airline', airlineSlug };
    const state = activeAirlineScoped[0].state;

    if (state.kind === 'ended') {
      const effectiveFrom = state.effectiveFrom;
      if (isVerifiablySoleOperator(route, airlineSlug)) {
        return { status: 'service-ended', effectiveFrom, drivingEventId: state.eventId, scope, serviceNotices: [] };
      }
      const otherBasis = buildVerifiedDirectBasisExcluding(route, airlineSlug, nowIso);
      if (otherBasis.length > 0) {
        return {
          status: 'verified-direct',
          verifiedDirectBasis: nonEmpty(otherBasis),
          serviceNotices: [{ airlineSlug, kind: 'service-ended', effectiveFrom, drivingEventId: state.eventId }],
        };
      }
      // Multi-airline route, no explicit evidence the remaining operator set is known — never guess.
      return { status: 'verification-pending', pendingReason: { kind: 'no-current-direct-evidence' } };
    }

    if (state.kind === 'transition-boundary') {
      const effectiveFrom = state.effectiveFrom;
      const otherBasis = buildVerifiedDirectBasisExcluding(route, airlineSlug, nowIso);
      if (otherBasis.length > 0) {
        // Another airline's own explicit, current evidence proves the route
        // still operates direct — saying "we can't confirm this route's
        // direct service" would be false. The affected airline gets a
        // reverification-pending notice, never "ended".
        return {
          status: 'verified-direct',
          verifiedDirectBasis: nonEmpty(otherBasis),
          serviceNotices: [{ airlineSlug, kind: 'status-reverification-pending', effectiveFrom, drivingEventId: state.eventId }],
        };
      }
      // Sole operator, or no other airline has independent fresh evidence —
      // either way there is no remaining verified direct claim to fall
      // back on.
      return {
        status: 'verification-pending',
        pendingReason: { kind: 'transition-boundary-reached', drivingEventId: state.eventId, effectiveFrom, scope },
      };
    }

    if (state.kind === 'planned') {
      const effectiveFrom = state.effectiveFrom;
      if (isVerifiablySoleOperator(route, airlineSlug)) {
        // A withdrawal notice must not substitute for fresh current-service
        // evidence — the sole-operator structure identifies WHO the operator
        // is, but not that their direct service is currently verified.
        const hasFreshDirectEvidence =
          isRouteVerificationCurrentStrict(route, nowIso) || isAirlineVerificationCurrentStrict(route, airlineSlug, nowIso);
        if (hasFreshDirectEvidence) {
          return { status: 'withdrawal-announced', effectiveFrom, drivingEventId: state.eventId, scope, serviceNotices: [] };
        }
        return { status: 'verification-pending', pendingReason: { kind: 'no-current-direct-evidence' } };
      }
      const otherBasis = buildVerifiedDirectBasisExcluding(route, airlineSlug, nowIso);
      if (otherBasis.length > 0) {
        return {
          status: 'verified-direct',
          verifiedDirectBasis: nonEmpty(otherBasis),
          serviceNotices: [{ airlineSlug, kind: 'withdrawal-announced', effectiveFrom, drivingEventId: state.eventId }],
        };
      }
      return { status: 'verification-pending', pendingReason: { kind: 'no-current-direct-evidence' } };
    }
  }

  // No active plan, transition-boundary, or ended state on any service —
  // base current verification. Deliberately never 'connecting': a
  // ledger-managed route with no active change simply asserts whether its
  // direct service is currently verified.
  const basis = buildVerifiedDirectBasis(route, nowIso);
  if (route.isDirect && basis.length > 0) {
    return { status: 'verified-direct', verifiedDirectBasis: nonEmpty(basis), serviceNotices: [] };
  }
  return { status: 'verification-pending', pendingReason: { kind: 'no-current-direct-evidence' } };
}

// getEffectiveRoutePresentation() — the adapter every public surface calls
// instead of getRoutePresentation() directly — lives in
// lib/route-status-copy.ts, not here: it must route through that file's own
// getRouteStatusCopy() evidence validation so a RouteStatusResult carrying
// malformed/tampered evidence can never leak "direct" facts through the
// presentation layer merely because it never passed through the copy
// layer's stricter checks. See that file's header comment.
