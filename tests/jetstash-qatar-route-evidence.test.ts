import { describe, expect, it } from 'vitest';
import { getRouteBySlug } from '@/data/routes';
import { routeStatusEvents } from '@/data/route-status-events';
import { getEffectiveRoutePresentation } from '@/lib/route-status-copy';

describe('Heathrow to Doha schedule evidence', () => {
  it('uses dated primary evidence and expires rather than asserting direct service indefinitely', () => {
    const route = getRouteBySlug('london-heathrow-doha')!;
    expect(route.verification).toMatchObject({
      status: 'verified',
      verifiedDate: '2026-12-06',
      reviewDueDate: '2027-01-05',
    });
    expect(route.verification?.sourceUrl).toContain('qatarairways.com/press-releases/');
    expect(route.verification?.note).toContain('QR006');
    expect(getEffectiveRoutePresentation(route, routeStatusEvents, '2026-12-06').status).toBe('direct');
    expect(getEffectiveRoutePresentation(route, routeStatusEvents, '2027-01-06').status).not.toBe('direct');
  });
});
