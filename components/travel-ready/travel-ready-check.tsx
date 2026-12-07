'use client';

import { IndiaEntryGuidance } from '@/components/travel-ready/india-entry-guidance';
import { useState, useRef, FormEvent } from 'react';
import type { RefObject } from 'react';
import { ShieldCheck, ArrowUpRight, BellRing, CheckCircle2, AlertTriangle, HelpCircle } from 'lucide-react';
import { destinations, getDestinationBySlug } from '@/data/destinations';
import {
  evaluateTravelReadiness,
  TRAVEL_READY_SUPPORTED_COUNTRIES,
  type ExemptionDocument,
  type NicopPocValidity,
  type TravelReadyResult,
  type TravelReadyVerdict,
} from '@/lib/travel-ready-check';
import type { TravelReadySignal } from '@/lib/travel-intelligence-engine';
import { getRouteByAirportAndDestination } from '@/data/routes';
import { getCustomerTripComFlightHandoff, getTripComFlightLinkRel, SERVICE_ENDED_CTA_LABEL, getTripComSearchCtaLabel, getTripComFlightSearchNote } from '@/lib/booking-providers';
import { getBaggageAffiliateUrl, BAGGAGE_PROVIDER_REL } from '@/lib/baggage-affiliate-link';
import { AffiliateLinkDisclosure } from '@/components/ui/affiliate-link-disclosure';
import { TripComFlightDisclosure } from '@/components/ui/tripcom-flight-link';
import { isPublicTripComFlightUrl } from '@/lib/tripcom-public-flight-routes';
import { RouteWatchForm } from '@/components/route/route-watch-form';
import { TravelReadyDisclosure } from '@/components/travel-ready/travel-ready-disclosure';
import { track } from '@/lib/analytics';

/**
 * Travel Ready Check — answers "can I actually travel on these dates with
 * the documents I have?", the connected-but-different question to Book-By
 * Countdown's "when should I book?" (JETSTASH_PRINCIPLES.md §14.3). Feeds
 * its result into the Travel Intelligence Engine via `onResult`; on routes
 * where no engine badge exists yet, this card simply stands alone.
 *
 * Entirely client-side, no API call — nothing entered here is sent
 * anywhere or persisted (see lib/travel-ready-check.ts's own privacy note).
 */

const TONE_STYLES: Record<'critical' | 'caution' | 'ready' | 'neutral', string> = {
  critical: 'border-terracotta-300 bg-terracotta-50 text-terracotta-700',
  caution: 'border-brass/40 bg-brass-50 text-brass-700',
  ready: 'border-brass/40 bg-brass-50 text-brass-700',
  neutral: 'border-ink-200 bg-ink-50 text-ink-600',
};

const VERDICT_TONE: Record<TravelReadyVerdict, 'critical' | 'caution' | 'ready' | 'neutral'> = {
  'ready-to-continue': 'ready',
  'check-passport-validity': 'critical',
  'visa-or-entry-permission-needed': 'critical',
  'document-timing-may-affect-booking': 'caution',
  'official-confirmation-required': 'caution',
  'not-enough-information': 'neutral',
  'invalid-date-range': 'neutral',
  'invalid-departure-date': 'neutral',
  'invalid-arrival-date': 'neutral',
  'stay-length-unconfirmed': 'caution',
  'document-validity-not-confirmed': 'caution',
};

const CHECK_ICON: Record<'pass' | 'fail' | 'caution' | 'unknown', string> = {
  pass: 'text-brass-600',
  fail: 'text-terracotta-600',
  caution: 'text-terracotta-600',
  unknown: 'text-ink-400',
};

function formatShortDate(iso: string): string {
  return new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
}

interface TravelReadyCheckProps {
  defaultDestinationSlug?: string;
  /** Present when embedded on a route page — used to build a destination-specific booking link. */
  airportSlugForCta?: string;
  /**
   * Whether to render a Route Watch form inline when the traveller isn't
   * ready yet. Set false on route pages that already render their own
   * RouteWatchForm lower on the page, to avoid two sign-up forms on one
   * page. Defaults to true (for the standalone /travel-ready-check page).
   */
  showInlineRouteWatch?: boolean;
  onResult?: (signal: TravelReadySignal | null) => void;
  /**
   * Route-page PR E: render the check behind a native disclosure (components/travel-ready/travel-ready-disclosure.tsx) whose summary is
   * the check's own heading and scope line. Everything stays in the page and keeps its state while closed. Defaults to false, so the
   * standalone /travel-ready-check page is unchanged.
   */
  collapsible?: boolean;
}

