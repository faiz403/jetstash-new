import { describe, expect, it } from 'vitest';
import { destinations } from '@/data/destinations';
import { INDIA_ARRIVAL_NOTE, INDIA_ARRIVAL_SOURCE, INDIA_OCI_PASSPORT_NOTE, INDIA_OCI_SOURCE, INDIA_VISA_NOTE } from '@/data/india-entry';
import { getRule } from '@/data/travel-ready-rules';

describe('India entry guidance', () => {
  it('uses the same valid OCI or e-OCI exception on all five India destination pages', () => {
    const india = destinations.filter((item) => item.country === 'India');
    expect(india).toHaveLength(5);
    for (const item of india) expect(item.visaNote).toBe(INDIA_VISA_NOTE);
    expect(INDIA_VISA_NOTE).toContain('valid OCI or e-OCI');
    expect(INDIA_VISA_NOTE).not.toMatch(/e-Visa is required/);
  });

  it('does not confuse an arrival card with entry permission or a valid existing passport with a new one', () => {
    expect(INDIA_ARRIVAL_NOTE).toMatch(/72 hours.*applies to OCI and e-OCI.*does not replace/);
    expect(INDIA_OCI_PASSPORT_NOTE).toMatch(/same valid passport.*no passport-update/);
    expect(INDIA_OCI_PASSPORT_NOTE).toMatch(/new passport.*within 90 days, whatever your age/);
    const rule = getRule('India', 'oci-holder', 'document-exemption');
    expect(rule?.additionalOfficialSources).toContain(INDIA_ARRIVAL_SOURCE);
    expect(rule?.additionalOfficialSources).toContain(INDIA_OCI_SOURCE);
    expect(rule?.lastVerifiedDate).toBe('2026-12-07');
    expect(rule?.requirement).toContain('cannot validate your OCI');
  });
});
