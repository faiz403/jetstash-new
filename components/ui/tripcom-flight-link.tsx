import type { ComponentProps, ReactNode } from 'react';
import { isPublicTripComFlightUrl } from '@/lib/tripcom-public-flight-routes';
import { getTripComFlightLinkRel } from '@/lib/booking-providers';
import { cn } from '@/lib/utils';
import { AffiliateLinkDisclosure } from './affiliate-link-disclosure';
import { TrackedOutboundLink } from './tracked-outbound-link';

type TripComFlightLinkProps = Omit<ComponentProps<typeof TrackedOutboundLink>, 'href' | 'rel' | 'target' | 'onClick'> & { href: string };

/** Public reference links must not be logged as partner referrals or Ads conversions. */
export function TripComFlightLink({ href, event, properties, children, ...anchorProps }: TripComFlightLinkProps) {
  const rel = getTripComFlightLinkRel(href);
  return isPublicTripComFlightUrl(href)
    ? <a {...anchorProps} href={href} target="_blank" rel={rel}>{children}</a>
    : <TrackedOutboundLink {...anchorProps} href={href} target="_blank" rel={rel} event={event} properties={properties}>{children}</TrackedOutboundLink>;
}

export function TripComFlightDisclosure({ href, className, children }: {
  href: string;
  className?: string;
  children?: ReactNode;
}) {
  if (isPublicTripComFlightUrl(href)) {
    return (
      <p className={cn('text-xs leading-snug text-ink-500', className)}>
        Opens Trip.com in a new tab. JetStash does not earn commission from this link.
        {children ? <> {children}</> : null}
      </p>
    );
  }
  return <AffiliateLinkDisclosure providerName="Trip.com" className={className}>{children}</AffiliateLinkDisclosure>;
}