const supportedDestinations = destinations.filter((d) => TRAVEL_READY_SUPPORTED_COUNTRIES.includes(d.country));

export function TravelReadyCheck({
  defaultDestinationSlug,
  airportSlugForCta,
  showInlineRouteWatch = true,
  onResult,
  collapsible = false,
}: TravelReadyCheckProps) {
  const [destinationSlug, setDestinationSlug] = useState(defaultDestinationSlug ?? '');
  const [isBritishPassport, setIsBritishPassport] = useState<'yes' | 'no' | ''>('');
  const [exemptionDocument, setExemptionDocument] = useState<ExemptionDocument>('none');
  // Pakistan NICOP/POC validity fix (13 Sept 2026, founder-approved):
  // '' (unanswered) is deliberately its own state, distinct from either
  // option — the required-field guard below must catch it, and
  // evaluateTravelReadiness() must never treat an unanswered validity
  // question as 'valid' if this were ever somehow bypassed.
  const [documentValidity, setDocumentValidity] = useState<NicopPocValidity | ''>('');
  const [departureDate, setDepartureDate] = useState('');
  // PR #230 final reference-event correction (5 September 2026): a real,
  // separately-collected arrival date — every arrival-anchored rule
  // (passport-validity buffer, stay-limit day count) now uses this
  // directly rather than a disclosed departureDate proxy, which could
  // still produce a false pass for any itinerary where arrival crosses
  // into a later calendar date than UK departure.
  const [arrivalDate, setArrivalDate] = useState('');
  const [returnDate, setReturnDate] = useState('');
  const [passportExpiryDate, setPassportExpiryDate] = useState('');
  const [result, setResult] = useState<TravelReadyResult | null>(null);
  // Real-user validation, Stage A (30 Aug 2026): handleSubmit used to return
  // silently whenever a required field's React state wasn't set — no
  // message, no focus, no visible sign anything was wrong. A tester who hit
  // this (most plausibly via the passport radios' small touch targets, see
  // the radio labels' className below) reported pressing the button and
  // "nothing visibly happened", repeatedly. This state makes that failure
  // impossible: the guard below always leaves a visible, human explanation
  // on screen.
  const [submissionError, setSubmissionError] = useState<string | null>(null);
  const startedRef = useRef(false);
  const destinationRef = useRef<HTMLSelectElement | null>(null);
  const passportYesRadioRef = useRef<HTMLInputElement | null>(null);
  const documentValidityYesRadioRef = useRef<HTMLInputElement | null>(null);
  const departureRef = useRef<HTMLInputElement | null>(null);
  const arrivalRef = useRef<HTMLInputElement | null>(null);
  const returnRef = useRef<HTMLInputElement | null>(null);
  const passportExpiryRef = useRef<HTMLInputElement | null>(null);

  const destination = destinationSlug ? getDestinationBySlug(destinationSlug) : undefined;
  const country = destination?.country;

  function markStarted() {
    if (startedRef.current) return;
    startedRef.current = true;
    track('travel_ready_check_started');
  }

  // Clears any stale "please complete" message the moment the visitor
  // touches a field again, rather than leaving it on screen after they've
  // already fixed the thing it was about.
  function clearSubmissionError() {
    if (submissionError) setSubmissionError(null);
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    // Ordered to match the form's own field order, so "the first missing
    // field" always means the first one the visitor would actually see.
    const requiredFields: { ok: boolean; ref: RefObject<HTMLElement | null> }[] = [
      { ok: Boolean(destinationSlug), ref: destinationRef },
      { ok: Boolean(isBritishPassport), ref: passportYesRadioRef },
      // Pakistan NICOP/POC validity fix (13 Sept 2026): only required once
      // NICOP/POC is actually selected — every other exemption choice (or
      // 'none') skips this question entirely, matching how the exemption
      // dropdown itself only appears for Pakistan/India/Bangladesh.
      { ok: exemptionDocument !== 'nicop-poc' || Boolean(documentValidity), ref: documentValidityYesRadioRef },
      { ok: Boolean(departureDate), ref: departureRef },
      { ok: Boolean(arrivalDate), ref: arrivalRef },
      { ok: Boolean(returnDate), ref: returnRef },
      { ok: Boolean(passportExpiryDate), ref: passportExpiryRef },
    ];
    const firstMissing = requiredFields.find((f) => !f.ok);
    if (firstMissing) {
      // Silent submission must be impossible: a visible, human explanation
      // always appears here — never a bare, unexplained no-op. Deliberately
      // doesn't say "error" or imply anything technical failed.
      setSubmissionError('Please complete all the questions above.');
      firstMissing.ref.current?.focus();
      firstMissing.ref.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }
    setSubmissionError(null);
    const outcome = evaluateTravelReadiness(
      {
        destinationSlug,
        isBritishPassport: isBritishPassport === 'yes',
        exemptionDocument,
        documentValidity: exemptionDocument === 'nicop-poc' && documentValidity ? documentValidity : undefined,
        departureDate,
        arrivalDate,
        returnDate,
        passportExpiryDate,
      },
      new Date()
    );
    setResult(outcome);
    onResult?.(outcome.engineSignal);
    track('travel_ready_check_completed', { destination: destinationSlug });
    track('travel_ready_check_verdict', { verdict: outcome.verdict, destination: destinationSlug });
  }

  function handleReset() {
    setResult(null);
    onResult?.(null);
  }

  // Fail-closed by construction: only ever set when embedded on a route page
  // (airportSlugForCta given) AND that exact route has a dashboard-verified
  // Trip.com link — the standalone /travel-ready-check page has no single
  // route to point at, so it gets no booking CTA rather than a generic one.
  //
  // Safe-handoff-policy parity fix (Commercial Funnel Fix, 12 Sept 2026):
  // this used to call the raw getTripComFlightHandoffUrl(), which has no
  // service-ended check at all — every other public surface (the route
  // page, DealCard, Book-By Countdown, NoFareFallback, tracked-fare-groups)
  // was migrated to the safety-gated resolver in d9842b4 (8 Sept 2026), but
  // this call-site was missed. That produced a genuine live contradiction:
  // this component rendered a working Trip.com CTA for a service-ended
  // route while the same page's Fare Signal, right above it, said the exact
  // partner link "is not currently verified for this route." Travel Ready
  // and the route page must use the SAME approved handoff policy — never a
  // second one here — so this now calls the identical
  // getCustomerTripComFlightHandoff() resolver every other surface uses, and reuses
  // its `kind` to pick the same non-nonstop-implying wording
  // (SERVICE_ENDED_CTA_LABEL) the route page and DealCard use for a
  // service-ended route with a verified connecting search available.
  const matchedRoute =
    airportSlugForCta && destinationSlug ? getRouteByAirportAndDestination(airportSlugForCta, destinationSlug) : undefined;
  const bookingHandoff = matchedRoute ? getCustomerTripComFlightHandoff(matchedRoute.slug, airportSlugForCta, destinationSlug) : null;
  const bookingUrl = bookingHandoff?.url ?? null;
  const bookingCtaLabel = bookingHandoff?.kind === 'service-ended-connecting' ? SERVICE_ENDED_CTA_LABEL : getTripComSearchCtaLabel(matchedRoute?.slug);

  // Independent of the readiness verdict/logic above — a static commercial
  // handoff, not a Travel Ready signal. Fail-closed: renders nothing at all
  // if lib/baggage-affiliate-link.ts has no configured URL.
  const baggageAffiliateUrl = getBaggageAffiliateUrl();

  // Inside a <summary> only phrasing content and a heading are allowed (HTML content model), so the eyebrow and the scope line are spans
  // there (with display set by class); the standalone page keeps its original div and p, so its markup is unchanged.
  const Eyebrow = collapsible ? 'span' : 'div';
  const Scope = collapsible ? 'span' : 'p';
  const heading = (
    <>
      <Eyebrow className="flex items-center gap-2.5">
        <ShieldCheck className="h-4.5 w-4.5 text-terracotta-600" strokeWidth={2} />
        <span className="text-xs font-semibold uppercase tracking-wide text-terracotta-600">Travel Ready Check</span>
      </Eyebrow>
      <h2 className="mt-3 max-w-2xl font-display text-2xl leading-snug text-ink-900 sm:text-[1.7rem]">
        Can you actually travel on these dates, with the documents you have?
      </h2>
      {/*
        Trust fix (10 Sept 2026, Astra bounded review): this subtext gave no
        scope boundary before a traveller starts relying on the result, even
        though the supported truth model (lib/travel-ready-check.ts,
        data/travel-ready-rules.ts) only covers British passport holders
        (plus NICOP/POC/OCI/NVR document holders) travelling to the 8
        supported destinations. Added "for British passport holders" so the
        boundary is visible up front, not just inside the form itself
        (which already asks the British-passport question). Wording only —
        no nationality/passport added, no rules-engine change.
      */}
      <Scope className={`${collapsible ? 'block ' : ''}mt-2 max-w-2xl text-sm text-ink-500`}>
        A private readiness check, not a price check — passport validity and visa guidance for British passport
        holders on your specific trip, sourced from official government pages.
      </Scope>
    </>
  );

  const body = (
    <>
      {!result ? (
        <form onSubmit={handleSubmit} className="mt-6 flex flex-col gap-4">
          <div>
            <label htmlFor="ready-destination" className="text-xs text-ink-400">Destination</label>
            <select
              id="ready-destination"
              ref={destinationRef}
              required
              value={destinationSlug}
              onChange={(e) => {
                markStarted();
                clearSubmissionError();
                setDestinationSlug(e.target.value);
                // A document exemption (e.g. NICOP) only makes sense for the
                // country it was selected for — never carry it over silently
                // when the destination changes.
                setExemptionDocument('none');
                // Pakistan NICOP/POC validity fix (13 Sept 2026): the
                // validity answer is meaningless once the exemption itself
                // is cleared — never carry a stale "expired" or "valid"
                // answer over to a different destination/document.
                setDocumentValidity('');
              }}
              className="mt-1.5 h-11 w-full rounded-sm border border-ink-200 bg-white px-3 text-base text-ink-900 sm:text-sm focus-visible:border-brass sm:max-w-sm"
            >
              <option value="">Select destination</option>
              {supportedDestinations.map((d) => (
                <option key={d.slug} value={d.slug}>{d.city}, {d.country}</option>
              ))}
            </select>
            <p className="mt-1.5 text-xs text-ink-400">
              Currently covers Pakistan, India, Bangladesh, Saudi Arabia, UAE, Qatar, Turkey and Morocco only —
              every other destination is marked as not yet covered rather than guessed.
            </p>
          </div>

          <fieldset>
            <legend className="text-xs text-ink-400">Are you travelling on a British passport?</legend>
            {/* Touch-target fix (real-user validation, Stage A, 30 Aug 2026):
                the radio itself is a native 13x13px control — comfortably
                below any real touch-target guideline. min-h-11 (44px, the
                same token this file already uses for every input/select/
                button) plus horizontal padding makes the WHOLE label the hit
                area, not just the visible circle, with -mx-2 keeping the
                text's own visual position unchanged. */}
            <div className="mt-1.5 flex gap-2">
              {(['yes', 'no'] as const).map((v) => (
                <label
                  key={v}
                  className="flex min-h-11 cursor-pointer items-center gap-2 rounded-sm px-2 -mx-2 text-sm text-ink-700"
                >
                  <input
                    type="radio"
                    name="british-passport"
                    ref={v === 'yes' ? passportYesRadioRef : undefined}
                    required
                    checked={isBritishPassport === v}
                    onChange={() => {
                      clearSubmissionError();
                      setIsBritishPassport(v);
                    }}
                  />
                  {v === 'yes' ? 'Yes' : 'No'}
                </label>
              ))}
            </div>
          </fieldset>

          {(country === 'Pakistan' || country === 'India' || country === 'Bangladesh') && (
            <div>
              <label htmlFor="ready-exemption" className="text-xs text-ink-400">Do you hold any of these documents for this trip?</label>
              <select
                id="ready-exemption"
                value={exemptionDocument}
                onChange={(e) => {
                  setExemptionDocument(e.target.value as ExemptionDocument);
                  // Pakistan NICOP/POC validity fix (13 Sept 2026): a
                  // validity answer from a previous NICOP/POC selection must
                  // never silently carry over to a different document
                  // choice (e.g. switching to "visa or permit" and back).
                  setDocumentValidity('');
                }}
                className="mt-1.5 h-11 w-full rounded-sm border border-ink-200 bg-white px-3 text-base text-ink-900 sm:text-sm focus-visible:border-brass sm:max-w-sm"
              >
                <option value="none">None of these</option>
                {country === 'Pakistan' && <option value="nicop-poc">NICOP or Pakistan Origin Card (POC)</option>}
                {country === 'India' && <option value="oci">Valid OCI or e-OCI (Overseas Citizen of India)</option>}
                {country === 'Bangladesh' && <option value="nvr">NVR endorsement (No Visa Required) in my British passport</option>}
                <option value="visa-or-permit">I already hold a visa or entry permit for this trip</option>
              </select>
            </div>
          )}

          {/* Pakistan NICOP/POC validity fix (13 Sept 2026, founder-approved,
              following a real MAN-ISB micro-seed reproduction audit and a
              dedicated official-source reconciliation). Only appears once
              NICOP/POC is actually selected — an expired, lost or
              currently-renewing document is NOT treated the same as a
              valid one (see evaluateTravelReadiness()'s own doc comment),
              so this can't be silently skipped or defaulted. */}
          {exemptionDocument === 'nicop-poc' && (
            <fieldset>
              <legend className="text-xs text-ink-400">Is your NICOP or POC currently valid?</legend>
              <div className="mt-1.5 flex flex-col gap-1 sm:flex-row sm:gap-2">
                {(
                  [
                    { value: 'valid', label: 'Yes, it is valid' },
                    { value: 'expired-lost-renewing', label: 'No, it is expired, lost or being renewed' },
                  ] as const
                ).map((option) => (
                  <label
                    key={option.value}
                    className="flex min-h-11 cursor-pointer items-center gap-2 rounded-sm px-2 -mx-2 text-sm text-ink-700"
                  >
                    <input
                      type="radio"
                      name="document-validity"
                      ref={option.value === 'valid' ? documentValidityYesRadioRef : undefined}
                      required
                      checked={documentValidity === option.value}
                      onChange={() => {
                        clearSubmissionError();
                        setDocumentValidity(option.value);
                      }}
                    />
                    {option.label}
                  </label>
                ))}
              </div>
            </fieldset>
          )}
          {country && country !== 'Pakistan' && country !== 'India' && country !== 'Bangladesh' && (
            <div>
              <label htmlFor="ready-exemption-generic" className="text-xs text-ink-400">Do you already hold a visa or entry permit for this trip?</label>
              <select
                id="ready-exemption-generic"
                value={exemptionDocument}
                onChange={(e) => setExemptionDocument(e.target.value as ExemptionDocument)}
                className="mt-1.5 h-11 w-full rounded-sm border border-ink-200 bg-white px-3 text-base text-ink-900 sm:text-sm focus-visible:border-brass sm:max-w-sm"
              >
                <option value="none">No, not yet</option>
                <option value="visa-or-permit">Yes, I already hold one</option>
              </select>
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <div>
              <label htmlFor="ready-departure" className="text-xs text-ink-400">Departure date</label>
              <input
                id="ready-departure"
                ref={departureRef}
                type="date"
                required
                value={departureDate}
                onChange={(e) => {
                  clearSubmissionError();
                  setDepartureDate(e.target.value);
                }}
                className="mt-1.5 h-11 w-full rounded-sm border border-ink-200 px-3 text-base text-ink-900 sm:text-sm focus-visible:border-brass"
              />
            </div>
            <div>
              <label htmlFor="ready-arrival" className="text-xs text-ink-400">Arrival date in destination</label>
              <input
                id="ready-arrival"
                ref={arrivalRef}
                type="date"
                required
                value={arrivalDate}
                onChange={(e) => {
                  clearSubmissionError();
                  setArrivalDate(e.target.value);
                }}
                className="mt-1.5 h-11 w-full rounded-sm border border-ink-200 px-3 text-base text-ink-900 sm:text-sm focus-visible:border-brass"
              />
              <p className="mt-1.5 text-xs text-ink-400">
                The date you land, not your UK departure date — some passport and stay rules are measured from
                arrival, and a long-haul or connecting flight can land a day later than it takes off.
              </p>
            </div>
            <div>
              <label htmlFor="ready-return" className="text-xs text-ink-400">Return date</label>
              <input
                id="ready-return"
                ref={returnRef}
                type="date"
                required
                value={returnDate}
                onChange={(e) => {
                  clearSubmissionError();
                  setReturnDate(e.target.value);
                }}
                className="mt-1.5 h-11 w-full rounded-sm border border-ink-200 px-3 text-base text-ink-900 sm:text-sm focus-visible:border-brass"
              />
            </div>
            <div>
              <label htmlFor="ready-passport-expiry" className="text-xs text-ink-400">Passport expiry date</label>
              <input
                id="ready-passport-expiry"
                ref={passportExpiryRef}
                type="date"
                required
                value={passportExpiryDate}
                onChange={(e) => {
                  clearSubmissionError();
                  setPassportExpiryDate(e.target.value);
                }}
                className="mt-1.5 h-11 w-full rounded-sm border border-ink-200 px-3 text-base text-ink-900 sm:text-sm focus-visible:border-brass"
              />
            </div>
          </div>

          {submissionError && (
            <p role="alert" className="flex items-center gap-1.5 text-sm font-medium text-terracotta-600">
              <AlertTriangle className="h-4 w-4 shrink-0" strokeWidth={2} />
              {submissionError}
            </p>
          )}
          <div>
            <button
              type="submit"
              data-analytics="ready-check-submit"
              className="inline-flex h-12 items-center justify-center gap-1.5 rounded-sm bg-ink-900 px-6 text-sm font-semibold text-sand-50 transition-all hover:bg-brass-700 active:scale-[0.985]"
            >
              Check my travel readiness
            </button>
          </div>
          <p className="text-xs text-ink-400">
            We don&apos;t ask for or store passport numbers, dates of birth, or any other document details — only
            what&apos;s above, checked in your browser and never saved.
          </p>
        </form>
      ) : (
        <div
          className="mt-6"
          role="status"
          aria-live="polite"
          data-analytics={`ready-check-verdict-${result.verdict}`}
        >
          <div className="flex flex-wrap items-center gap-2.5">
            <span
              className={`inline-flex items-center rounded-full border px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wide ${TONE_STYLES[VERDICT_TONE[result.verdict]]}`}
            >
              {result.verdict === 'ready-to-continue' && <CheckCircle2 className="mr-1 h-3.5 w-3.5" />}
              {(result.verdict === 'check-passport-validity' || result.verdict === 'visa-or-entry-permission-needed') && (
                <AlertTriangle className="mr-1 h-3.5 w-3.5" />
              )}
              {(result.verdict === 'official-confirmation-required' ||
                result.verdict === 'not-enough-information' ||
                result.verdict === 'invalid-date-range' ||
                result.verdict === 'invalid-departure-date' ||
                result.verdict === 'invalid-arrival-date' ||
                result.verdict === 'stay-length-unconfirmed' ||
                result.verdict === 'document-validity-not-confirmed') && <HelpCircle className="mr-1 h-3.5 w-3.5" />}
              {result.verdict.replace(/-/g, ' ')}
            </span>
          </div>

          <h3 className="mt-3 max-w-2xl font-display text-xl leading-snug text-ink-900">{result.headline}</h3>

          {result.checks.length > 0 && (
            <ul className="mt-5 flex flex-col gap-3">
              {result.checks.map((check) => (
                <li key={check.id} className="rounded-sm border border-ink-100 bg-sand-50 px-4 py-3">
                  <div className="flex items-center gap-2">
                    <span className={`h-1.5 w-1.5 rounded-full ${CHECK_ICON[check.status].replace('text-', 'bg-')}`} />
                    <span className="text-sm font-semibold text-ink-900">{check.label}</span>
                  </div>
                  <p className="mt-1 text-sm leading-relaxed text-ink-600">{check.detail}</p>
                  {check.officialSource && (
                    <p className="mt-1.5 text-xs text-ink-400">
                      <a
                        href={check.officialSource.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        data-analytics="ready-check-source-click"
                        onClick={() => track('ready_check_source_click', { source: check.officialSource!.title })}
                        className="underline underline-offset-2 hover:text-terracotta-600"
                      >
                        {check.officialSource.title}
                      </a>
                      {check.lastVerifiedDate && ` — verified ${formatShortDate(check.lastVerifiedDate)}`}
                      {check.reviewDueDate && ` — review due ${formatShortDate(check.reviewDueDate)}`}
                      {check.stale && ' (due for re-verification)'}
                    </p>
                  )}
                  {check.additionalSources?.map((source) => (
                    <p key={source.url} className="mt-1 text-xs text-ink-400">
                      <a
                        href={source.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        data-analytics="ready-check-source-click"
                        onClick={() => track('ready_check_source_click', { source: source.title })}
                        className="underline underline-offset-2 hover:text-terracotta-600"
                      >
                        {source.title}
                      </a>
                    </p>
                  ))}
                </li>
              ))}
            </ul>
          )}

          <p className="mt-4 text-sm font-medium text-ink-800">{result.nextAction}</p>
          {country === 'India' && <IndiaEntryGuidance showVisaApplication />}

          <div className="mt-6 flex flex-wrap items-center gap-3">
            {result.verdict === 'ready-to-continue' ? (
              bookingUrl ? (
                <div className="flex flex-col gap-2">
                  <a
                    href={bookingUrl}
                    target="_blank"
                    rel={getTripComFlightLinkRel(bookingUrl)}
                    data-analytics="ready-check-book-cta"
                    onClick={isPublicTripComFlightUrl(bookingUrl) ? undefined : () => track('ready_check_book_cta_click', { destination: destinationSlug })}
                    className="inline-flex h-12 items-center justify-center gap-1.5 rounded-sm bg-brass px-6 text-sm font-semibold text-ink-900 transition-all hover:bg-brass-400 hover:shadow-brass-glow active:scale-[0.985]"
                  >
                    {bookingCtaLabel}
                    <ArrowUpRight className="h-4 w-4" strokeWidth={2.25} />
                  </a>
                  <TripComFlightDisclosure href={bookingUrl} className="text-ink-400" />
                  <p className="text-xs text-ink-400">{getTripComFlightSearchNote(bookingUrl, false)}</p>
                </div>
              ) : (
                // Fail-closed, deliberately understated — no CTA, no generic Trip.com link.
                <p className="text-sm text-ink-400">Direct flight comparison is not available for this airport yet.</p>
              )
            ) : showInlineRouteWatch ? null : (
              <a
                href="#route-watch"
                data-analytics="ready-check-watch"
                onClick={() => track('ready_check_watch_click', { destination: destinationSlug, verdict: result.verdict })}
                className="inline-flex h-12 items-center justify-center gap-1.5 rounded-sm bg-ink-900 px-6 text-sm font-semibold text-sand-50 transition-all hover:bg-brass-700 active:scale-[0.985]"
              >
                <BellRing className="h-4 w-4" strokeWidth={2.25} />
                Watch this route
              </a>
            )}
            <button
              type="button"
              onClick={handleReset}
              className="inline-flex items-center gap-1.5 text-sm font-semibold text-ink-900 underline decoration-ink-300 underline-offset-4 transition-colors hover:text-brass-600 hover:decoration-brass-600"
            >
              Check different dates
            </button>
          </div>

          {result.verdict !== 'ready-to-continue' && showInlineRouteWatch && (
            <div className="mt-6">
              <RouteWatchForm defaultDestinationSlug={destinationSlug} defaultIntent="document-timing" />
            </div>
          )}

          <p className="mt-5 text-xs text-ink-400">{result.disclaimer}</p>
        </div>
      )}

      {baggageAffiliateUrl && (
        <div className="mt-6 border-t border-ink-100 pt-4">
          <p className="text-sm text-ink-600">
            Need luggage for your trip?{' '}
            <a
              href={baggageAffiliateUrl}
              target="_blank"
              rel={BAGGAGE_PROVIDER_REL}
              data-analytics="ready-check-baggage-cta"
              onClick={() => track('ready_check_baggage_cta_click')}
              className="font-semibold text-terracotta-600 underline underline-offset-2 hover:text-terracotta-700"
            >
              Shop suitcases &amp; luggage
              <ArrowUpRight className="ml-0.5 inline h-3.5 w-3.5" strokeWidth={2.25} />
            </a>
          </p>
          <AffiliateLinkDisclosure providerName="Travel Luggage & Cabin Bags" className="mt-1 text-ink-400" />
        </div>
      )}
    </>
  );

  return (
    <section
      aria-label="Travel Ready Check"
      className="rounded-md border border-ink-100 bg-white p-6 shadow-card sm:p-8"
    >
      {collapsible ? (
        <TravelReadyDisclosure summary={heading}>{body}</TravelReadyDisclosure>
      ) : (
        <>
          {heading}
          {body}
        </>
      )}
    </section>
  );
}
