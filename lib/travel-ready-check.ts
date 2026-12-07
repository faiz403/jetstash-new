import { getDestinationBySlug } from '@/data/destinations';
import {
  getRule,
  isRuleStale,
  type TravelReadyNationalityScope,
  type TravelReadyRule,
  type TravelReadyValidityRequirement,
} from '@/data/travel-ready-rules';
import type { TravelReadySignal } from '@/lib/travel-intelligence-engine';

/**
 * Travel Ready Check's decision engine — answers "can I actually travel on
 * these dates with the documents I have?", the connected-but-different
 * question to Book-By Countdown's "when should I book?" (JETSTASH_PRINCIPLES.md
 * §14.2, §14.3). Pure function of (input, now), same style as
 * lib/booking-intelligence.ts: nothing here is a class, nothing has side
 * effects, nothing is stored — see the privacy note on
 * `TravelReadyCheckInput` below.
 *
 * One verdict from an ordered decision tree, never a blended score (§9,
 * §14.2's "worst true signal wins"). Every check that was actually
 * evaluated stays individually visible in `checks`, regardless of which one
 * decided the top-line verdict.
 */

/** The only destinations this ships supporting in V1 — see data/travel-ready-rules.ts for why. */
export const TRAVEL_READY_SUPPORTED_COUNTRIES: readonly string[] = [
  'Pakistan',
  'India',
  'Bangladesh',
  'Saudi Arabia',
  'United Arab Emirates',
  'Qatar',
  'Turkey',
  'Morocco',
];

export type TravelReadyVerdict =
  | 'ready-to-continue'
  | 'check-passport-validity'
  | 'visa-or-entry-permission-needed'
  | 'document-timing-may-affect-booking'
  | 'official-confirmation-required'
  | 'not-enough-information'
  /** Return date is before the departure date — an input error, not a travel-readiness judgement. Never reaches the rule engine. */
  | 'invalid-date-range'
  /** Departure date is in the past relative to `now` — an input error, not a travel-readiness judgement. Never reaches the rule engine. */
  | 'invalid-departure-date'
  /**
   * Arrival date falls outside the departure/return window — an input
   * error, not a travel-readiness judgement. Never reaches the rule engine.
   * PR #230 final reference-event correction, 5 September 2026.
   */
  | 'invalid-arrival-date'
  /**
   * The entered trip is within a rolling-window stay limit's stated maximum
   * on its own (e.g. under Turkey/UAE's 90-day figure), but JetStash doesn't
   * collect the traveller's other visits within that window, so full
   * compliance with the rolling window can't be confirmed from this trip
   * alone — a distinct state from `ready-to-continue`, never collapsed into
   * it (Trust Integrity fix, 5 September 2026). See `evaluateStayLimit()`.
   */
  | 'stay-length-unconfirmed'
  /**
   * Pakistan NICOP/POC validity fix (13 Sept 2026, founder-approved,
   * following a real MAN-ISB micro-seed reproduction audit and a dedicated
   * official-source reconciliation): the traveller told us they hold NICOP
   * or POC but that it is expired, lost or being renewed. Deliberately
   * never collapsed into `ready-to-continue` — an expired document's real
   * position (a NADRA renewal slip, or a 72-hour-only landing permit per
   * FIA's own published procedure) is materially different from a valid
   * document's unrestricted visa-free entry, and must never be presented as
   * a JetStash readiness pass. Distinct from `official-confirmation-required`
   * too: that verdict means one of JetStash's OWN rules has aged past its
   * review date; this one means the TRAVELLER told us their own document's
   * status is itself unconfirmed — a different reason for the same
   * "check before booking" caution, so it gets its own honest copy rather
   * than reusing mismatched text.
   */
  | 'document-validity-not-confirmed';

/** What the traveller told us they already hold, if anything. */
export type ExemptionDocument = 'nicop-poc' | 'oci' | 'nvr' | 'visa-or-permit' | 'none';

/**
 * Pakistan NICOP/POC validity fix (13 Sept 2026, founder-approved): only
 * meaningful when `exemptionDocument === 'nicop-poc'` — every other document
 * type leaves this `undefined`. Deliberately has no third "not sure" option:
 * the traveller either confirms the document is currently valid, or tells us
 * it isn't (expired, lost, or a renewal is already in progress) — either way
 * unanswered must never be silently treated as 'valid', see
 * evaluateTravelReadiness()'s own handling below.
 */
export type NicopPocValidity = 'valid' | 'expired-lost-renewing';

/**
 * Every field here is either a plain enum/boolean or a date — deliberately
 * nothing that identifies a specific document (no passport number, no date
 * of birth). Nothing in this module persists this input anywhere; it lives
 * only in the calling component's local state.
 */
