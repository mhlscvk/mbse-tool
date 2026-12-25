/**
 * The error shape the platforms share (platform-protokolu sema/hata.schema.json): refused writes and
 * findings carry `kaynak`, `onem`, `kod`, `ileti`, `ipucu`, `arac` next to the fields they had.
 * `kod` is a stable, language-independent name; a refused write always has `kod` and `ipucu`.
 */
export interface CommonError {
  kaynak: string;
  onem: 'hata' | 'uyari' | 'bilgi';
  kod: string;
  ileti: string;
  ipucu: string | null;
  arac: string | null;
}

interface Known { match: RegExp; kod: string; ipucu?: string; arac?: string }

const KNOWN: Known[] = [
  { match: /was not given out by Payanda/, kod: 'parca-no-verilmemis', arac: 'get_reference' },
  { match: /belongs to a part of another Payanda project/, kod: 'parca-no-baska-projede', arac: 'get_reference' },
  { match: /^Must be an accessible feature/, kod: 'erisilemeyen-oge' },
  { match: /^Couldn't resolve reference/, kod: 'ad-bulunamadi' },
  { match: /^(no viable alternative|mismatched input|extraneous input|missing )/, kod: 'sozdizimi' },
  { match: /standard library package/, kod: 'import-gorunurlugu' },
  { match: /must be typed by occurrence definitions/, kod: 'yanlis-tip' },
  { match: /File not found|not found or access denied/i, kod: 'bulunamadi', arac: 'list_files', ipucu: 'Check the project and file ids with list_projects and list_files.' },
  { match: /only .*your own|read-only|access denied/i, kod: 'yetki-yok', arac: 'list_projects', ipucu: 'MCP writes only to your own personal projects.' },
  { match: /already exists/i, kod: 'zaten-var', arac: 'list_files', ipucu: 'Use another name, or change the existing one.' },
  { match: /too large|size limit|exceeds/i, kod: 'boyut-asimi', ipucu: 'Split the content into several files.' },
];

const SEVERITY = { error: 'hata', warning: 'uyari', info: 'bilgi' } as const;

const slug = (text: string) => text.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'systemodel';

function defaultHint(source: string): { ipucu: string; arac: string } {
  return source === 'Payanda'
    ? { ipucu: 'Follow the Payanda modeling rules (get_reference, topic "payanda").', arac: 'get_reference' }
    : { ipucu: 'Fix the reported line and check with validate_content before writing again.', arac: 'validate_content' };
}

/** The shared fields of one diagnostic (additive: its own fields stay). */
export function commonFields<T extends { severity: 'error' | 'warning' | 'info'; message: string; source: string; hint?: string; rule?: string }>(
  d: T,
): T & CommonError {
  const known = KNOWN.find(k => k.match.test(d.message));
  const fallback = defaultHint(d.source);
  return {
    ...d,
    kaynak: d.source,
    onem: SEVERITY[d.severity],
    kod: d.rule ? slug(d.rule) : known?.kod ?? `${slug(d.source)}-${SEVERITY[d.severity]}`,
    ileti: d.message,
    ipucu: d.hint ?? known?.ipucu ?? fallback.ipucu,
    arac: known?.arac ?? fallback.arac,
  };
}

/** A refusal that is not a diagnostic (access, missing element, bad argument). */
export function refusal(message: string): CommonError {
  const known = KNOWN.find(k => k.match.test(message));
  return {
    kaynak: 'Systemodel',
    onem: 'hata',
    kod: known?.kod ?? 'reddedildi',
    ileti: message,
    ipucu: known?.ipucu ?? 'Read the message, check the arguments (list_projects, list_files, read_file) and try again.',
    arac: known?.arac ?? null,
  };
}

/** Response text of a refused write: the old "Error: …" line, then the shared fields. */
export const refusalText = (message: string) => `Error: ${message}\n\n${JSON.stringify(refusal(message))}`;
