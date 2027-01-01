// Tasks from the corrective actions of a security review: reads the file that Security Audit Toolkit exports (the format
// is in docs/corrective-actions.md) and proposes a task for each action. The file comes from a person's own device and
// may have been changed on the way, so nothing in it is trusted.
import { z } from 'zod';
import { formatDate, type Lang } from '../export/labels.ts';
import { HttpError } from '../http.ts';
import { httpUrl, isoDate, MAX_IMPORT_TASKS, rfc3339, text } from '../validation.ts';
import { line, shorten } from './discrepancy-tasks.ts';

export const FILE_FORMAT = 'business-suite/corrective-actions';
/** The newest version of the file that this app reads. */
export const FILE_VERSION = 1;
export const SOURCE_APP = 'security-audit-toolkit';

/** The longest instructions of a task; the file may have longer ones, which are shortened. */
const MAX_INSTRUCTIONS = 4000;
const MAX_FILE_INSTRUCTIONS = 8000;

const title = line(300).pipe(z.string().min(1));

const fileSchema = z.object({
  exportedAt: rfc3339,
  actions: z
    .array(
      z.object({
        // With the prefix of sourceIdOf at most 80 characters, like the ids of the suite's tasks.
        id: z.string().regex(/^[A-Za-z0-9_.:-]{1,50}$/),
        title,
        instructions: text(MAX_FILE_INSTRUCTIONS),
        dueOn: isoDate.nullish().transform((s) => s ?? null),
        severity: z.enum(['critical', 'high', 'medium', 'low']),
        risk: z.object({ number: z.number().int().positive(), title }),
        url: httpUrl(500)
          .nullish()
          .transform((s) => s ?? null),
      }),
    )
    .min(1)
    .max(MAX_IMPORT_TASKS)
    .refine((actions) => new Set(actions.map((a) => a.id)).size === actions.length),
});

export type ActionFile = z.output<typeof fileSchema>;
export type Action = ActionFile['actions'][number];

const TEXTS = {
  en: {
    checklist: 'Corrective actions of a security review',
    severity: { critical: 'Severity: critical', high: 'Severity: high', medium: 'Severity: medium', low: 'Severity: low' },
    risk: 'Risk',
    due: 'Due',
    action: 'Action',
    problems: {
      exportedAt: 'The time of saving is missing or wrong.',
      actions: 'The list of actions is missing.',
      none: 'There are no corrective actions in the file.',
      tooMany: `There are more than ${MAX_IMPORT_TASKS} actions in the file, and at most ${MAX_IMPORT_TASKS} can be imported at a time.`,
      twice: 'The same action is in the file twice.',
      action: 'this is not a corrective action.',
      id: 'the id must have 1 to 50 letters, digits or the marks . _ : -',
      title: 'the title must have 1 to 300 characters and no control characters.',
      instructions: `the instructions must be text of at most ${MAX_FILE_INSTRUCTIONS} characters and no control characters.`,
      dueOn: 'the due date must be a real date such as 2027-02-01.',
      severity: 'the severity must be critical, high, medium or low.',
      risk: 'the risk must have a whole number and a title of 1 to 300 characters.',
      url: 'the address must begin with http:// or https:// and have at most 500 characters.',
    },
  },
  fi: {
    checklist: 'Tietoturvakatselmuksen korjaavat toimenpiteet',
    severity: { critical: 'Vakavuus: kriittinen', high: 'Vakavuus: korkea', medium: 'Vakavuus: kohtalainen', low: 'Vakavuus: matala' },
    risk: 'Riski',
    due: 'Määräpäivä',
    action: 'Toimenpide',
    problems: {
      exportedAt: 'Tallennusaika puuttuu tai on virheellinen.',
      actions: 'Toimenpiteiden luettelo puuttuu.',
      none: 'Tiedostossa ei ole korjaavia toimenpiteitä.',
      tooMany: `Tiedostossa on yli ${MAX_IMPORT_TASKS} toimenpidettä, ja kerralla voi tuoda enintään ${MAX_IMPORT_TASKS}.`,
      twice: 'Sama toimenpide on tiedostossa kahdesti.',
      action: 'tämä ei ole korjaava toimenpide.',
      id: 'tunnisteessa pitää olla 1–50 kirjainta, numeroa tai merkkiä . _ : -',
      title: 'otsikossa pitää olla 1–300 merkkiä eikä ohjausmerkkejä.',
      instructions: `ohjeen pitää olla tekstiä, enintään ${MAX_FILE_INSTRUCTIONS} merkkiä eikä ohjausmerkkejä.`,
      dueOn: 'määräpäivän pitää olla oikea päivä, esimerkiksi 2027-02-01.',
      severity: 'vakavuuden pitää olla critical, high, medium tai low.',
      risk: 'riskillä pitää olla kokonaisluku numerona ja 1–300 merkin otsikko.',
      url: 'osoitteen alussa pitää olla http:// tai https://, ja siinä saa olla enintään 500 merkkiä.',
    },
  },
} as const satisfies Record<Lang, unknown>;

