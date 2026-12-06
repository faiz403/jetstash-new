/** Static illustration only: does not fetch a route or share the live form's submit path. */
export function ArriveByDohaExample() {
  const landing = 17 * 60 + 40;
  const airportBuffer = 60;
  const pickupWait = 10;
  const drive = 35;
  const deadline = 20 * 60;
  const estimatedArrival = landing + airportBuffer + pickupWait + drive;
  const localTime = (minutes: number) =>
    `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

  return (
    <section
      id="doha-arrive-by-example"
      aria-labelledby="doha-arrive-by-example-title"
      className="mx-auto max-w-5xl scroll-mt-24 px-4 pb-10 sm:px-8"
    >
      <div className="rounded-md border border-ink-200 bg-sand-50 p-5 sm:p-7">
        <p className="text-xs font-semibold uppercase tracking-wide text-terracotta-600">Worked example · not a live calculation</p>
        <h2 id="doha-arrive-by-example-title" className="mt-2 font-display text-2xl text-ink-900">Could you reach a Doha hotel by {localTime(deadline)}?</h2>
        <p className="mt-3 text-sm leading-relaxed text-ink-600">
          Say you land at Hamad International at {localTime(landing)} Doha time. Allow {airportBuffer} minutes to clear the airport,
          {' '}{pickupWait} minutes for pickup and {drive} minutes for the drive.
        </p>
        <p className="mt-3 font-semibold text-ink-900">
          Example arrival: {localTime(estimatedArrival)}, {deadline - estimatedArrival} minutes before your deadline.
        </p>
        <p className="mt-2 text-sm leading-relaxed text-ink-600">
          These are made-up times to show the calculation, not published flight times, live traffic or a guarantee.
        </p>
      </div>
    </section>
  );
}