export interface TravelReadyCheckInput {
  destinationSlug: string;
  isBritishPassport: boolean;
  exemptionDocument: ExemptionDocument;
  /**
   * Pakistan NICOP/POC validity fix (13 Sept 2026): required and meaningful
   * only when `exemptionDocument === 'nicop-poc'`. `undefined` is treated
   * exactly like 'expired-lost-renewing' by the engine (fail-closed — never
   * assumed valid) — this only matters if evaluateTravelReadiness() is ever
   * called without going through the form's own required-field guard.
   */
  documentValidity?: NicopPocValidity;
  /** ISO date. UK departure. */
  departureDate: string;
  /**
   * ISO date. The traveller's actual arrival date in the destination —
   * genuinely distinct from `departureDate` for any itinerary where arrival
   * crosses into a later calendar date (PR #230 final reference-event
   * correction, 5 September 2026: a disclosed departure-date proxy was not
   * sufficient — every arrival-anchored passport-validity and stay-limit
   * rule now uses this field directly, never a substitute).
   */
  arrivalDate: string;
  /** ISO date. */
  returnDate: string;
  /** ISO date. */
  passportExpiryDate: string;
}

export interface TravelReadyCheckItem {
  id: 'passport-validity' | 'visa-requirement';
  label: string;
  status: 'pass' | 'fail' | 'caution' | 'unknown';
  detail: string;
  officialSource?: { title: string; url: string };
  /** The rule's own additionalOfficialSources, for parts the primary source doesn't cover. */
  additionalSources?: { title: string; url: string }[];
  lastVerifiedDate?: string;
  /** The rule's own reviewDueDate, unmodified — never a newly invented interval. */
  reviewDueDate?: string;
  stale?: boolean;
}

export interface TravelReadyResult {
  verdict: TravelReadyVerdict;
  headline: string;
  checks: TravelReadyCheckItem[];
  nextAction: string;
  disclaimer: string;
  /** What (if anything) this feeds into the Travel Intelligence Engine. */
  engineSignal: TravelReadySignal | null;
}

const DISCLAIMER =
  'Guidance based on official sources checked on the date shown for each item, not a legal guarantee of entry — always confirm directly with the official source before booking a non-refundable fare.';

const DAY_MS = 86_400_000;
function toUtcNoon(iso: string): number {
  return new Date(`${iso}T12:00:00Z`).getTime();
}
function daysBetweenIso(fromIso: string, toIso: string): number {
  return Math.round((toUtcNoon(toIso) - toUtcNoon(fromIso)) / DAY_MS);
}

/**
 * Calendar/reference-event audit (5 September 2026). Adds a whole number of
 * exact calendar days to an ISO date — a pure, unambiguous operation (no
 * month-length or leap-year clamping needed), used for `validityRequirement`
 * entries an official source states as an exact day count (Turkey's 150
 * days), never as a stand-in for an unconverted month figure.
 */
function addCalendarDays(iso: string, days: number): string {
  return new Date(toUtcNoon(iso) + days * DAY_MS).toISOString().slice(0, 10);
}

/**
 * Adds a whole number of calendar months to an ISO date, using explicit,
 * deterministic date-library-style semantics rather than JS's native
 * `Date.setMonth()` (which silently rolls over into the wrong month for a
 * day that doesn't exist in the target month — e.g. naively adding 1 month
 * to 31 January rolls into March, not February). This clamps to the last
 * real day of the target month instead: 31 January + 1 month = 28 February
 * (or 29 in a leap year), never 3 March. This is the standard civil/legal
 * calendar-month convention and the one used throughout this audit's
 * boundary tests.
 */
function addCalendarMonths(iso: string, months: number): string {
  const [year, month, day] = iso.split('-').map(Number);
  const totalMonths = (month - 1) + months;
  const targetYear = year + Math.floor(totalMonths / 12);
  const targetMonthIndex = ((totalMonths % 12) + 12) % 12; // 0-11, always positive
  const daysInTargetMonth = new Date(Date.UTC(targetYear, targetMonthIndex + 1, 0)).getUTCDate();
  const targetDay = Math.min(day, daysInTargetMonth);
  return `${targetYear}-${String(targetMonthIndex + 1).padStart(2, '0')}-${String(targetDay).padStart(2, '0')}`;
}

/**
 * The exact ISO date a passport-validity `validityRequirement` requires the
 * expiry date to be on or after. PR #230 final reference-event correction
 * (5 September 2026): a disclosed departureDate proxy was not sufficient —
 * a traveller whose real destination arrival lands on a later calendar date
 * than UK departure could still see a false pass on an arrival-anchored
 * rule. Every `'arrival'` rule now uses the traveller's real `arrivalDate`
 * directly. `'departure-conservative-proxy'` rules (Pakistan, Bangladesh)
 * deliberately still use `departureDate` — see
 * `TravelReadyValidityRequirement`'s own doc comment for the proof this
 * can never produce a false positive for those two specifically.
 */
