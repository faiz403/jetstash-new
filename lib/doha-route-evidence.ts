import { getRouteStatus, getRouteVerificationAt, isVerificationCurrent, type Route } from '@/data/routes';
import { routeStatusEvents } from '@/data/route-status-events';
import { getEffectiveRoutePresentation, getRouteStatusCopy, type ResolvedCitation } from '@/lib/route-status-copy';

const dohaGuideSlugs = new Set(['manchester-doha', 'london-heathrow-doha', 'birmingham-doha', 'london-gatwick-doha']);

export function getDohaRouteCitation(route: Route, nowIso: string): ResolvedCitation | null {
  if (!dohaGuideSlugs.has(route.slug)) return null;
  if (getEffectiveRoutePresentation(route, routeStatusEvents, nowIso).status !== 'direct') return null;

  const ledger = getRouteStatus(route, routeStatusEvents, nowIso);
  if (ledger) {
    const copy = getRouteStatusCopy(route, ledger, routeStatusEvents, nowIso);
    return copy.kind === 'verified-direct'
      ? copy.citations.find(({ url, accessedAt }) => url && accessedAt) ?? null
      : null;
  }

  const v = getRouteVerificationAt(route, nowIso);
  return v?.sourceName && v.sourceUrl && v.verifiedDate <= nowIso && isVerificationCurrent(v, nowIso)
    ? { publisher: v.sourceName, url: v.sourceUrl, accessedAt: v.verifiedDate }
    : null;
}
