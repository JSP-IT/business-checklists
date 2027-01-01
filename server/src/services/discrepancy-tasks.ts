// Follow-up tasks from the discrepancies of a stock count: reads the file that Stock Counter exports (the format is in
// docs/discrepancy-tasks.md) and proposes a task for each discrepancy. The file comes from a person's own device and
// may have been changed on the way, so nothing in it is trusted.
import { z } from 'zod';
import type { Lang } from '../export/labels.ts';
import { HttpError } from '../http.ts';
import { MAX_IMPORT_TASKS, rfc3339, text } from '../validation.ts';

export const FILE_FORMAT = 'stock-counter-discrepancy-tasks';
/** The newest version of the file that this app reads. */
export const FILE_FORMAT_VERSION = 1;
export const SOURCE_APP = 'stock-counter';
/** The largest file, and with it the body limit of the preview. */
export const MAX_FILE_BYTES = 1024 * 1024;
/** Body limit of the import: the file and the edited texts of every task. */
export const IMPORT_BODY_LIMIT = 6 * 1024 * 1024;

/** One line of text: line breaks and repeated spaces become one space. */
export const line = (max: number) => text(max).transform((s) => s.replace(/\s+/g, ' '));
const optionalLine = (max: number) =>
  line(max)
    .nullish()
    .transform((s) => s ?? '');

/** The largest quantity of Stock Counter, one billion, in thousandths. */
const MAX_MILLI = 1_000_000_000_000;

/** A decimal number as a string with at most three decimals, such as "2.25", in whole thousandths. */
const quantity = z
  .string()
  .regex(/^-?\d{1,10}(\.\d{1,3})?$/, 'Expected a number with at most three decimals')
  .transform((s) => {
    const [whole = '0', decimals = ''] = s.replace('-', '').split('.');
    const milli = Number(whole) * 1000 + Number(decimals.padEnd(3, '0'));
    return s.startsWith('-') && milli !== 0 ? -milli : milli;
  });
const within = (max: number) => quantity.refine((milli) => Math.abs(milli) <= max, 'Too large');

/** The id of a discrepancy: the count's random id and the row's number in it. */
export const sourceId = z.string().regex(/^stock-counter:discrepancy:[0-9a-f]{32}-[1-9]\d{0,18}$/, 'Invalid sourceId');

const fileSchema = z.object({
  count: z.object({ name: optionalLine(100), completedAt: rfc3339 }),
  tasks: z
    .array(
      z
        .object({
          sourceId,
          product: z
            .object({ sku: optionalLine(100), barcode: optionalLine(100), name: optionalLine(300), location: optionalLine(100), unit: optionalLine(20) })
            .refine((p) => p.name !== '' || p.sku !== '' || p.barcode !== '', 'A name, SKU or barcode is required'),
          expected: within(MAX_MILLI).nullable(),
          counted: within(MAX_MILLI)
            .refine((milli) => milli >= 0, 'Must not be negative')
            .nullable(),
          difference: within(2 * MAX_MILLI),
        })
        .superRefine((d, ctx) => {
          const fail = (message: string) => ctx.addIssue({ code: 'custom', path: ['difference'], message });
          if (d.expected === null && d.counted === null) fail('Neither expected nor counted');
          else if (d.difference !== (d.counted ?? 0) - (d.expected ?? 0)) fail('Not the same as counted minus expected');
          else if (d.difference === 0 && d.expected !== null) fail('Not a discrepancy');
        }),
    )
    .min(1, 'No tasks')
    .max(MAX_IMPORT_TASKS, `At most ${MAX_IMPORT_TASKS} tasks`)
    .refine((tasks) => new Set(tasks.map((d) => d.sourceId)).size === tasks.length, 'The same sourceId twice'),
});

export type DiscrepancyFile = z.output<typeof fileSchema>;
export type Discrepancy = DiscrepancyFile['tasks'][number];

/**
 * Checks the whole file. Unknown fields are ignored, as a later version 1 may add some. Throws 400 with
 * `unsupported_format` (another kind of file), `unsupported_version` (from a newer Stock Counter) or `invalid_file`.
 */
