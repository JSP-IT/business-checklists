/**
 * Loads sample data into an empty database: four users, five categories, seven checklist templates with
 * recurring schedules, and two weeks of completion history. Dates are relative to today, so the dashboard always
 * shows work due today, an overdue checklist and recent completions.
 *
 *   npm run seed                     # English sample data, DATABASE_PATH (default ./data/business-checklists.db)
 *   npm run seed -- --lang fi        # Finnish sample data
 *   npm run seed -- --force          # also when users already exist (adds templates and history only)
 *
 * The command-line entry point is seed-cli.ts.
 *
 * Sample accounts (change or disable them before real use):
 *   admin@example.com    / admin-demo-2026     (administrator)
 *   manager@example.com  / manager-demo-2026   (manager)
 *   employee@example.com / employee-demo-2026  (employee)
 *   jari@example.com     / employee-demo-2026  (employee)
 */
import { transaction, type Db } from './db/database.ts';
import { hashPassword } from './auth/password.ts';
import { addDays, localDate } from './services/dates.ts';
import {
  CategoryService,
  ChecklistService,
  ScheduleService,
  TemplateService,
  type Actor,
  type CategoryColor,
  type ScheduleInput,
  type TemplateItemInput,
} from './services/checklists.ts';
import type { Lang } from './export/labels.ts';

export const SAMPLE_USERS = [
  { email: 'admin@example.com', name: 'Aino Virtanen', password: 'admin-demo-2026', role: 'admin' },
  { email: 'manager@example.com', name: 'Mikko Laine', password: 'manager-demo-2026', role: 'manager' },
  { email: 'employee@example.com', name: 'Sara Nieminen', password: 'employee-demo-2026', role: 'employee' },
  { email: 'jari@example.com', name: 'Jari Koski', password: 'employee-demo-2026', role: 'employee' },
] as const;

export type Text = readonly [en: string, fi: string];
export type ItemDef = readonly [title: Text, instructions?: Text, required?: boolean];

export interface TemplateDef {
  key: string;
  category: number;
  title: Text;
  description: Text;
  items: ItemDef[];
}

export const CATEGORIES: { name: Text; color: CategoryColor }[] = [
  { name: ['Opening and closing', 'Avaus ja sulkeminen'], color: 'teal' },
  { name: ['Office maintenance', 'Toimiston ylläpito'], color: 'blue' },
  { name: ['Quality assurance', 'Laadunvarmistus'], color: 'purple' },
  { name: ['Administration', 'Hallinto'], color: 'amber' },
  { name: ['Workplace safety', 'Työturvallisuus'], color: 'rose' },
];

const OPENING_V1: ItemDef[] = [
  [['Disarm the alarm and unlock the staff entrance', 'Kytke hälytys pois ja avaa henkilökunnan sisäänkäynti']],
  [['Switch on lights, ventilation and the coffee machines', 'Kytke valot, ilmanvaihto ja kahvinkeittimet päälle']],
  [
    ['Check fridge and freezer temperatures', 'Tarkista kylmälaitteiden lämpötilat'],
    [
      'Fridges at most +6 °C, freezers at most −18 °C. Write the readings in the item note.',
      'Jääkaapit enintään +6 °C, pakastimet enintään −18 °C. Kirjaa lukemat tehtävän huomioon.',
    ],
  ],
  [['Fill the display counter with today’s products', 'Täytä myyntivitriini päivän tuotteilla']],
  [['Wipe the tables and check the customer toilet', 'Pyyhi pöydät ja tarkista asiakas-WC'], undefined, false],
  [['Unlock the front door at opening time', 'Avaa ulko-ovi aukeamisaikaan']],
];

