/** Stable codes and hints of Payanda's refusals (services/common-errors.ts). No imports: read at load time. */
export const PAYANDA_ERRORS = [
  { match: /was not given out by Payanda/, kod: 'parca-no-verilmemis', arac: 'get_reference' },
  { match: /belongs to a part of another Payanda project/, kod: 'parca-no-baska-projede', arac: 'get_reference' },
];

export const PAYANDA_HINTS: Record<string, { ipucu: string; arac: string }> = {
  Payanda: { ipucu: 'Follow the Payanda modeling rules (get_reference, topic "payanda").', arac: 'get_reference' },
};
