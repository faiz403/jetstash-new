import { calculateDohaStopover, dohaClock, dohaDuration, dohaStopoverCase } from '@/data/doha-stopover-case';

/** Dated editorial calculation: no requests, personal details or routing quota. */
export function ArriveByDohaExample() {
  const c = dohaStopoverCase;
  const planned = calculateDohaStopover(0);
  const delayed = calculateDohaStopover(c.exampleDelay);
  const stopoverLength = dohaDuration(c.onward.dohaDeparture - c.outbound.dohaArrival);
  const link = 'font-semibold text-ink-800 underline underline-offset-4 hover:text-terracotta-700';

  return (
    <section id="doha-arrive-by-example" aria-labelledby="doha-arrive-by-example-title"
      className="mx-auto max-w-5xl scroll-mt-24 px-4 pb-10 sm:px-8">
      <div className="rounded-md border border-ink-200 bg-sand-50 p-5 sm:p-7">
        <p className="text-xs font-semibold uppercase tracking-wide text-terracotta-600">Dated stopover example · not a live calculation</p>
        <h2 id="doha-arrive-by-example-title" className="mt-2 font-display text-2xl text-ink-900">Can you spend a few hours in Doha and still catch your flight?</h2>
        <p className="mt-3 text-sm leading-relaxed text-ink-600">
          Manchester to Mumbai via Doha. This case uses two real scheduled flights checked on {c.checked}, not a checked through fare or a reservable itinerary. The scheduled gap in Doha was {stopoverLength}.
        </p>

        <dl className="mt-5 grid gap-3 text-sm sm:grid-cols-3">
          <div className="rounded-sm border border-ink-200 bg-white p-3">
            <dt className="font-semibold text-ink-800">Reach Souq Waqif</dt>
            <dd className="mt-1 font-display text-2xl text-ink-900">{dohaClock(planned.cityArrival)}</dd>
          </div>
          <div className="rounded-sm border border-ink-200 bg-white p-3">
            <dt className="font-semibold text-ink-800">Leave the city</dt>
            <dd className="mt-1 font-display text-2xl text-ink-900">{dohaClock(planned.leaveCity)}</dd>
          </div>
          <div className="rounded-sm border border-ink-200 bg-white p-3">
            <dt className="font-semibold text-ink-800">Back at Hamad airport</dt>
            <dd className="mt-1 font-display text-2xl text-ink-900">{dohaClock(planned.airportTarget)}</dd>
          </div>
        </dl>
        <p className="mt-3 text-sm leading-relaxed text-ink-600">
          Estimated Doha times for {c.outbound.dohaArrivalDate}. That leaves {dohaDuration(planned.cityTime)} in the city, not {stopoverLength}.
          Standard hotel check-in starts at {dohaClock(c.hotelCheckIn)}; reaching the hotel does not mean your room is ready. Confirm early access or luggage storage with the hotel.
        </p>

        <div className="mt-5 rounded-sm border border-ink-200 bg-white p-4 text-sm leading-relaxed text-ink-700">
          <h3 className="font-semibold text-ink-900">What if the inbound flight is five hours late?</h3>
          <p className="mt-1">
            Estimated city arrival moves to {dohaClock(delayed.cityArrival)}, leaving {dohaDuration(delayed.cityTime)} before the same return time.
            If you want at least {dohaDuration(c.desiredCityTime)} in town, this no longer fits. For that goal the latest planned touchdown is {dohaClock(planned.latestTouchdownForCityGoal)}.
            If entry queues, traffic or delays eat into the buffer, skip the city visit and prioritise your onward flight.
          </p>
        </div>

        <details className="mt-5 border-t border-ink-200 pt-4 text-sm leading-relaxed text-ink-600">
          <summary className="flex min-h-11 cursor-pointer items-center font-semibold text-ink-900">Flight times, assumptions and sources</summary>
          <ul className="mt-2 list-disc space-y-2 pl-5">
            <li><a href={c.outbound.source} className={link}>{c.outbound.flight} schedule record</a>: scheduled to depart Manchester at {c.outbound.departure}; due into Doha at {dohaClock(c.outbound.dohaArrival)} the next morning. Scheduled times, not actual gate movements.</li>
            <li><a href={c.onward.source} className={link}>{c.onward.flight} schedule record</a>: scheduled out of Doha at {dohaClock(c.onward.dohaDeparture)} on {c.outbound.dohaArrivalDate}, due in Mumbai at {c.onward.arrival}.</li>
            <li>Plan {c.airportExit} minutes for immigration and baggage, {c.pickup} minutes for pickup each way and {c.road} minutes for each drive. Those are assumptions, not forecasts. <a href={c.sources.hotelTransfer} className={link}>The hotel</a> estimates 15 minutes by car; <a href={c.sources.tourismTransfer} className={link}>Visit Qatar</a> gives roughly 20 minutes to central Doha, depending on traffic.</li>
            <li>Plan to be back three hours before the onward flight. This is the buffer used here, not an airline cutoff. Check your own airline instructions and confirm what happens to checked bags before leaving the airport.</li>
            <li><a href={c.sources.hotel} className={link}>Hotel check-in information</a> and <a href={c.sources.airline} className={link}>airline stopover terms</a>. This is not a recommendation of a specific hotel or a claim that this case qualified for a package.</li>
          </ul>
        </details>

        <p className="mt-4 border-t border-ink-200 pt-4 text-sm leading-relaxed text-ink-600">
          Before booking, check <a href={c.sources.qatar} className={link}>current Qatar travel and entry advice</a> and <a href={c.sources.india} className={link}>entry requirements for India</a>.
          Recheck your flight and airport times on the day. This example is not a live traffic estimate or a connection guarantee.
        </p>
      </div>
    </section>
  );
}