export const TEMPLATES: TemplateDef[] = [
  {
    key: 'opening',
    category: 0,
    title: ['Opening procedure', 'Aamun avausrutiini'],
    description: ['Every morning before the café opens at 7.00.', 'Joka aamu ennen kahvilan avaamista klo 7.00.'],
    items: [
      ...OPENING_V1.slice(0, 3),
      [
        ['Count the cash float', 'Laske kassan vaihtorahat'],
        ['The float is €150. Report any difference to the manager.', 'Vaihtokassa on 150 €. Ilmoita erotuksesta esihenkilölle.'],
      ],
      ...OPENING_V1.slice(3),
    ],
  },
  {
    key: 'closing',
    category: 0,
    title: ['Closing procedure', 'Illan sulkemisrutiini'],
    description: ['After the last customer has left.', 'Kun viimeinen asiakas on lähtenyt.'],
    items: [
      [['Lock the front door and turn the sign to “Closed”', 'Lukitse ulko-ovi ja käännä kyltti ”Suljettu”']],
      [['Record leftover products as waste', 'Kirjaa jäljelle jääneet tuotteet hävikiksi'], ['Use the waste sheet in the back office.', 'Käytä takahuoneen hävikkilistaa.']],
      [['Clean the coffee machines and empty the grounds', 'Puhdista kahvinkeittimet ja tyhjennä porot']],
      [['Close the till and put the takings in the safe', 'Sulje kassa ja vie päivän tilitys kassakaappiin']],
      [['Take out the rubbish and recycling', 'Vie roskat ja kierrätysjakeet']],
      [['Switch off appliances and lights, set the alarm', 'Sammuta laitteet ja valot, kytke hälytys']],
    ],
  },
  {
    key: 'office',
    category: 1,
    title: ['Weekly office maintenance', 'Toimiston viikkohuolto'],
    description: ['Keeps the back office and break room in working order.', 'Pitää takahuoneen ja taukotilan käyttökunnossa.'],
    items: [
      [['Check printer paper and toner', 'Tarkista tulostimen paperi ja väriaine']],
      [['Water the plants', 'Kastele kasvit'], undefined, false],
      [['Empty and clean the break-room fridge', 'Tyhjennä ja puhdista taukotilan jääkaappi'], ['Throw away anything unlabelled or past its date.', 'Heitä pois nimeämättömät ja vanhentuneet tuotteet.']],
      [['Order office and cleaning supplies that are running low', 'Tilaa vähissä olevat toimisto- ja siivoustarvikkeet']],
      [['Back up the till and booking computer', 'Varmuuskopioi kassa- ja varaustietokone']],
    ],
  },
  {
    key: 'quality',
    category: 2,
    title: ['Weekly quality check', 'Viikoittainen laatutarkastus'],
    description: ['Spot checks of products and hygiene, done by the shift manager.', 'Tuotteiden ja hygienian pistokokeet, vuoropäällikkö tekee.'],
    items: [
      [['Taste-test today’s pastries against the recipe cards', 'Maista päivän leivonnaiset ja vertaa reseptikortteihin']],
      [['Check best-before dates in storage', 'Tarkista varaston parasta ennen -päiväykset']],
      [['Verify allergen labels in the display counter', 'Varmista vitriinin allergeenimerkinnät']],
      [['Review customer feedback from the past week', 'Käy läpi viikon asiakaspalaute'], ['Note recurring issues in the comments.', 'Kirjaa toistuvat asiat kommentteihin.']],
    ],
  },
  {
    key: 'admin',
    category: 3,
    title: ['Monthly administration', 'Kuukauden hallintotehtävät'],
    description: ['Bookkeeping and HR routines at the start of each month.', 'Kirjanpidon ja henkilöstöhallinnon rutiinit kuun alussa.'],
    items: [
      [['Send last month’s receipts to the accountant', 'Toimita edellisen kuun kuitit tilitoimistoon']],
      [['Approve working hours for payroll', 'Hyväksy työtunnit palkanlaskentaan']],
      [['Check unpaid invoices and send reminders', 'Tarkista avoimet laskut ja lähetä muistutukset']],
      [['Review supplier contracts and price changes', 'Käy läpi toimittajasopimukset ja hintamuutokset'], undefined, false],
      [['Update the staff rota for next month', 'Päivitä seuraavan kuun työvuorolista']],
    ],
  },
  {
    key: 'safety',
    category: 4,
    title: ['Workplace safety inspection', 'Työturvallisuustarkastus'],
    description: ['Quarterly walk-through of the premises.', 'Tilojen läpikäynti neljännesvuosittain.'],
    items: [
      [['Emergency exits are unobstructed and signs are lit', 'Hätäuloskäynnit ovat esteettömiä ja opasteet palavat']],
      [['Fire extinguishers and fire blanket are in place and inspected', 'Sammuttimet ja sammutuspeite ovat paikallaan ja tarkastettuja'], ['Check the inspection tag date.', 'Tarkista tarkastuslipukkeen päiväys.']],
      [['First-aid kit is complete', 'Ensiapulaukku on täydellinen']],
      [['Floors are dry and mats lie flat', 'Lattiat ovat kuivia ja matot suorassa']],
      [['Kitchen knives and slicers are stored safely', 'Veitset ja leikkurit säilytetään turvallisesti']],
      [['Electrical cords and sockets are undamaged', 'Sähköjohdot ja pistorasiat ovat ehjiä']],
    ],
  },
  {
    key: 'annual',
    category: 4,
    title: ['Annual safety equipment check', 'Turvalaitteiden vuositarkastus'],
    description: ['Book the service visits and check the documents.', 'Varaa huoltokäynnit ja tarkista asiakirjat.'],
    items: [
      [['Book the fire extinguisher service', 'Varaa sammuttimien huolto']],
      [['Test the smoke detectors', 'Testaa palovaroittimet']],
      [['Update the rescue plan and walk it through with staff', 'Päivitä pelastussuunnitelma ja käy se läpi henkilökunnan kanssa']],
    ],
  },
];

