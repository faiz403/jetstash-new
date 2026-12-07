import { INDIA_ARRIVAL_NOTE, INDIA_ARRIVAL_SOURCE, INDIA_ENTRY_CHECKED, INDIA_EOCI_SOURCE, INDIA_ENTRY_SOURCE, INDIA_EVISA_SOURCE, INDIA_OCI_PASSPORT_NOTE, INDIA_OCI_SOURCE, INDIA_OCI_UK_SOURCE } from '@/data/india-entry';

export function IndiaEntryGuidance({ showVisaApplication = false }: { showVisaApplication?: boolean }) {
  const sources = [
    ...(showVisaApplication ? [INDIA_EVISA_SOURCE] : []),
    INDIA_ARRIVAL_SOURCE, INDIA_EOCI_SOURCE, INDIA_OCI_SOURCE, INDIA_OCI_UK_SOURCE, INDIA_ENTRY_SOURCE,
  ];

  return (
    <div className="mt-4 space-y-3 text-sm leading-relaxed text-ink-700">
      <p>{INDIA_ARRIVAL_NOTE}</p>
      <p>{INDIA_OCI_PASSPORT_NOTE}</p>
      <p>Check current health and other entry requirements on GOV.UK before travel. Any health declaration is separate from the e-Arrival Card.</p>
      <ul className="space-y-1">
        {sources.map(({ title, url }) => (
          <li key={url}><a href={url} className="underline underline-offset-2">{title}</a></li>
        ))}
      </ul>
      <p className="text-xs text-ink-500">Official guidance checked <time dateTime={INDIA_ENTRY_CHECKED}>7 December 2026</time>.</p>
    </div>
  );
}
