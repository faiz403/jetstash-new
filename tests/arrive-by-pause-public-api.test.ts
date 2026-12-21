import { NextRequest } from 'next/server';
import { afterEach, expect, it, vi } from 'vitest';
import { POST as journey } from '@/app/api/arrive-by/journey/route';
import { POST as road } from '@/app/api/arrive-by/road/route';
import { POST as manchester } from '@/app/api/arrive-by-manchester/google/route';
import { POST as pakistan } from '@/app/api/arrive-by-pakistan/google/route';

const spies = vi.hoisted(() => ({ limit: vi.fn(), metrics: vi.fn() }));
vi.mock('@/lib/arrive-by-shared/rate-limit', async (original) => ({
  ...await original<typeof import('@/lib/arrive-by-shared/rate-limit')>(),
  checkPublicJourneyRateLimit: spies.limit,
}));
vi.mock('@/lib/arrive-by-journey/beta-metrics', async (original) => ({
  ...await original<typeof import('@/lib/arrive-by-journey/beta-metrics')>(),
  scheduleBetaMetric: spies.metrics,
}));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.clearAllMocks();
});
it.each([journey, road, manchester, pakistan])('refuses paused requests before any network, rate limit or metrics call', async (handler) => {
  vi.stubEnv('ARRIVE_BY_LIVE_LOOKUPS', 'off');
  const external = vi.fn(() => { throw new Error('Unexpected network access'); });
  vi.stubGlobal('fetch', external);
  const response = await handler(new NextRequest('http://localhost/api/arrive-by/journey', {
    method: 'POST', body: '{}', headers: { 'content-type': 'application/json' },
  }));
  expect(response.status).toBe(503);
  expect(await response.json()).toEqual({ error: 'Live road-time checks are paused.' });
  expect(spies.limit).not.toHaveBeenCalled();
  expect(spies.metrics).not.toHaveBeenCalled();
  expect(external).not.toHaveBeenCalled();
});
