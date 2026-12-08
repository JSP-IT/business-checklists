export type Lang = 'en' | 'fi';

const en = {
  checklist: 'Checklist',
  category: 'Category',
  responsible: 'Responsible',
  unassigned: 'Shared (anyone on the team)',
  due: 'Due',
  status: 'Status',
  progress: 'Progress',
  template: 'Template',
  source: 'Source',
  version: 'version',
  completedBy: 'Completed by',
  completedAt: 'Completed',
  cancelledBy: 'Cancelled by',
  completionNote: 'Completion note',
  items: 'Items',
  item: 'Item',
  result: 'Result',
  doneBy: 'Done by',
  note: 'Note',
  comments: 'Comments',
  optional: 'optional',
  none: 'None.',
  generated: 'Generated',
  page: 'Page',
  of: 'of',
  itemsDone: '{done} of {total} done',
  state: { open: 'Open', overdue: 'Overdue', completed: 'Completed', cancelled: 'Cancelled' },
  itemState: { done: 'Done', pending: 'Pending', overdue: 'Overdue', skipped: 'Not done' },
  csv: {
    id: 'Checklist ID',
    title: 'Checklist',
    category: 'Category',
    responsible: 'Responsible',
    dueDate: 'Due date',
    status: 'Status',
    completedAt: 'Completed at',
    completedBy: 'Completed by',
    templateVersion: 'Template version',
    position: 'Item no.',
    item: 'Item',
    required: 'Required',
    done: 'Done',
    doneBy: 'Done by',
    doneAt: 'Done at',
    note: 'Item note',
    completionNote: 'Completion note',
    yes: 'yes',
    no: 'no',
  },
} as const;

type Labels = {
  [K in keyof typeof en]: (typeof en)[K] extends string ? string : { [P in keyof (typeof en)[K]]: string };
};

const fi: Labels = {
  checklist: 'Tarkistuslista',
  category: 'Kategoria',
  responsible: 'Vastuuhenkilö',
  unassigned: 'Yhteinen (kuka tahansa tiimistä)',
  due: 'Määräpäivä',
  status: 'Tila',
  progress: 'Edistyminen',
  template: 'Pohja',
  source: 'Lähde',
  version: 'versio',
  completedBy: 'Kuittaaja',
  completedAt: 'Valmistunut',
  cancelledBy: 'Peruja',
  completionNote: 'Kuittausmerkintä',
  items: 'Tehtävät',
  item: 'Tehtävä',
  result: 'Tulos',
  doneBy: 'Tekijä',
  note: 'Huomio',
  comments: 'Kommentit',
  optional: 'valinnainen',
  none: 'Ei merkintöjä.',
  generated: 'Luotu',
  page: 'Sivu',
  of: '/',
  itemsDone: '{done}/{total} tehty',
  state: { open: 'Avoin', overdue: 'Myöhässä', completed: 'Valmis', cancelled: 'Peruttu' },
  itemState: { done: 'Tehty', pending: 'Odottaa', overdue: 'Myöhässä', skipped: 'Ei tehty' },
  csv: {
    id: 'Listan tunniste',
    title: 'Tarkistuslista',
    category: 'Kategoria',
    responsible: 'Vastuuhenkilö',
    dueDate: 'Määräpäivä',
    status: 'Tila',
    completedAt: 'Valmistunut',
    completedBy: 'Kuittaaja',
    templateVersion: 'Pohjan versio',
    position: 'Tehtävän nro',
    item: 'Tehtävä',
    required: 'Pakollinen',
    done: 'Tehty',
    doneBy: 'Tekijä',
    doneAt: 'Tehty klo',
    note: 'Tehtävän huomio',
    completionNote: 'Kuittausmerkintä',
    yes: 'kyllä',
    no: 'ei',
  },
};

export function labels(lang: Lang): Labels {
  return lang === 'fi' ? fi : en;
}

export function fill(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
}

/** Formats YYYY-MM-DD for display: 2026-03-09 → "9.3.2026" (fi) or "9 Mar 2026" (en). */
export function formatDate(date: string, lang: Lang): string {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  if (lang === 'fi') return `${d}.${m}.${y}`;
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${d} ${months[m - 1]} ${y}`;
}

/** A UTC timestamp as local date and time in the server time zone: "9.3.2026 14.05" (fi) or "9 Mar 2026 14:05" (en). */
export function formatDateTime(iso: string, lang: Lang): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${formatDate(date, lang)} ${lang === 'fi' ? `${hh}.${mm}` : `${hh}:${mm}`}`;
}

/** Local "YYYY-MM-DD HH:MM" for spreadsheets, which sort and parse it reliably. */
export function sortableDateTime(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