export async function seed(db: Db, now = new Date(), opts: { force?: boolean; lang?: Lang } = {}): Promise<void> {
  const lang = opts.lang ?? 'en';
  const L = (t: Text) => (lang === 'fi' ? t[1] : t[0]);
  const { n } = db.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number };
  if (n > 0 && !opts.force) throw new Error('Database already has users. Use --force to add sample templates anyway.');
  const hashes = await Promise.all(SAMPLE_USERS.map((u) => hashPassword(u.password)));
  const today = localDate(now);
  const day = (offset: number) => addDays(today, offset);
  // Timestamps at a given local time on a given day.
  const at = (date: string, hh: number, mm: number) => {
    const [y, m, d] = date.split('-').map(Number) as [number, number, number];
    return new Date(y, m - 1, d, hh, mm).toISOString();
  };

  transaction(db, () => {
    const ts = now.toISOString();
    let users: Actor[];
    if (n === 0) {
      users = SAMPLE_USERS.map((u, i) => {
        const r = db
          .prepare('INSERT INTO users (email, name, password_hash, role, locale, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
          .run(u.email, u.name, hashes[i]!, u.role, lang, ts, ts);
        return { id: Number(r.lastInsertRowid), name: u.name, role: u.role };
      });
      db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('organizationName', ?)").run('Kaneli Bakery Oy');
    } else {
      users = db.prepare('SELECT id, name, role FROM users WHERE disabled = 0 ORDER BY id LIMIT 4').all() as unknown as Actor[];
      while (users.length < 4) users.push(users[0]!);
    }
    const [aino, mikko, sara, jari] = users as [Actor, Actor, Actor, Actor];

    const clock = () => now;
    const todayFn = () => today;
    const categories = new CategoryService(db, clock);
    const templates = new TemplateService(db, clock);
    const schedules = new ScheduleService(db, clock, todayFn);
    const checklists = new ChecklistService(db, clock, todayFn, templates, schedules);

    const categoryIds = CATEGORIES.map((c) => {
      const name = L(c.name);
      const existing = db.prepare('SELECT id FROM categories WHERE name = ?').get(name) as { id: number } | undefined;
      return existing?.id ?? categories.save({ name, color: c.color }).id;
    });
    const items = (defs: ItemDef[]): TemplateItemInput[] =>
      defs.map(([title, instructions, required]) => ({ title: L(title), instructions: instructions ? L(instructions) : '', required: required ?? true }));
    const templateIds: Record<string, number> = {};
    for (const t of TEMPLATES) {
      const input = { title: L(t.title), description: L(t.description), categoryId: categoryIds[t.category]!, items: items(t.items) };
      // The opening procedure starts from an older version, so the sample shows template versioning.
      templateIds[t.key] = t.key === 'opening' ? templates.create({ ...input, items: items(OPENING_V1) }, mikko) : templates.create(input, mikko);
    }

    const weekdays = [1, 2, 3, 4, 5, 6];
    const rule = (r: Partial<ScheduleInput> & Pick<ScheduleInput, 'frequency'>): ScheduleInput => ({
      interval: 1,
      weekdays: [],
      monthDay: null,
      month: null,
      startDate: day(-60),
      endDate: null,
      dueOffsetDays: 0,
      assigneeId: null,
      active: true,
      ...r,
    });
    const scheduleIds = {
      opening: schedules.save(templateIds.opening!, rule({ frequency: 'weekly', weekdays, assigneeId: sara.id })).id,
      closing: schedules.save(templateIds.closing!, rule({ frequency: 'weekly', weekdays })).id,
      office: schedules.save(templateIds.office!, rule({ frequency: 'weekly', weekdays: [5], dueOffsetDays: 2, assigneeId: jari.id })).id,
      quality: schedules.save(templateIds.quality!, rule({ frequency: 'weekly', weekdays: [3], dueOffsetDays: 1, assigneeId: mikko.id })).id,
      admin: schedules.save(templateIds.admin!, rule({ frequency: 'monthly', monthDay: 1, dueOffsetDays: 7, assigneeId: mikko.id })).id,
      safety: schedules.save(templateIds.safety!, rule({ frequency: 'monthly', interval: 3, monthDay: 15, startDate: '2026-01-15', dueOffsetDays: 14, assigneeId: mikko.id })).id,
    };
    schedules.save(templateIds.annual!, rule({ frequency: 'yearly', month: 2, monthDay: 1, startDate: '2026-02-01', dueOffsetDays: 30, assigneeId: aino.id }));

    // History: the checklists of the past two weeks, mostly completed on time.
    const history: { key: keyof typeof scheduleIds; date: string; dueOffset: number; assignee: Actor | null }[] = [];
    for (let offset = -14; offset <= -1; offset++) {
      const date = day(offset);
      const wd = new Date(`${date}T00:00:00Z`).getUTCDay() || 7;
      if (wd <= 6) {
        history.push({ key: 'opening', date, dueOffset: 0, assignee: sara });
        history.push({ key: 'closing', date, dueOffset: 0, assignee: null });
      }
      if (wd === 5) history.push({ key: 'office', date, dueOffset: 2, assignee: jari });
      if (wd === 3) history.push({ key: 'quality', date, dueOffset: 1, assignee: mikko });
    }
    const firstOfMonth = `${today.slice(0, 8)}01`;
    const lastMonth = addDays(firstOfMonth, -1).slice(0, 8) + '01';
    history.push({ key: 'admin', date: lastMonth, dueOffset: 7, assignee: mikko });

    const markDone = (checklistId: number, by: Actor, date: string, skip: (pos: number) => boolean, startMinutes: number) => {
      const rows = db.prepare('SELECT id, position FROM checklist_items WHERE checklist_id = ? ORDER BY position').all(checklistId) as {
        id: number;
        position: number;
      }[];
      rows.forEach((r, i) => {
        if (skip(r.position)) return;
        const minutes = startMinutes + i * 4;
        db.prepare('UPDATE checklist_items SET done = 1, done_at = ?, done_by = ?, done_by_name = ? WHERE id = ?').run(
          at(date, Math.floor(minutes / 60), minutes % 60),
          by.id,
          by.name,
          r.id,
        );
      });
      return at(date, Math.floor((startMinutes + rows.length * 4) / 60), (startMinutes + rows.length * 4) % 60);
    };

    let versionBumped = false;
    for (const h of history) {
      if (!versionBumped && h.key === 'opening' && h.date >= day(-7)) {
        const t = TEMPLATES.find((x) => x.key === 'opening')!;
        templates.update(templateIds.opening!, { title: L(t.title), description: L(t.description), categoryId: categoryIds[0]!, items: items(t.items) }, mikko);
        versionBumped = true;
      }
      const id = checklists.create(
        templateIds[h.key]!,
        { dueDate: addDays(h.date, h.dueOffset), assigneeId: h.assignee?.id ?? null, scheduleId: scheduleIds[h.key], occurrenceDate: h.date },
        null,
      )!;
      // Yesterday's closing checklist was left unfinished: it shows as overdue.
      if (h.key === 'closing' && h.date === day(-1)) {
        markDone(id, jari, h.date, (pos) => pos >= 3, 21 * 60 + 5);
        continue;
      }
      const worker = h.assignee ?? (h.date.endsWith('2') || h.date.endsWith('6') ? sara : jari);
      const start = h.key === 'opening' ? 6 * 60 + 25 : h.key === 'closing' ? 21 * 60 + 5 : 13 * 60;
      const optionalSkipped = h.key === 'office' && h.date < day(-7);
      const completedAt = markDone(id, worker, h.date, (pos) => optionalSkipped && pos === 1, start);
      const note =
        h.key === 'quality'
          ? lang === 'fi'
            ? 'Kaikki kunnossa. Korvapuustien kanelitäyte hieman niukka, kerrottu leipojalle.'
            : 'All fine. Cinnamon buns slightly light on filling, told the baker.'
          : '';
      db.prepare(
        `UPDATE checklists SET status = 'completed', completion_note = ?, completed_at = ?, completed_by = ?, completed_by_name = ?,
           created_at = ?, updated_at = ? WHERE id = ?`,
      ).run(note, completedAt, worker.id, worker.name, at(h.date, 5, 0), completedAt, id);
      if (h.key === 'opening') {
        db.prepare("UPDATE checklist_items SET note = ? WHERE checklist_id = ? AND position = 2").run(
          lang === 'fi' ? 'Jääkaapit +4 °C, pakastin −20 °C' : 'Fridges +4 °C, freezer −20 °C',
          id,
        );
      }
    }

    // Today's scheduled checklists, then some progress on the opening procedure.
    checklists.generateDue();
    const opening = db
      .prepare("SELECT id FROM checklists WHERE schedule_id = ? AND occurrence_date = ?")
      .get(scheduleIds.opening, today) as { id: number } | undefined;
    if (opening) {
      markDone(opening.id, sara, today, (pos) => pos >= 3, 6 * 60 + 30);
      db.prepare('INSERT INTO comments (checklist_id, user_id, author_name, body, created_at) VALUES (?, ?, ?, ?, ?)').run(
        opening.id,
        sara.id,
        sara.name,
        lang === 'fi' ? 'Kahvimyllyn terät alkavat olla tylsät, pitäisikö tilata uudet?' : 'The coffee grinder burrs are getting dull, should we order new ones?',
        at(today, 6, 48),
      );
    }

    // A one-off checklist started by hand for this month's administration, if the schedule has not created it.
    const adminThisMonth = db.prepare('SELECT 1 FROM checklists WHERE template_id = ? AND occurrence_date = ?').get(templateIds.admin!, firstOfMonth);
    if (!adminThisMonth) checklists.create(templateIds.admin!, { dueDate: day(5), assigneeId: mikko.id }, mikko);
  });
}
