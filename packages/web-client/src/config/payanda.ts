/** Payanda plm: a project linked to Payanda opens there with `?proje=<payandaId>`. */
export const PAYANDA_PLM_URL = 'https://plm.payandalab.com';

export function plmProjectUrl(payandaId: string): string {
  return `${PAYANDA_PLM_URL}/?proje=${encodeURIComponent(payandaId)}`;
}
