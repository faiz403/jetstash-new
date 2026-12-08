import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { calculateDohaStopover, dohaStopoverCase } from '@/data/doha-stopover-case';
import { ArriveByDohaExample } from '@/components/arrive-by-doha-example';

describe('Qatar review journey', () => {
  it('renders a labelled worked example without a form, script or live lookup', () => {
    const html = renderToStaticMarkup(createElement(ArriveByDohaExample));
    expect(html).toContain('id="doha-arrive-by-example"');
    expect(html).toContain('not a live calculation');
    for (const text of ['QR24', 'QR556', '7 December 2026', '09:05', '16:55', '17:40', '14:05', '2h 50m', 'not a checked through fare', 'not an airline cutoff']) {
      expect(html).toContain(text);
    }
    expect(html).not.toMatch(/<form|<script|google\.com/);
  });

  it('works backwards from the airport target and recalculates fixed return times after a delay', () => {
    expect(calculateDohaStopover(0)).toEqual({
      cityArrival: 545, airportTarget: 1060, leaveCity: 1015, cityTime: 470,
      meetsCityGoal: true, latestTouchdownForCityGoal: 730,
    });
    expect(calculateDohaStopover(290).meetsCityGoal).toBe(true);
    expect(calculateDohaStopover(291).meetsCityGoal).toBe(false);
    expect(calculateDohaStopover(dohaStopoverCase.exampleDelay)).toMatchObject({
      cityArrival: 845, airportTarget: 1060, leaveCity: 1015, cityTime: 170, meetsCityGoal: false,
    });
    expect(calculateDohaStopover(600).cityTime).toBe(0);
  });

  it('links the public homepage directly to the worked stopover and keeps both planner airport codes', () => {
    const homepage = readFileSync('components/homepage-v2/homepage-opening-hero.tsx', 'utf8');
    expect(homepage.match(/href="\/arrive-by\?departure=MAN&arrival=DOH#doha-arrive-by-example"/g)).toHaveLength(1);
    expect(homepage).toContain('calculateDohaStopover(0).cityTime');
    expect(homepage).toContain('onward.dohaDeparture - outbound.dohaArrival');
    expect(homepage).toContain('City time (est.)');
    expect(homepage).toContain('Worked journey example');
    expect(homepage).not.toContain('<HomepageEvidenceCard');
    const destination = readFileSync('app/destinations/[slug]/page.tsx', 'utf8');
    expect(destination).toContain('href="/routes/manchester-doha"');
    expect(destination).toContain('href="/travel-ready-check?destination=doha"');
    expect(destination).toContain('href="/arrive-by?departure=MAN&arrival=DOH#doha-arrive-by-example"');
  });
});
