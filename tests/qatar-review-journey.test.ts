import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { ArriveByDohaExample } from '@/components/arrive-by-doha-example';

describe('Qatar review journey', () => {
  it('renders a labelled worked example without a form, script or live lookup', () => {
    const html = renderToStaticMarkup(createElement(ArriveByDohaExample));
    expect(html).toContain('id="doha-arrive-by-example"');
    expect(html).toContain('not a live calculation');
    expect(html).toContain('Example arrival: 19:25, 35 minutes before your deadline.');
    expect(html).not.toMatch(/<form|<script|google\.com/);
  });

  it('links the public homepage to the Doha guide and keeps both planner airport codes', () => {
    const homepage = readFileSync('components/homepage-v2/homepage-opening-hero.tsx', 'utf8');
    expect(homepage).toContain('href="/destinations/doha#doha-journey-example"');
    expect(homepage).toContain('Worked journey example');
    expect(homepage).not.toContain('<HomepageEvidenceCard');
    const destination = readFileSync('app/destinations/[slug]/page.tsx', 'utf8');
    expect(destination).toContain('href="/routes/manchester-doha"');
    expect(destination).toContain('href="/travel-ready-check?destination=doha"');
    expect(destination).toContain('href="/arrive-by?departure=MAN&arrival=DOH#doha-arrive-by-example"');
  });
});