/** What is wrong with the file, as a sentence for the person who chose it. */
function problemText(issue: z.core.$ZodIssue, lang: Lang): string {
  const T = TEXTS[lang];
  const P = T.problems;
  const [top, index, field] = issue.path;
  if (top !== 'actions') return P.exportedAt;
  if (typeof index === 'number') {
    const problem = typeof field === 'string' && Object.hasOwn(P, field) ? P[field as keyof typeof P] : P.action;
    return `${T.action} ${index + 1}: ${problem}`;
  }
  if (issue.code === 'too_small') return P.none;
  if (issue.code === 'too_big') return P.tooMany;
  return issue.code === 'custom' ? P.twice : P.actions;
}

/**
 * Checks the whole file. Unknown fields are ignored, as a later version 1 may add some. Throws 400 with
 * `unsupported_format` (another kind of file or source), `unsupported_version` (from a newer Security Audit Toolkit),
 * `invalid_file` (no version) or `invalid_actions`, whose message is a sentence in the person's language.
 */
export function parseActionFile(file: unknown, lang: Lang): ActionFile {
  const head = (typeof file === 'object' && file !== null ? file : {}) as Record<string, unknown>;
  if (head.format !== FILE_FORMAT || head.source !== SOURCE_APP) throw new HttpError(400, `Not a ${FILE_FORMAT} file of ${SOURCE_APP}`, 'unsupported_format');
  if (typeof head.version !== 'number' || !Number.isInteger(head.version) || head.version < 1) {
    throw new HttpError(400, 'version: Expected a whole number', 'invalid_file');
  }
  if (head.version > FILE_VERSION) {
    throw new HttpError(400, `This app reads version ${FILE_VERSION} of the file, not ${head.version}`, 'unsupported_version');
  }
  const parsed = fileSchema.safeParse(file);
  if (!parsed.success) throw new HttpError(400, problemText(parsed.error.issues[0]!, lang), 'invalid_actions');
  return parsed.data;
}

/** The id that the imported task keeps: the same action in a newer file has the same one. */
export const sourceIdOf = (action: Action) => `${SOURCE_APP}:action:${action.id}`;

/** The title proposed for a new checklist of the actions. */
export const proposedChecklistTitle = (lang: Lang) => TEXTS[lang].checklist;

/**
 * The task proposed for an action: its own texts, and after the instructions the severity, the risk and the due date,
 * because only a whole checklist has a due date here. The person may edit both. Instructions that do not fit are
 * shortened, never the facts after them.
 */
export function proposedTask(action: Action, lang: Lang): { title: string; instructions: string; shortened: boolean } {
  const T = TEXTS[lang];
  const facts = [T.severity[action.severity], `${T.risk} R-${action.risk.number}: ${action.risk.title}`];
  if (action.dueOn) facts.push(`${T.due}: ${formatDate(action.dueOn, lang)}`);
  const end = facts.join('\n');
  const room = MAX_INSTRUCTIONS - end.length - 2;
  return {
    title: action.title,
    instructions: action.instructions ? `${shorten(action.instructions, room)}\n\n${end}` : end,
    shortened: action.instructions.length > room,
  };
}
