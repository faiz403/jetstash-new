import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import ArriveByPage from '@/app/arrive-by/page';

vi.mock('@/components/arrive-by-shell', () => ({
  ArriveByShell: ({ initialAirportPair }: { initialAirportPair?: { departureAirport: string; arrivalAirport: string } }) =>
    createElement('form', { 'data-airport-pair': initialAirportPair
      ? `${initialAirportPair.departureAirport}-${initialAirportPair.arrivalAirport}` : 'default' }),
}));
afterEach(() => vi.unstubAllEnvs());
it.each([
  { paused: false, pair: 'default' }, { paused: false, pair: 'MAN-DOH' },
  { paused: true, pair: 'default' }, { paused: true, pair: 'MAN-DOH' },
])('keeps the worked example and conditionally shows the form (paused=$paused, pair=$pair)', async ({ paused, pair }) => {
  vi.stubEnv('ARRIVE_BY_LIVE_LOOKUPS', paused ? 'off' : '');
  const searchParams = Promise.resolve(pair === 'default' ? {} : { departure: 'MAN', arrival: 'DOH' });
  const html = renderToStaticMarkup(await ArriveByPage({ searchParams }));
  expect(html).toContain('id="doha-arrive-by-example"');
  expect(html).toContain('QR24');
  expect(html).toContain('QR556');
  expect(html.includes(`data-airport-pair="${pair}"`)).toBe(!paused);
  expect(html.includes('Live road-time checks are paused.')).toBe(paused);
});