function requiredExpiryThreshold(requirement: TravelReadyValidityRequirement, input: TravelReadyCheckInput): string {
  const referenceDateIso = requirement.referenceEvent === 'arrival' ? input.arrivalDate : input.departureDate;
  return requirement.unit === 'calendar-months'
    ? addCalendarMonths(referenceDateIso, requirement.value)
    : addCalendarDays(referenceDateIso, requirement.value);
}

/**
 * Shown only on the two `'departure-conservative-proxy'` rules (Pakistan,
 * Bangladesh) — the six `'arrival'` rules now use the traveller's real
 * arrivalDate directly and need no caveat at all.
 */
const CONSERVATIVE_PROXY_CAVEAT =
  "This rule's official reference date (your visa application or issue date) must fall on or before your departure date, since the visa has to be arranged in advance — JetStash deliberately uses your later departure date here instead, which can only make this check stricter than the true rule, never more lenient.";

/**
 * Days actually present in the destination for stay-limit purposes:
 * arrival date to return date, inclusive of both endpoints. PR #230 final
 * reference-event correction (5 September 2026): previously measured from
 * UK departure, which doesn't match any stay-limit rule's own wording
 * (UAE's own source: the 90-day allowance "will begin from the date of
 * first entry") and could reject a genuinely compliant trip by counting UK-
 * to-destination travel time as days present. Now starts from the
 * traveller's real destination arrival. No official source we hold
 * specifies exact entry/exit-day counting convention beyond "begins from
 * entry", so inclusive-of-both-endpoints remains JetStash's own documented,
 * conservative assumption for the day count itself — see
 * `STAY_LIMIT_COUNTING_CAVEAT` below.
 */
function tripLengthDaysInclusive(arrivalIso: string, returnIso: string): number {
  return daysBetweenIso(arrivalIso, returnIso) + 1;
}

/**
 * Evaluates a visa-requirement rule's own `stayLimit` (only set on rules
 * that grant visa-free/on-arrival entry up to a stated stay length — UAE,
 * Qatar, Turkey, Morocco as of this fix) against the traveller's entered
 * dates. Returns `null` when the rule has no stay limit, or when the trip is
 * safely within a simple (non-rolling-window) limit.
 *
 * A rolling-window rule (`windowDays` set, e.g. "90 days in any 180-day
 * period") is deliberately never simplified to "this trip alone is under
 * the limit, therefore pass" — a single itinerary cannot prove compliance
 * with a window that depends on the traveller's other visits within it,
 * which JetStash does not collect. `'window-unconfirmed'` is the honest
 * result for that case; only a trip that exceeds `maxDays` outright (which
 * by definition also breaches any rolling window built on top of it) is a
 * definite `'exceeds'`.
 */
function evaluateStayLimit(
  visaRule: TravelReadyRule,
  input: TravelReadyCheckInput
): { status: 'exceeds' | 'window-unconfirmed'; tripLengthDays: number } | null {
  if (!visaRule.stayLimit) return null;
  const tripLengthDays = tripLengthDaysInclusive(input.arrivalDate, input.returnDate);
  if (tripLengthDays > visaRule.stayLimit.maxDays) return { status: 'exceeds', tripLengthDays };
  if (visaRule.stayLimit.windowDays) return { status: 'window-unconfirmed', tripLengthDays };
  return null;
}

/**
 * Founder correction (5 September 2026, PR #228 boundary check): re-checked
 * GOV.UK's own live pages for UAE, Qatar, Turkey and Morocco specifically
 * for an explicit day-counting rule — none states one. JetStash must not
 * pretend to know the precise legal boundary, so every stay-limit-driven
 * result says plainly how *we* counted the days, rather than presenting
 * `tripLengthDaysInclusive`'s figure as if it were an official count.
 */
const STAY_LIMIT_COUNTING_CAVEAT =
  "JetStash counts both your departure and return dates as full days present — the official source doesn't publish an exact day-counting rule, so treat this as a careful estimate and check your exact dates against the source below if you're close to the limit.";

/**
 * JetStash's own conservative planning buffer, used only when a destination's
 * official visa process publishes no guaranteed processing time (Pakistan,
 * Saudi Arabia) — explicitly presented in copy as our general advice, never
 * as an official rule, to avoid the fabricated-precision mistake §9 exists
 * to prevent.
 */
const GENERIC_DOCUMENT_SAFETY_DAYS = 42;

function notEnoughInformation(reason: string): TravelReadyResult {
  return {
    verdict: 'not-enough-information',
    headline: reason,
    checks: [],
    nextAction: 'Check official government guidance directly for your specific nationality and destination.',
    disclaimer: DISCLAIMER,
    engineSignal: null,
  };
}

/**
 * Founder correction: an invalid date entry (return before departure, or a
 * departure date already in the past) must produce its own specific
 * validation verdict and must NEVER reach the passport/visa rule engine
 * below — "a definite result" or "a non-empty headline" alone isn't
 * sufficient; the wording must name the actual problem.
 */