export function parseDiscrepancyFile(file: unknown): DiscrepancyFile {
  const head = (typeof file === 'object' && file !== null ? file : {}) as Record<string, unknown>;
  if (head.format !== FILE_FORMAT) throw new HttpError(400, `Not a ${FILE_FORMAT} file`, 'unsupported_format');
  if (typeof head.formatVersion !== 'number' || !Number.isInteger(head.formatVersion) || head.formatVersion < 1) {
    throw new HttpError(400, 'formatVersion: Expected a whole number', 'invalid_file');
  }
  if (head.formatVersion > FILE_FORMAT_VERSION) {
    throw new HttpError(400, `This app reads version ${FILE_FORMAT_VERSION} of the file, not ${head.formatVersion}`, 'unsupported_version');
  }
  const parsed = fileSchema.safeParse(file);
  if (!parsed.success) {
    const issue = parsed.error.issues[0]!;
    throw new HttpError(400, `${issue.path.join('.')}: ${issue.message}`, 'invalid_file');
  }
  return parsed.data;
}

/** What to look into: stock that is missing, stock that is too much, or a product that was not on the list there. */
export type DiscrepancyKind = 'missing' | 'surplus' | 'not_listed';

export function kindOf(d: Discrepancy): DiscrepancyKind {
  if (d.expected === null) return 'not_listed';
  return d.difference < 0 ? 'missing' : 'surplus';
}

const TEXTS = {
  en: {
    missing: 'Investigate missing stock',
    surplus: 'Resolve an inventory discrepancy',
    not_listed: 'Check the storage location',
    checklist: 'Stock count discrepancies',
    count: 'Stock count',
    product: 'Product',
    sku: 'SKU',
    barcode: 'Barcode',
    location: 'Location',
    expected: 'Expected',
    counted: 'Counted',
    difference: 'Difference',
    notListed: 'not on the product list',
    notCounted: 'not counted',
  },
  fi: {
    missing: 'Selvitä puuttuva tavara',
    surplus: 'Selvitä varastopoikkeama',
    not_listed: 'Tarkista varastopaikka',
    checklist: 'Inventaarion poikkeamat',
    count: 'Inventaario',
    product: 'Tuote',
    sku: 'Tuotekoodi',
    barcode: 'Viivakoodi',
    location: 'Sijainti',
    expected: 'Odotettu',
    counted: 'Laskettu',
    difference: 'Erotus',
    notListed: 'ei tuotelistalla',
    notCounted: 'ei laskettu',
  },
} as const satisfies Record<Lang, Record<string, string>>;

export const shorten = (s: string, max: number) => (s.length <= max ? s : `${s.slice(0, max - 1).trimEnd()}…`);

/** A quantity for people: "2.25 kg", in Finnish "2,25 kg". */
export function quantityText(milli: number, unit: string, lang: Lang, signed = false): string {
  const digits = String(Math.abs(milli)).padStart(4, '0');
  const decimals = digits.slice(-3).replace(/0+$/, '');
  const number = digits.slice(0, -3) + (decimals ? (lang === 'fi' ? ',' : '.') + decimals : '');
  const sign = milli < 0 ? '−' : signed && milli > 0 ? '+' : '';
  return `${sign}${number}${unit ? ` ${unit}` : ''}`;
}

/** The title proposed for a new checklist of the count's tasks. */
export function proposedChecklistTitle(file: DiscrepancyFile, lang: Lang): string {
  const T = TEXTS[lang];
  return shorten(file.count.name ? `${T.checklist}: ${file.count.name}` : T.checklist, 200);
}

/** The task proposed for a discrepancy: what to do, and the facts as its instructions. The person may edit both. */
export function proposedTask(file: DiscrepancyFile, d: Discrepancy, lang: Lang): { title: string; instructions: string } {
  const T = TEXTS[lang];
  const p = d.product;
  const name = p.name || p.sku || p.barcode;
  const rows: [string, string][] = [
    [T.count, file.count.name],
    [T.product, name],
    [T.sku, p.sku],
    [T.barcode, p.barcode],
    [T.location, p.location],
    [T.expected, d.expected === null ? T.notListed : quantityText(d.expected, p.unit, lang)],
    [T.counted, d.counted === null ? T.notCounted : quantityText(d.counted, p.unit, lang)],
    [T.difference, quantityText(d.difference, p.unit, lang, true)],
  ];
  return {
    title: shorten(`${T[kindOf(d)]}: ${name}`, 300),
    instructions: rows
      .filter(([, value]) => value !== '')
      .map(([label, value]) => `${label}: ${value}`)
      .join('\n'),
  };
}
