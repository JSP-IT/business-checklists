import type { ChecklistDetail } from '../services/checklists.ts';
import { labels, sortableDateTime, type Lang } from './labels.ts';

/**
 * Quotes a CSV field. Values that a spreadsheet would treat as a formula (starting with = + - @, tab or carriage
 * return) are prefixed with an apostrophe so opening the file never runs anything (CSV injection).
 */
export function csvField(value: string | number | null, delimiter: string): string {
  let s = value === null ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  if (s.includes(delimiter) || /["\r\n]/.test(s)) s = `"${s.replace(/"/g, '""')}"`;
  return s;
}

/**
 * Completed checklists as CSV, one row per item. Finnish uses a semicolon delimiter (the comma is the decimal
 * separator there), English a comma. Starts with a UTF-8 byte order mark so Excel detects the encoding.
 */
export function checklistsToCsv(checklists: ChecklistDetail[], lang: Lang): string {
  const L = labels(lang).csv;
  const S = labels(lang).state;
  const d = lang === 'fi' ? ';' : ',';
  const header = [
    L.id, L.title, L.category, L.responsible, L.dueDate, L.status, L.completedAt, L.completedBy, L.templateVersion,
    L.position, L.item, L.required, L.done, L.doneBy, L.doneAt, L.note, L.completionNote,
  ];
  const lines = [header.map((h) => csvField(h, d)).join(d)];
  for (const c of checklists) {
    for (const i of c.items) {
      lines.push(
        [
          c.id,
          c.title,
          c.categoryName ?? '',
          c.assigneeName ?? '',
          c.dueDate,
          S[c.state],
          sortableDateTime(c.completedAt),
          c.completedByName,
          c.templateVersion ?? '',
          i.position + 1,
          i.title,
          i.required ? L.yes : L.no,
          i.done ? L.yes : L.no,
          i.doneByName,
          sortableDateTime(i.doneAt),
          i.note,
          c.completionNote,
        ]
          .map((v) => csvField(v, d))
          .join(d),
      );
    }
  }
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}
