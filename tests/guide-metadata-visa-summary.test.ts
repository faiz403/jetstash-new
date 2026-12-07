import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect } from 'vitest';
import { guides, getGuideBySlug, getRelatedGuides } from '@/data/guides';
import { generateMetadata } from '@/app/guides/[slug]/page';
import { DESCRIPTION_THRESHOLD } from './metadata-audit.test';

const SLUG = 'visa-processing-booking-date';
const NEW_SUMMARY =
  'Apply early for Pakistan, India and Saudi Arabia entry permission. For India, the e-Visa application deadline is not a processing time.';

function guide() {
  const g = getGuideBySlug(SLUG);
  if (!g) throw new Error(`expected guide ${SLUG} to exist`);
  return g;
}

describe('visa-processing-booking-date guide summary', () => {
  it('uses the current timing guidance', () => {
    expect(guide().summary).toBe(NEW_SUMMARY);
  });

  it('fits the metadata description threshold with real headroom', () => {
    expect(guide().summary.length).toBeLessThan(DESCRIPTION_THRESHOLD);
  });

  it('is grounded in facts the page body actually states', () => {
    const body = guide().paragraphs.join(' ');
    expect(body).toMatch(/minimum application lead time of 4 days before arrival/);
    expect(body).toMatch(/not a processing time/);
    expect(body).not.toMatch(/4 to 7 days/);
    expect(body).toContain('Pakistan');
    expect(body).toContain('India');
    expect(body).toContain('Saudi Arabia');
  });

  it('makes no guarantee-language claim ("will"/"always"/"guaranteed") about visa timing', () => {
    const summary = guide().summary.toLowerCase();
    expect(summary).not.toMatch(/\bwill\b|\balways\b|\bguarantee/);
  });

  it('keeps the title and explains the OCI passport-change trigger and separate arrival card', () => {
    expect(guide().title).toBe('How visa processing time should shape your booking date');
    expect(guide().paragraphs.join(' ')).toMatch(/new passport means updating OCI details online within 90 days/);
    expect(guide().paragraphs.join(' ')).toContain('separate e-Arrival Card');
  });
});

describe('generateMetadata() reflects the new summary end-to-end, not just at the data layer', () => {
  it('the guide page description matches the new summary exactly', async () => {
    const meta = await generateMetadata({ params: Promise.resolve({ slug: SLUG }) });
    expect(meta.description).toBe(NEW_SUMMARY);
    // Title untouched by this fix.
    expect(meta.title).toBe('How visa processing time should shape your booking date');
  });
});

describe('the two card locations this summary also renders in (hub + "More guides") have not grown a clamp/truncate class since the live preview', () => {
  it('at least one real guide currently surfaces the visa guide as a "More guides" related card, so the second render site is real, not hypothetical', () => {
    const relatedFrom = guides.find((g) => getRelatedGuides(g.slug).some((r) => r.slug === SLUG));
    expect(relatedFrom, 'expected at least one guide to list the visa guide as related').toBeTruthy();
  });

  it('neither app/guides/page.tsx (hub card) nor app/guides/[slug]/page.tsx ("More guides" card) applies a line-clamp/truncate utility to the summary paragraph', () => {
    const hubSource = readFileSync(join(process.cwd(), 'app/guides/page.tsx'), 'utf-8');
    const slugSource = readFileSync(join(process.cwd(), 'app/guides/[slug]/page.tsx'), 'utf-8');
    for (const [label, source] of [
      ['app/guides/page.tsx', hubSource],
      ['app/guides/[slug]/page.tsx', slugSource],
    ] as const) {
      // Both files render the summary as `{guide.summary}` / `{g.summary}` in
      // a single <p>; find that exact paragraph and check only it, not the
      // whole file, so an unrelated line-clamp elsewhere can't false-fail.
      const match = source.match(/<p className="([^"]*)">\{g(?:uide)?\.summary\}<\/p>/);
      expect(match, `${label}: expected to find the summary-rendering <p> with the current markup shape`).toBeTruthy();
      expect(match![1], `${label}: summary paragraph className`).not.toMatch(/line-clamp|truncate/);
    }
  });
});