function invalidDateResult(verdict: 'invalid-date-range' | 'invalid-departure-date' | 'invalid-arrival-date', headline: string, nextAction: string): TravelReadyResult {
  return {
    verdict,
    headline,
    checks: [],
    nextAction,
    disclaimer: DISCLAIMER,
    engineSignal: null,
  };
}

export function evaluateTravelReadiness(input: TravelReadyCheckInput, now: Date): TravelReadyResult {
  const destination = getDestinationBySlug(input.destinationSlug);
  if (!destination) return notEnoughInformation('We don’t recognise that destination.');

  const country = destination.country;
  if (!TRAVEL_READY_SUPPORTED_COUNTRIES.includes(country)) {
    return notEnoughInformation(
      `Travel Ready Check doesn’t cover ${country} yet — we’d rather say that plainly than guess.`
    );
  }

  const nowIso = now.toISOString().slice(0, 10);

  // ── Date validation — gates the rule engine entirely, never blended with
  // a passport/visa judgement ─────────────────────────────────────────────
  if (input.departureDate && input.returnDate && input.returnDate < input.departureDate) {
    return invalidDateResult(
      'invalid-date-range',
      'Your return date is before your departure date — check your dates before continuing.',
      'Re-enter your departure and return dates so the return date falls on or after the departure date, then check again.'
    );
  }
  if (input.departureDate && input.departureDate < nowIso) {
    return invalidDateResult(
      'invalid-departure-date',
      'Your departure date is in the past — check your dates before continuing.',
      'Re-enter a departure date that hasn’t already passed, then check again.'
    );
  }
  // PR #230 final reference-event correction, 5 September 2026: arrival is
  // now a real, separately-collected date, not derived from departure — it
  // must sit inside the departure/return window or every downstream
  // arrival-anchored calculation would be meaningless.
  if (input.arrivalDate && input.departureDate && input.arrivalDate < input.departureDate) {
    return invalidDateResult(
      'invalid-arrival-date',
      'Your arrival date is before your departure date — check your dates before continuing.',
      'Re-enter your arrival date so it falls on or after your departure date, then check again.'
    );
  }
  if (input.arrivalDate && input.returnDate && input.arrivalDate > input.returnDate) {
    return invalidDateResult(
      'invalid-arrival-date',
      'Your arrival date is after your return date — check your dates before continuing.',
      'Re-enter your arrival date so it falls on or before your return date, then check again.'
    );
  }

  const exemptionScope: TravelReadyNationalityScope | null =
    input.exemptionDocument === 'nicop-poc'
      ? 'nicop-poc-holder'
      : input.exemptionDocument === 'oci'
        ? 'oci-holder'
        : input.exemptionDocument === 'nvr'
          ? 'nvr-holder'
          : null;
  // A stale-state exemptionDocument left over from a previous destination
  // (e.g. NICOP still selected after switching from Pakistan to India) must
  // not silently grant an exemption that doesn't exist for this country —
  // only trust it once a real rule confirms it applies here.
  const exemptionRule = exemptionScope ? getRule(country, exemptionScope, 'document-exemption') : undefined;

  if (!input.isBritishPassport) {
    if (!exemptionRule) {
      return notEnoughInformation(
        'Travel Ready Check currently supports British passport holders, plus NICOP/POC document holders for Pakistan, OCI document holders for India, and NVR document holders for Bangladesh. We don’t yet have verified guidance for other passports.'
      );
    }
    // Trust Integrity fix, 5 September 2026: a real exemption document alone
    // is not enough to proceed. Every exemption rule we hold verified
    // evidence for (NICOP/POC, OCI, NVR) is itself framed by its own
    // official source as a British-passport-holder mechanism — see each
    // rule's own `requirement`/`caveat` text in data/travel-ready-rules.ts
    // ("used together with your valid British passport", "an endorsement IN
    // YOUR BRITISH PASSPORT"). None of that establishes anything about a
    // traveller who has told us their passport isn't British. Previously
    // this fell through and applied the British-passport passport-validity
    // rule anyway, producing a confirmed "READY TO CONTINUE" while showing
    // British-passport-specific guidance to a traveller who said they don't
    // hold one. This must fail closed instead: no British-passport guidance
    // leaks in, no "ready", no guess at the traveller's actual nationality.
    return {
      verdict: 'not-enough-information',
      headline: `JetStash can't confirm passport or entry requirements for your document combination — our verified guidance for this document is specifically for British passport holders.`,
      checks: [
        {
          id: 'visa-requirement',
          label: 'Document exemption',
          status: 'unknown',
          detail: `${exemptionRule.requirement} This exemption is specifically framed for a British passport holder. You've told us your passport isn't British, so JetStash can't confirm this exemption — or your passport's own entry requirements — apply to you. Check official guidance for your specific passport's nationality before booking.`,
          officialSource: exemptionRule.officialSource,
          additionalSources: exemptionRule.additionalOfficialSources,
          lastVerifiedDate: exemptionRule.lastVerifiedDate,
          reviewDueDate: exemptionRule.reviewDueDate,
        },
      ],
      nextAction: 'Check official government guidance directly for your specific passport nationality and destination — JetStash only holds verified rules for British passport holders.',
      disclaimer: DISCLAIMER,
      engineSignal: null,
    };
  }

  const checks: TravelReadyCheckItem[] = [];

  // ── 1. Passport validity ────────────────────────────────────────────────
  const passportRule = getRule(country, 'british-passport', 'passport-validity');
  let passportOutcome: 'pass' | 'fail' | 'stale' | 'unknown' = 'unknown';

  if (!passportRule) {
    checks.push({
      id: 'passport-validity',
      label: 'Passport validity',
      status: 'unknown',
      detail: 'No passport-validity rule is recorded for this destination — official confirmation required.',
    });
  } else if (isRuleStale(passportRule, nowIso)) {
    passportOutcome = 'stale';
    checks.push({
      id: 'passport-validity',
      label: 'Passport validity',
      status: 'unknown',
      detail: 'This rule is due for re-verification — official confirmation required rather than relying on our last check.',
      officialSource: passportRule.officialSource,
      lastVerifiedDate: passportRule.lastVerifiedDate,
      reviewDueDate: passportRule.reviewDueDate,
      stale: true,
    });
  } else {
    // PR #230 final reference-event correction (5 September 2026): the
    // passport must not expire on or before the return date, AND must meet
    // the rule's own calendar-based buffer measured from the real
    // reference event (arrivalDate for 'arrival' rules — no longer a
    // disclosed departureDate proxy; departureDate remains a genuinely
    // safe, provably-conservative proxy only for the two
    // 'departure-conservative-proxy' rules). These are independent checks:
    // a long trip can exceed a short buffer window while still returning
    // before expiry, or vice versa.
    const expiresDuringTrip = input.passportExpiryDate <= input.returnDate;
    const requiredExpiry = passportRule.validityRequirement
      ? requiredExpiryThreshold(passportRule.validityRequirement, input)
      : null;
    const meetsBuffer = requiredExpiry === null || input.passportExpiryDate >= requiredExpiry;
    const pass = !expiresDuringTrip && meetsBuffer;
    passportOutcome = pass ? 'pass' : 'fail';
    const referenceCaveat =
      passportRule.validityRequirement?.referenceEvent === 'departure-conservative-proxy'
        ? ` ${CONSERVATIVE_PROXY_CAVEAT}`
        : '';
    checks.push({
      id: 'passport-validity',
      label: 'Passport validity',
      status: pass ? 'pass' : 'fail',
      detail: pass
        ? `${passportRule.requirement} Your entered expiry date appears to satisfy this.${referenceCaveat}`
        : `${passportRule.requirement} Your entered expiry date does not appear to satisfy this — check before booking.${referenceCaveat}`,
      officialSource: passportRule.officialSource,
      lastVerifiedDate: passportRule.lastVerifiedDate,
      reviewDueDate: passportRule.reviewDueDate,
    });
  }

  // ── 2. Visa / entry permission, or a held exemption document ────────────
  // 'stay-limit-caution' is distinct from the generic 'caution' below (which
  // means "a document you haven't arranged yet") — it means "your stay is
  // within a rolling window's headline number on its own, but JetStash can't
  // confirm the window without your other visits," a different reason that
  // needs its own honest verdict/copy rather than reusing mismatched text.
  let visaOutcome: 'pass' | 'fail' | 'caution' | 'stale' | 'unknown' | 'stay-limit-caution' | 'validity-not-confirmed' = 'unknown';

  // Pakistan NICOP/POC validity fix (13 Sept 2026, founder-approved): must
  // run BEFORE the ordinary exemptionRule pass/stale branch below, and must
  // completely pre-empt it — an expired/lost/renewing (or unanswered)
  // document never reaches the normal "pass" path, regardless of how
  // current the underlying document-exemption rule itself is. Scoped
  // deliberately narrow to Pakistan's nicop-poc-holder exemption only; OCI
  // and NVR are untouched (no equivalent question exists for them).
  if (exemptionScope === 'nicop-poc-holder' && input.documentValidity !== 'valid') {
    const expiredGuidanceRule = getRule(country, 'nicop-poc-holder', 'expired-document-guidance');
    if (!expiredGuidanceRule) {
      checks.push({
        id: 'visa-requirement',
        label: 'Document exemption',
        status: 'unknown',
        detail: 'No guidance is recorded for an expired or lost NICOP/POC on this destination — official confirmation required.',
      });
    } else if (isRuleStale(expiredGuidanceRule, nowIso)) {
      visaOutcome = 'stale';
      checks.push({
        id: 'visa-requirement',
        label: 'Document exemption',
        status: 'unknown',
        detail: 'This guidance is due for re-verification — official confirmation required.',
        officialSource: expiredGuidanceRule.officialSource,
        lastVerifiedDate: expiredGuidanceRule.lastVerifiedDate,
        reviewDueDate: expiredGuidanceRule.reviewDueDate,
        stale: true,
      });
    } else {
      visaOutcome = 'validity-not-confirmed';
      checks.push({
        id: 'visa-requirement',
        label: 'Document exemption',
        status: 'caution',
        detail: `${expiredGuidanceRule.requirement} ${expiredGuidanceRule.caveat ?? ''}`.trim(),
        officialSource: expiredGuidanceRule.officialSource,
        lastVerifiedDate: expiredGuidanceRule.lastVerifiedDate,
        reviewDueDate: expiredGuidanceRule.reviewDueDate,
      });
    }
  } else if (exemptionRule) {
    if (isRuleStale(exemptionRule, nowIso)) {
      visaOutcome = 'stale';
      checks.push({
        id: 'visa-requirement',
        label: 'Document exemption',
        status: 'unknown',
        detail: 'This exemption rule is due for re-verification — official confirmation required.',
        officialSource: exemptionRule.officialSource,
        additionalSources: exemptionRule.additionalOfficialSources,
        lastVerifiedDate: exemptionRule.lastVerifiedDate,
        reviewDueDate: exemptionRule.reviewDueDate,
        stale: true,
      });
    } else {
      visaOutcome = 'pass';
      checks.push({
        id: 'visa-requirement',
        label: 'Document exemption',
        status: 'pass',
        detail: exemptionRule.requirement,
        officialSource: exemptionRule.officialSource,
        additionalSources: exemptionRule.additionalOfficialSources,
        lastVerifiedDate: exemptionRule.lastVerifiedDate,
        reviewDueDate: exemptionRule.reviewDueDate,
      });
    }
  } else {
    const visaRule = getRule(country, 'british-passport', 'visa-requirement');
    if (!visaRule) {
      checks.push({
        id: 'visa-requirement',
        label: 'Visa or entry permission',
        status: 'unknown',
        detail: 'No visa-requirement rule is recorded for this destination — official confirmation required.',
      });
    } else if (isRuleStale(visaRule, nowIso)) {
      visaOutcome = 'stale';
      checks.push({
        id: 'visa-requirement',
        label: 'Visa or entry permission',
        status: 'unknown',
        detail: 'This rule is due for re-verification — official confirmation required rather than relying on our last check.',
        officialSource: visaRule.officialSource,
        lastVerifiedDate: visaRule.lastVerifiedDate,
        reviewDueDate: visaRule.reviewDueDate,
        stale: true,
      });
    } else if (!visaRule.visaRequired) {
      const stayLimitResult = evaluateStayLimit(visaRule, input);
      if (stayLimitResult?.status === 'exceeds') {
        visaOutcome = 'fail';
        checks.push({
          id: 'visa-requirement',
          label: 'Visa or entry permission',
          status: 'fail',
          detail: `${visaRule.requirement} Your entered dates are ${stayLimitResult.tripLengthDays} days — longer than the ${visaRule.stayLimit!.maxDays}-day visa-free allowance${visaRule.stayLimit!.windowDays ? ` within any ${visaRule.stayLimit!.windowDays}-day period` : ''}. You'll need to arrange a visa or check current entry requirements before booking. ${STAY_LIMIT_COUNTING_CAVEAT}`,
          officialSource: visaRule.officialSource,
          lastVerifiedDate: visaRule.lastVerifiedDate,
          reviewDueDate: visaRule.reviewDueDate,
        });
      } else if (stayLimitResult?.status === 'window-unconfirmed') {
        visaOutcome = 'stay-limit-caution';
        checks.push({
          id: 'visa-requirement',
          label: 'Visa or entry permission',
          status: 'caution',
          detail: `${visaRule.requirement} Your entered dates are ${stayLimitResult.tripLengthDays} days, within the ${visaRule.stayLimit!.maxDays}-day limit on their own — but that's a rolling ${visaRule.stayLimit!.windowDays}-day allowance, and JetStash doesn't know about any other visits you've made within that window. We can't confirm you're within the allowance from this trip alone — check your own recent travel history against the official rule before booking. ${STAY_LIMIT_COUNTING_CAVEAT}`,
          officialSource: visaRule.officialSource,
          lastVerifiedDate: visaRule.lastVerifiedDate,
          reviewDueDate: visaRule.reviewDueDate,
        });
      } else {
        visaOutcome = 'pass';
        checks.push({
          id: 'visa-requirement',
          label: 'Visa or entry permission',
          status: 'pass',
          detail: `${visaRule.requirement}${visaRule.stayLimit ? ` ${STAY_LIMIT_COUNTING_CAVEAT}` : ''}`,
          officialSource: visaRule.officialSource,
          lastVerifiedDate: visaRule.lastVerifiedDate,
          reviewDueDate: visaRule.reviewDueDate,
        });
      }
    } else if (input.exemptionDocument === 'visa-or-permit') {
      visaOutcome = 'pass';
      checks.push({
        id: 'visa-requirement',
        label: 'Visa or entry permission',
        status: 'pass',
        detail: `${visaRule.requirement} You told us you already hold a visa or entry permit for this trip.`,
        officialSource: visaRule.officialSource,
        lastVerifiedDate: visaRule.lastVerifiedDate,
        reviewDueDate: visaRule.reviewDueDate,
      });
    } else if (visaRule.typicalProcessingDays === 0) {
      // Genuinely nothing to arrange in advance — issued automatically on
      // arrival (e.g. UAE/Qatar visitor visas). Treating this the same as
      // an unfiled advance-application visa (see the `caution`/`fail`
      // branch below) produced a confirmed false-friction bug: it told
      // travellers to "start your application now" for a visa that has no
      // application step at all. Zero processing days is a pass, not a
      // caution — but the visa-on-arrival's own stay limit (Trust Integrity
      // fix, 5 September 2026) is checked before defaulting to pass, same as
      // the visa-free branch above.
      const stayLimitResult = evaluateStayLimit(visaRule, input);
      if (stayLimitResult?.status === 'exceeds') {
        visaOutcome = 'fail';
        checks.push({
          id: 'visa-requirement',
          label: 'Visa or entry permission',
          status: 'fail',
          detail: `${visaRule.requirement}${visaRule.caveat ? ` ${visaRule.caveat}` : ''} Your entered dates are ${stayLimitResult.tripLengthDays} days — longer than the ${visaRule.stayLimit!.maxDays}-day allowance${visaRule.stayLimit!.windowDays ? (visaRule.country === 'United Arab Emirates' ? ' within the 180-day period starting on first entry' : ` within any ${visaRule.stayLimit!.windowDays}-day period`) : ''}. You'll need to check current entry requirements before booking. ${STAY_LIMIT_COUNTING_CAVEAT}`,
          officialSource: visaRule.officialSource,
          lastVerifiedDate: visaRule.lastVerifiedDate,
          reviewDueDate: visaRule.reviewDueDate,
        });
      } else if (stayLimitResult?.status === 'window-unconfirmed') {
        visaOutcome = 'stay-limit-caution';
        checks.push({
          id: 'visa-requirement',
          label: 'Visa or entry permission',
          status: 'caution',
          detail: `${visaRule.requirement}${visaRule.caveat ? ` ${visaRule.caveat}` : ''} Your entered dates are ${stayLimitResult.tripLengthDays} days, within the ${visaRule.stayLimit!.maxDays}-day limit on their own — but ${visaRule.country === 'United Arab Emirates' ? 'the 180-day period starts on first entry' : `that's a rolling ${visaRule.stayLimit!.windowDays}-day allowance`}, and JetStash doesn't know about any other visits you've made within that window. We can't confirm you're within the allowance from this trip alone — check your own recent travel history against the official rule before booking. ${STAY_LIMIT_COUNTING_CAVEAT}`,
          officialSource: visaRule.officialSource,
          lastVerifiedDate: visaRule.lastVerifiedDate,
          reviewDueDate: visaRule.reviewDueDate,
        });
      } else {
        visaOutcome = 'pass';
        checks.push({
          id: 'visa-requirement',
          label: 'Visa or entry permission',
          status: 'pass',
          detail: `${visaRule.requirement}${visaRule.caveat ? ` ${visaRule.caveat}` : ''}${visaRule.stayLimit ? ` ${STAY_LIMIT_COUNTING_CAVEAT}` : ''}`,
          officialSource: visaRule.officialSource,
          lastVerifiedDate: visaRule.lastVerifiedDate,
          reviewDueDate: visaRule.reviewDueDate,
        });
      }
    } else {
      const daysToDeparture = daysBetweenIso(nowIso, input.departureDate);
      if (visaRule.typicalProcessingDays !== undefined) {
        const tight = daysToDeparture < visaRule.typicalProcessingDays * 2;
        visaOutcome = tight ? 'fail' : 'caution';
        checks.push({
          id: 'visa-requirement',
          label: 'Visa or entry permission',
          status: tight ? 'fail' : 'caution',
          detail: `${visaRule.requirement}${visaRule.caveat ? ` ${visaRule.caveat}` : ''} You haven’t told us you hold one yet.`,
          officialSource: visaRule.officialSource,
          lastVerifiedDate: visaRule.lastVerifiedDate,
          reviewDueDate: visaRule.reviewDueDate,
        });
      } else {
        const tight = daysToDeparture < GENERIC_DOCUMENT_SAFETY_DAYS;
        visaOutcome = tight ? 'fail' : 'caution';
        checks.push({
          id: 'visa-requirement',
          label: 'Visa or entry permission',
          status: tight ? 'fail' : 'caution',
          detail: `${visaRule.requirement}${visaRule.caveat ? ` ${visaRule.caveat}` : ''} As general guidance (not an official rule), we’d suggest applying at least ${GENERIC_DOCUMENT_SAFETY_DAYS / 7} weeks before travel when no official processing time is published. You haven’t told us you hold one yet.`,
          officialSource: visaRule.officialSource,
          lastVerifiedDate: visaRule.lastVerifiedDate,
          reviewDueDate: visaRule.reviewDueDate,
        });
      }
    }
  }

  // ── Priority decision tree — worst true fact wins, never blended ───
  let verdict: TravelReadyVerdict;
  if (passportOutcome === 'fail') {
    verdict = 'check-passport-validity';
  } else if (visaOutcome === 'fail') {
    verdict = 'visa-or-entry-permission-needed';
  } else if (visaOutcome === 'stay-limit-caution') {
    verdict = 'stay-length-unconfirmed';
  } else if (visaOutcome === 'validity-not-confirmed') {
    verdict = 'document-validity-not-confirmed';
  } else if (visaOutcome === 'caution') {
    verdict = 'document-timing-may-affect-booking';
  } else if (passportOutcome === 'stale' || visaOutcome === 'stale' || passportOutcome === 'unknown' || visaOutcome === 'unknown') {
    verdict = 'official-confirmation-required';
  } else {
    verdict = 'ready-to-continue';
  }

  const HEADLINES: Record<TravelReadyVerdict, string> = {
    'ready-to-continue': 'You appear ready to continue — nothing in your entered details points to a document issue.',
    'check-passport-validity': 'Check your passport validity before booking.',
    'visa-or-entry-permission-needed': 'You need a visa or entry permission sorted before booking.',
    'document-timing-may-affect-booking': 'A document you still need to arrange may affect your timing — avoid a non-refundable fare for now.',
    'official-confirmation-required': 'One of our rules is due for a refresh — official confirmation is required before we can give you a clear answer.',
    'not-enough-information': 'Not enough information to assess this yet.',
    'invalid-date-range': 'Your return date is before your departure date — check your dates before continuing.',
    'invalid-departure-date': 'Your departure date is in the past — check your dates before continuing.',
    'invalid-arrival-date': 'Your arrival date doesn’t fit within your departure and return dates — check your dates before continuing.',
    'stay-length-unconfirmed': 'Your trip length works on its own, but JetStash can’t confirm you’re within the allowance without your other visits — check before booking.',
    'document-validity-not-confirmed': 'Check your NICOP/POC position before booking — an expired, lost or renewing document isn’t treated the same as a valid one.',
  };

  const NEXT_ACTIONS: Record<TravelReadyVerdict, string> = {
    'ready-to-continue': 'Go ahead and check live prices — keep an eye on this page for anything that changes before you travel.',
    'check-passport-validity': 'Renew or check your passport’s expiry date against the requirement above before booking anything.',
    'visa-or-entry-permission-needed': 'Start your visa or entry-permission application through the official source below before booking a non-refundable fare.',
    'document-timing-may-affect-booking': 'Start your application now. Consider a flexible or refundable fare until it’s confirmed.',
    'official-confirmation-required': 'Check the official source below directly — our last verification has aged past the point we’re confident relying on it.',
    'not-enough-information': 'Check official government guidance directly for your specific nationality and destination.',
    'invalid-date-range': 'Re-enter your departure and return dates so the return date falls on or after the departure date, then check again.',
    'invalid-departure-date': 'Re-enter a departure date that hasn’t already passed, then check again.',
    'invalid-arrival-date': 'Re-enter your arrival date so it falls between your departure and return dates, then check again.',
    'stay-length-unconfirmed': 'Check the official source below for exactly when your allowance period starts and ends, and count any other visits within that window before booking a non-refundable fare.',
    'document-validity-not-confirmed': 'Get a NADRA renewal slip if you can, or confirm the current landing-permit position with FIA/NADRA and your airline before booking a non-refundable fare.',
  };

  const engineSignal: TravelReadySignal | null =
    verdict === 'check-passport-validity' || verdict === 'visa-or-entry-permission-needed'
      ? { severity: 'critical', label: HEADLINES[verdict], detail: NEXT_ACTIONS[verdict] }
      : verdict === 'document-timing-may-affect-booking' || verdict === 'official-confirmation-required' || verdict === 'stay-length-unconfirmed' || verdict === 'document-validity-not-confirmed'
        ? { severity: 'caution', label: HEADLINES[verdict], detail: NEXT_ACTIONS[verdict] }
        : null;

  return {
    verdict,
    headline: HEADLINES[verdict],
    checks,
    nextAction: NEXT_ACTIONS[verdict],
    disclaimer: DISCLAIMER,
    engineSignal,
  };
}
