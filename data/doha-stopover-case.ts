// Dated worked case, not route inventory. Do not re-date historical flight evidence.
const minutes = (hour: number, minute: number) => hour * 60 + minute;

export const dohaStopoverCase = {
  checked: '7 December 2026',
  outbound: {
    flight: 'QR24',
    departure: '21:30 Manchester time, Sat 5 Dec 2026',
    dohaArrivalDate: 'Sun 6 Dec 2026',
    dohaArrival: minutes(7, 20),
    source: 'https://www.flightstats.com/v2/flight-tracker/QR/24?date=05&flightId=1423438810&month=12&year=2026',
  },
  onward: {
    flight: 'QR556',
    destination: 'Mumbai',
    dohaDeparture: minutes(20, 40),
    arrival: '02:35 Mumbai time, Mon 7 Dec 2026',
    source: 'https://www.flightstats.com/v2/flight-tracker/QR/556?date=06&flightId=1423624988&month=12&year=2026',
  },
  airportExit: 60,
  pickup: 15,
  road: 30,
  airportBeforeDeparture: 180,
  hotelCheckIn: minutes(15, 0),
  desiredCityTime: 180,
  exampleDelay: 300,
  sources: {
    hotel: 'https://www.tivolihotels.com/en/souq-waqif-doha',
    hotelTransfer: 'https://www.tivolihotels.com/en/souq-waqif-doha/contacts',
    tourismTransfer: 'https://visitqatar.com/intl-en/about-qatar/doha',
    airline: 'https://www.qatarairways.com/en/offers/qatar-stopover.html',
    qatar: 'https://www.gov.uk/foreign-travel-advice/qatar',
    india: 'https://www.gov.uk/foreign-travel-advice/india/entry-requirements',
  },
} as const;

export function calculateDohaStopover(inboundDelayMinutes: number) {
  const c = dohaStopoverCase;
  const cityArrival = c.outbound.dohaArrival + inboundDelayMinutes + c.airportExit + c.pickup + c.road;
  const airportTarget = c.onward.dohaDeparture - c.airportBeforeDeparture;
  const leaveCity = airportTarget - c.pickup - c.road;
  const cityTime = Math.max(0, leaveCity - cityArrival);
  return {
    cityArrival,
    airportTarget,
    leaveCity,
    cityTime,
    meetsCityGoal: cityTime >= c.desiredCityTime,
    latestTouchdownForCityGoal: leaveCity - c.desiredCityTime - c.airportExit - c.pickup - c.road,
  };
}

export function dohaClock(minutes: number) {
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

export function dohaDuration(minutes: number) {
  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  return [hours ? `${hours}h` : '', remainder ? `${remainder}m` : ''].filter(Boolean).join(' ') || '0m';
}
