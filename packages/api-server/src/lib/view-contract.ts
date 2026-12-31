// Mühendislik görünümü sözleşmesi (sozlesme/gorunum/v1): yanıt şemaya izdüşürülür, şemada olmayan alan çıkmaz.
// Desteklenen şema alt kümesi: $ref (#/$defs/…), anyOf (herhangi bir dal yeter), type (dizi olabilir), enum, required,
// properties, items.
import { readFileSync } from 'node:fs';

export interface Schema {
  $ref?: string;
  $defs?: Record<string, Schema>;
  anyOf?: Schema[];
  type?: string | string[];
  enum?: unknown[];
  required?: string[];
  properties?: Record<string, Schema>;
  items?: Schema;
}

export const VIEW_CONTRACT_DIR = new URL('../../../../sozlesme/gorunum/v1/', import.meta.url);

let cached: Schema | undefined;
export function viewSchema(): Schema {
  cached ??= JSON.parse(readFileSync(new URL('sema.json', VIEW_CONTRACT_DIR), 'utf-8')) as Schema;
  return cached;
}

export function resolveSchema(doc: Schema, schema: Schema): Schema {
  return schema.$ref ? doc.$defs![schema.$ref.split('/').pop()!] : schema;
}

function typeOf(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (Number.isInteger(value)) return 'integer';
  return typeof value;
}

/** Şemaya uymayan yerler (`yol: neden`); boşsa uygun. */
export function validateView(value: unknown, doc = viewSchema(), schema: Schema = { $ref: '#/$defs/EngineeringView' }, path = '$'): string[] {
  const s = resolveSchema(doc, schema);
  if (s.anyOf) {
    const errors = s.anyOf.map((b) => validateView(value, doc, b, path));
    if (errors.some((e) => e.length === 0)) return [];
    if (value === null) return [`${path}: null olamaz`];
    // tek dal varsa hatanın yeri onun içindedir; birden çoksa hangisinin istendiği bilinmez, tek ileti yeter
    const real = s.anyOf.flatMap((b, i) => (b.type === 'null' ? [] : [i]));
    if (real.length === 1) return errors[real[0]];
    const names = real.map((i) => s.anyOf![i].$ref?.split('/').pop() ?? ([] as string[]).concat(s.anyOf![i].type ?? '?').join('|'));
    return [`${path}: ${names.join('|')} bekleniyordu, ${typeOf(value)} geldi`];
  }
  const actual = typeOf(value);
  if (s.type) {
    const allowed = ([] as string[]).concat(s.type);
    if (!allowed.includes(actual) && !(actual === 'integer' && allowed.includes('number'))) {
      return [`${path}: ${allowed.join('|')} bekleniyordu, ${actual} geldi`];
    }
  }
  if (s.enum && !s.enum.includes(value)) return [`${path}: izinli değerlerden değil`];
  const errors: string[] = [];
  if (actual === 'object') {
    const record = value as Record<string, unknown>;
    for (const key of s.required ?? []) if (!(key in record)) errors.push(`${path}.${key}: zorunlu alan yok`);
    for (const [key, child] of Object.entries(s.properties ?? {})) {
      if (key in record) errors.push(...validateView(record[key], doc, child, `${path}.${key}`));
    }
  }
  if (actual === 'array' && s.items) {
    (value as unknown[]).forEach((item, i) => errors.push(...validateView(item, doc, s.items!, `${path}[${i}]`)));
  }
  return errors;
}

/** `value`'nun şemada tanımlı kısmı; `properties`'i olmayan nesne serbest eşlemedir, olduğu gibi geçer. */
export function projectView(value: unknown, doc = viewSchema(), schema: Schema = { $ref: '#/$defs/EngineeringView' }): unknown {
  if (value === null || value === undefined) return value ?? null;
  const s = resolveSchema(doc, schema);
  if (s.anyOf) {
    const real = s.anyOf.filter((b) => b.type !== 'null');
    const branch = real.length > 1 ? real.find((b) => validateView(value, doc, b).length === 0) : real[0];
    return branch ? projectView(value, doc, branch) : value;
  }
  if (Array.isArray(value)) return s.items ? value.map((v) => projectView(v, doc, s.items!)) : value;
  if (typeof value === 'object' && s.properties) {
    const record = value as Record<string, unknown>;
    return Object.fromEntries(
      Object.entries(s.properties).filter(([k]) => k in record).map(([k, child]) => [k, projectView(record[k], doc, child)]),
    );
  }
  return value;
}
