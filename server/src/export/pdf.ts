import PDFDocument from 'pdfkit';
import type { ChecklistDetail } from '../services/checklists.ts';
import { suiteAppName } from '../services/suite-apps.ts';
import { APP_NAMES } from '../services/suite-summary.ts';
import { fill, formatDate, formatDateTime, labels, type Lang } from './labels.ts';

const COLORS = {
  ink: '#1c2533',
  muted: '#5b6776',
  accent: '#0f5e57',
  rule: '#d5dbe3',
  band: '#eef4f3',
  overdue: '#b42318',
  done: '#1b7a43',
};

const MARGIN = 56;

/**
 * Renders a checklist with its item results as an A4 PDF, suitable as a completion record. Uses the built-in
 * Helvetica family, whose WinAnsi encoding covers Finnish and other Western European characters; other characters
 * are replaced so the document always renders.
 */
export function checklistToPdf(c: ChecklistDetail, lang: Lang, organizationName: string, generatedAt: Date): Promise<Buffer> {
  const L = labels(lang);
  const doc = new PDFDocument({
    size: 'A4',
    margins: { top: MARGIN, bottom: MARGIN + 18, left: MARGIN, right: MARGIN },
    bufferPages: true,
    info: { Title: `${L.checklist}: ${safe(c.title)}`, Author: safe(organizationName) || APP_NAMES[lang], Creator: APP_NAMES[lang] },
    lang: lang === 'fi' ? 'fi-FI' : 'en-GB',
  });
  const chunks: Buffer[] = [];
  doc.on('data', (chunk: Buffer) => chunks.push(chunk));
  const done = new Promise<Buffer>((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });

  const width = doc.page.width - MARGIN * 2;

  if (organizationName) {
    doc.font('Helvetica').fontSize(9).fillColor(COLORS.muted).text(safe(organizationName).toUpperCase(), { characterSpacing: 1 });
    doc.moveDown(0.3);
  }
  doc.font('Helvetica').fontSize(10).fillColor(COLORS.accent).text(L.checklist.toUpperCase(), { characterSpacing: 1.2 });
  doc.font('Helvetica-Bold').fontSize(20).fillColor(COLORS.ink).text(safe(c.title));
  doc.moveDown(0.6);

  // Facts
  const facts: [string, string][] = [
    [L.status, L.state[c.state]],
    [L.due, formatDate(c.dueDate, lang)],
    [L.responsible, c.assigneeName ? safe(c.assigneeName) : L.unassigned],
  ];
  if (c.categoryName) facts.push([L.category, safe(c.categoryName)]);
  facts.push([L.progress, fill(L.itemsDone, { done: c.doneCount, total: c.itemCount })]);
  if (c.completedAt) {
    facts.push([
      c.status === 'cancelled' ? L.cancelledBy : L.completedBy,
      `${safe(c.completedByName)}, ${formatDateTime(c.completedAt, lang)}`,
    ]);
  }
  if (c.templateVersion) facts.push([L.template, `${L.version} ${c.templateVersion}`]);
  if (c.source) facts.push([L.source, safe([suiteAppName(c.source.app, lang), c.source.title].filter(Boolean).join(': '))]);
  const factsTop = doc.y;
  const rowH = 18;
  doc.rect(MARGIN, factsTop, width, facts.length * rowH + 10).fill(COLORS.band);
  facts.forEach(([k, v], i) => {
    const y = factsTop + 6 + i * rowH;
    doc.font('Helvetica-Bold').fontSize(9.5).fillColor(COLORS.muted).text(k, MARGIN + 10, y, { width: 110 });
    const color = k === L.status ? (c.state === 'overdue' ? COLORS.overdue : c.state === 'completed' ? COLORS.done : COLORS.ink) : COLORS.ink;
    doc.font('Helvetica').fontSize(10).fillColor(color).text(v, MARGIN + 125, y, { width: width - 135, height: rowH, ellipsis: true });
  });
  doc.x = MARGIN;
  doc.y = factsTop + facts.length * rowH + 22;

  const heading = (title: string) => {
    ensureSpace(doc, 60);
    doc.moveDown(0.4);
    doc.font('Helvetica-Bold').fontSize(13).fillColor(COLORS.accent).text(title, MARGIN, doc.y, { width });
    const y = doc.y + 2;
    doc.moveTo(MARGIN, y).lineTo(MARGIN + width, y).lineWidth(0.7).strokeColor(COLORS.rule).stroke();
    doc.y = y + 6;
  };
  const para = (s: string, opts: { color?: string; size?: number; indent?: number } = {}) => {
    doc
      .font('Helvetica')
      .fontSize(opts.size ?? 10.5)
      .fillColor(opts.color ?? COLORS.ink)
      .text(safe(s), MARGIN + (opts.indent ?? 0), doc.y, { width: width - (opts.indent ?? 0), lineGap: 2 });
  };

  if (c.description) {
    doc.moveDown(0.2);
    para(c.description, { color: COLORS.muted });
  }

  heading(L.items);
  itemsTable(doc, c, lang, width);

  if (c.completionNote) {
    heading(L.completionNote);
    para(c.completionNote);
  }

  if (c.comments.length) {
    heading(L.comments);
    for (const cm of c.comments) {
      ensureSpace(doc, 36);
      doc.font('Helvetica-Bold').fontSize(9.5).fillColor(COLORS.muted).text(`${safe(cm.authorName)}  ·  ${formatDateTime(cm.createdAt, lang)}`, MARGIN, doc.y, { width });
      para(cm.body);
      doc.moveDown(0.4);
    }
  }

  // Footer on every page
  const range = doc.bufferedPageRange();
  const stamp = `${L.generated} ${formatDateTime(generatedAt.toISOString(), lang)}`;
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    const y = doc.page.height - MARGIN + 4;
    doc.page.margins.bottom = 0;
    doc.moveTo(MARGIN, y - 6).lineTo(doc.page.width - MARGIN, y - 6).lineWidth(0.5).strokeColor(COLORS.rule).stroke();
    doc.font('Helvetica').fontSize(8.5).fillColor(COLORS.muted);
    doc.text(`${safe(c.title)}  ·  ${formatDate(c.dueDate, lang)}`, MARGIN, y, { width: width * 0.55, lineBreak: false, ellipsis: true });
    doc.text(`${stamp}  ·  ${L.page} ${i + 1} ${L.of} ${range.count}`, MARGIN + width * 0.4, y, { width: width * 0.6, align: 'right', lineBreak: false });
  }

  doc.end();
  return done;
}

function itemsTable(doc: PDFKit.PDFDocument, c: ChecklistDetail, lang: Lang, width: number): void {
  const L = labels(lang);
  const cols = [
    { title: '#', w: 24 },
    { title: L.item, w: width - 24 - 70 - 130 },
    { title: L.result, w: 70 },
    { title: L.doneBy, w: 130 },
  ];
  const drawHeader = () => {
    const y = doc.y;
    doc.rect(MARGIN, y, width, 18).fill(COLORS.accent);
    let x = MARGIN;
    doc.font('Helvetica-Bold').fontSize(9).fillColor('#ffffff');
    for (const col of cols) {
      doc.text(col.title, x + 5, y + 5, { width: col.w - 10, lineBreak: false, ellipsis: true });
      x += col.w;
    }
    doc.y = y + 18;
  };
  drawHeader();
  c.items.forEach((item, i) => {
    const title = `${safe(item.title)}${item.required ? '' : ` (${L.optional})`}`;
    const details = [item.note && `${L.note}: ${safe(item.note)}`].filter(Boolean).join('\n');
    const who = item.done ? `${safe(item.doneByName)}${item.doneAt ? `\n${formatDateTime(item.doneAt, lang)}` : ''}` : '–';
    doc.font('Helvetica').fontSize(9.5);
    const titleH = doc.heightOfString(title, { width: cols[1]!.w - 10 });
    doc.fontSize(8.5);
    const detailH = details ? doc.heightOfString(details, { width: cols[1]!.w - 10 }) + 3 : 0;
    doc.fontSize(9.5);
    const h = Math.max(titleH + detailH, doc.heightOfString(who, { width: cols[3]!.w - 10 })) + 10;
    if (doc.y + h > doc.page.height - doc.page.margins.bottom) {
      doc.addPage();
      drawHeader();
    }
    const y = doc.y;
    if (i % 2 === 1) doc.rect(MARGIN, y, width, h).fill(COLORS.band);
    let x = MARGIN;
    doc.font('Helvetica').fontSize(9.5).fillColor(COLORS.muted).text(String(i + 1), x + 5, y + 5, { width: cols[0]!.w - 10 });
    x += cols[0]!.w;
    doc.font('Helvetica').fontSize(9.5).fillColor(COLORS.ink).text(title, x + 5, y + 5, { width: cols[1]!.w - 10 });
    if (details) doc.fontSize(8.5).fillColor(COLORS.muted).text(details, x + 5, y + 5 + titleH + 3, { width: cols[1]!.w - 10 });
    x += cols[1]!.w;
    const color = item.state === 'done' ? COLORS.done : item.state === 'overdue' ? COLORS.overdue : COLORS.muted;
    doc.font('Helvetica-Bold').fontSize(9.5).fillColor(color).text(L.itemState[item.state], x + 5, y + 5, { width: cols[2]!.w - 10 });
    x += cols[2]!.w;
    doc.font('Helvetica').fontSize(9).fillColor(COLORS.ink).text(who, x + 5, y + 5, { width: cols[3]!.w - 10 });
    doc.moveTo(MARGIN, y + h).lineTo(MARGIN + width, y + h).lineWidth(0.5).strokeColor(COLORS.rule).stroke();
    doc.x = MARGIN;
    doc.y = y + h;
  });
  if (c.items.length === 0) {
    doc.font('Helvetica').fontSize(10).fillColor(COLORS.muted).text(L.none, MARGIN, doc.y + 4);
  }
}

function ensureSpace(doc: PDFKit.PDFDocument, needed: number): void {
  if (doc.y + needed > doc.page.height - doc.page.margins.bottom) doc.addPage();
}

/**
 * Keeps characters that the standard PDF fonts can encode (WinAnsi), mapping common typographic characters and
 * replacing the rest with "?". Control characters are dropped.
 */
export function safe(text: string): string {
  const map: Record<string, string> = { '−': '-', '‐': '-', '‑': '-', ' ': ' ', ' ': ' ', ' ': ' ' };
  let out = '';
  for (const ch of text.normalize('NFC')) {
    const code = ch.codePointAt(0)!;
    if (map[ch]) out += map[ch];
    else if (code === 0x0a || code === 0x09) out += ch;
    else if (code < 0x20 || code === 0x7f) continue;
    else if (code <= 0xff || WINANSI_EXTRA.has(ch)) out += ch;
    else out += '?';
  }
  return out;
}

const WINANSI_EXTRA = new Set('€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ'.split(''));
