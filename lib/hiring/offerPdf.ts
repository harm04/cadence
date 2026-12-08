/**
 * The offer letter as a PDF, built with pdf-lib. Fonts (Poppins and Inter, SIL OFL) are read from lib/hiring/fonts.
 * Layout is A4 with real text measurement and word wrap; terms that do not fit continue on an extra page.
 * No server-only import so tests can call it; it only reads font files.
 */
import fs from 'node:fs';
import path from 'node:path';
import fontkit from '@pdf-lib/fontkit';
import { PDFDocument, rgb, type PDFFont, type PDFImage, type PDFPage } from 'pdf-lib';
import { HiringError } from '@/lib/hiring/errors';
import type { OfferFields } from '@/lib/hiring/offer';
import {
  fillTokens,
  offerValues,
  resolveWording,
  termsWithMissingValues,
  textsWithMissingValues,
  toSegments,
  type Segment,
  type Wording,
} from '@/lib/hiring/offerWording';

const W = 595.28;
const H = 841.89;
const M = 54;
const R = W - M;
const BOTTOM = 765;
const INK = rgb(0.0667, 0.0667, 0.0667);
const GREY = rgb(0.42, 0.42, 0.42);
const HAIR = rgb(0.85, 0.85, 0.85);

type Fam = 'p' | 'i';
interface FontSet {
  p: { r: PDFFont[]; b: PDFFont[] };
  i: { r: PDFFont[]; b: PDFFont[] };
}

const FONT_DIR = () => path.join(process.cwd(), 'lib', 'hiring', 'fonts');
const cache = new Map<string, Buffer>();
function fontFile(name: string): Buffer {
  let b = cache.get(name);
  if (!b) {
    b = fs.readFileSync(path.join(FONT_DIR(), name));
    cache.set(name, b);
  }
  return b;
}

async function loadFonts(pdf: PDFDocument): Promise<{ fonts: FontSet; sets: Map<PDFFont, Set<number>> }> {
  pdf.registerFontkit(fontkit);
  const sets = new Map<PDFFont, Set<number>>();
  const emb = async (file: string) => {
    const f = await pdf.embedFont(fontFile(file), { subset: true });
    sets.set(f, new Set(f.getCharacterSet()));
    return f;
  };
  const fam = async (f: 'poppins' | 'inter') => ({
    r: [await emb(`${f}-latin-400-normal.woff`), await emb(`${f}-latin-ext-400-normal.woff`)],
    b: [await emb(`${f}-latin-700-normal.woff`), await emb(`${f}-latin-ext-700-normal.woff`)],
  });
  return { fonts: { p: await fam('poppins'), i: await fam('inter') }, sets };
}

interface Piece {
  text: string;
  font: PDFFont;
  size: number;
  dy: number;
}

class Typeset {
  constructor(
    private fonts: FontSet,
    private sets: Map<PDFFont, Set<number>>,
  ) {}

  /** Splits text into runs, each in a font that has its glyphs (the Latin font, else the Latin extended one). */
  pieces(text: string, fam: Fam, bold: boolean, size: number, dy = 0): Piece[] {
    const list = this.fonts[fam][bold ? 'b' : 'r'];
    const out: Piece[] = [];
    let cur: Piece | null = null;
    for (const ch of text) {
      const cp = ch.codePointAt(0)!;
      const font = list.find((f) => this.sets.get(f)!.has(cp)) ?? list[0]!;
      const safe = this.sets.get(font)!.has(cp) ? ch : '?';
      if (cur && cur.font === font) cur.text += safe;
      else {
        cur = { text: safe, font, size, dy };
        out.push(cur);
      }
    }
    return out;
  }

  width(ps: Piece[]): number {
    return ps.reduce((n, p) => n + p.font.widthOfTextAtSize(p.text, p.size), 0);
  }

  fromSegments(segs: Segment[], fam: Fam, size: number, baseBold = false): Piece[][] {
    // words: pieces joined without whitespace between them
    type Tok = { kind: 'word' | 'space' | 'break'; ps: Piece[] };
    const toks: Tok[] = [];
    let word: Piece[] = [];
    const flush = () => {
      if (word.length) toks.push({ kind: 'word', ps: word });
      word = [];
    };
    for (const s of segs) {
      const bold = baseBold || !!s.bold;
      const sz = s.sup ? size * 0.62 : size;
      const dy = s.sup ? size * 0.38 : 0;
      for (const part of s.text.split(/(\n|[ \t]+)/)) {
        if (part === '') continue;
        if (part === '\n') {
          flush();
          toks.push({ kind: 'break', ps: [] });
        } else if (/^[ \t]+$/.test(part)) {
          flush();
          toks.push({ kind: 'space', ps: this.pieces(' ', fam, bold, size) });
        } else word.push(...this.pieces(part, fam, bold, sz, dy));
      }
    }
    flush();
    return this.wrapTokens(toks, this.maxWidth);
  }

  maxWidth = R - M;
  private wrapTokens(toks: { kind: 'word' | 'space' | 'break'; ps: Piece[] }[], maxW: number): Piece[][] {
    const lines: Piece[][] = [];
    let cur: Piece[] = [];
    let curW = 0;
    let pending: Piece[] | null = null;
    const push = () => {
      lines.push(cur);
      cur = [];
      curW = 0;
      pending = null;
    };
    for (const t of toks) {
      if (t.kind === 'break') {
        push();
        continue;
      }
      if (t.kind === 'space') {
        if (cur.length) pending = t.ps;
        continue;
      }
      const ww = this.width(t.ps);
      const sw = pending ? this.width(pending) : 0;
      if (cur.length && curW + sw + ww > maxW) push();
      if (ww > maxW) {
        // a single very long word: split by characters
        for (const p of t.ps) {
          for (const ch of p.text) {
            const cw = p.font.widthOfTextAtSize(ch, p.size);
            if (curW + cw > maxW && cur.length) push();
            cur.push({ ...p, text: ch });
            curW += cw;
          }
        }
        continue;
      }
      if (cur.length && pending) {
        cur.push(...pending);
        curW += sw;
      }
      pending = null;
      cur.push(...t.ps);
      curW += ww;
    }
    if (cur.length || !lines.length) lines.push(cur);
    return lines;
  }

  withWidth<T>(maxW: number, fn: () => T): T {
    const prev = this.maxWidth;
    this.maxWidth = maxW;
    try {
      return fn();
    } finally {
      this.maxWidth = prev;
    }
  }
}

export interface OfferPdfInput {
  fields: OfferFields;
  candidate: { name: string; email: string };
  settings: {
    companyName: string;
    company_email: string | null;
    company_phone: string | null;
    company_address: string | null;
    company_website: string | null;
    wording: unknown;
  };
  logo: Buffer | null;
  signature: Buffer | null;
  /** Show [company email] style placeholders for missing company details (preview of a draft). */
  placeholders?: boolean;
}

async function embedImage(pdf: PDFDocument, b: Buffer | null): Promise<PDFImage | null> {
  if (!b) return null;
  try {
    const isPng = b.length > 8 && b[0] === 0x89 && b[1] === 0x50;
    return isPng ? await pdf.embedPng(b) : await pdf.embedJpg(b);
  } catch {
    return null;
  }
}

const baseline = (top: number, size: number) => H - (top + size * 0.82);

export async function buildOfferPdf(input: OfferPdfInput): Promise<Buffer> {
  const wording: Wording = resolveWording(input.settings.wording);
  const values = offerValues(
    {
      company: { name: input.settings.companyName, email: input.settings.company_email, phone: input.settings.company_phone, address: input.settings.company_address, website: input.settings.company_website },
      candidate: { name: input.candidate.name, email: input.candidate.email, address: input.fields.candidate_address },
      fields: input.fields,
    },
    { placeholders: input.placeholders },
  );
  if (!input.placeholders) {
    const problems = [...termsWithMissingValues(wording, values), ...textsWithMissingValues(wording, values)];
    if (problems.length) throw new HiringError(`The offer letter wording needs a value: ${problems.join('; ')}.`);
  }
  const enabledTerms = wording.terms.filter((t) => t.enabled && t.text.trim());

  const pdf = await PDFDocument.create();
  pdf.setTitle('Offer letter');
  pdf.setAuthor(input.settings.companyName);
  pdf.setProducer('Cadence');
  pdf.setCreator('Cadence');
  const { fonts, sets } = await loadFonts(pdf);
  const ts = new Typeset(fonts, sets);
  const logo = await embedImage(pdf, input.logo);
  const sig = await embedImage(pdf, input.signature);
  const pages: PDFPage[] = [];

  const drawPieces = (page: PDFPage, ps: Piece[], x: number, top: number, size: number, color = INK) => {
    let cx = x;
    for (const p of ps) {
      page.drawText(p.text, { x: cx, y: baseline(top, size) + p.dy, size: p.size, font: p.font, color });
      cx += p.font.widthOfTextAtSize(p.text, p.size);
    }
  };
  const text = (page: PDFPage, s: string, fam: Fam, bold: boolean, size: number, x: number, top: number, color = INK, align: 'left' | 'right' | 'center' = 'left') => {
    const ps = ts.pieces(s, fam, bold, size);
    const w = ts.width(ps);
    const px = align === 'right' ? R - w : align === 'center' ? (W - w) / 2 : x;
    drawPieces(page, ps, px, top, size, color);
    return w;
  };
  const rule = (page: PDFPage, x1: number, x2: number, top: number, thickness: number, color = INK) =>
    page.drawLine({ start: { x: x1, y: H - top }, end: { x: x2, y: H - top }, thickness, color });

  const newPage = (): PDFPage => {
    const page = pdf.addPage([W, H]);
    pages.push(page);
    // header: logo (or company name) at the left, company details at the right
    if (logo) {
      const s = Math.min(85 / logo.width, 85 / logo.height);
      const w = logo.width * s;
      const h = logo.height * s;
      page.drawImage(logo, { x: M, y: H - 28 - h - (85 - h) / 2, width: w, height: h });
    }
    const blockLeft = logo ? M + 100 : M + 200;
    const nameSize = (() => {
      let sz = 17;
      while (sz > 10 && ts.width(ts.pieces(input.settings.companyName, 'p', true, sz)) > (logo ? R - blockLeft : 190)) sz -= 1;
      return sz;
    })();
    if (logo) text(page, input.settings.companyName, 'p', true, nameSize, 0, 38, INK, 'right');
    else text(page, input.settings.companyName, 'p', true, nameSize, M, 52);
    const lines = [values.company_email, values.company_phone, values.company_website].filter(Boolean);
    lines.forEach((l, i) => text(page, l, 'i', false, 8.5, 0, 60 + i * 12.7, GREY, 'right'));
    rule(page, M, R, 124, 1.2);
    return page;
  };

  // ---- page 1 ----
  let page = newPage();
  text(page, 'OFFER LETTER', 'p', true, 20, M, 153);
  {
    const ps = ts.fromSegments(toSegments('Date: {{issue_date}}', values, { allBold: true }), 'i', 10, true)[0] ?? [];
    drawPieces(page, ps, R - ts.width(ps), 161, 10);
  }
  let y = 211;
  const toLines: [string, string][] = [['To,', ''], ['Name: ', values.candidate_name], ['Address: ', values.candidate_address], ['E-mail: ', values.candidate_email]];
  for (const [label, val] of toLines) {
    if (!val) {
      text(page, label, 'i', false, 10, M, y);
      y += 14.9;
      continue;
    }
    const lw = ts.width(ts.pieces(label, 'i', false, 10));
    text(page, label, 'i', false, 10, M, y);
    const wrapped = ts.withWidth(R - M - lw, () => ts.fromSegments([{ text: val }], 'i', 10));
    wrapped.forEach((l, i) => {
      drawPieces(page, l, M + lw, y + i * 14.9, 10);
    });
    y += Math.max(1, wrapped.length) * 14.9;
  }
  y = Math.max(330, y + 24);
  const para = (pg: PDFPage, segs: Segment[], fam: Fam, size: number, step: number, top: number, x = M, maxW = R - M, baseBold = false): number => {
    const lines = ts.withWidth(maxW, () => ts.fromSegments(segs, fam, size, baseBold));
    lines.forEach((l, i) => drawPieces(pg, l, x, top + i * step, size));
    return top + lines.length * step;
  };
  const greet = ts.fromSegments(toSegments(wording.greeting, values, { boldName: true, allBold: true }), 'i', 10, true);
  greet.forEach((l, i) => drawPieces(page, l, M, y + i * 14.9, 10));
  y += greet.length * 14.9 + 14;
  y = para(page, toSegments(wording.heading, values, { allBold: true }), 'i', 11, 15.5, y, M, R - M, true) + 12;
  y = para(page, toSegments(wording.intro, values), 'i', 10, 14.9, y) + 20;
  y = para(page, toSegments(wording.terms_intro, values), 'i', 10, 14.9, y) + 8;
  for (const term of enabledTerms) {
    const lines = ts.withWidth(R - 80.7, () => ts.fromSegments(toSegments(term.text, values), 'i', 10));
    if (y + lines.length * 14.9 > BOTTOM) {
      page = newPage();
      y = 150;
    }
    page.drawCircle({ x: 70, y: baseline(y, 10) + 3.4, size: 1.7, color: INK });
    lines.forEach((l, i) => drawPieces(page, l, 80.7, y + i * 14.9, 10));
    y += lines.length * 14.9 + 2;
  }

  // ---- page 2 (always a new page after the terms) ----
  page = newPage();
  const P = 10.5;
  const STEP = 14.8;
  let top = para(page, toSegments(wording.provisional, values), 'p', P, STEP, 162);
  top = para(page, toSegments(wording.acceptance_window, values), 'p', P, STEP, Math.max(232, top + 20));
  let so = Math.max(310, top + 28);
  const SIGN_H = 195;
  if (so + SIGN_H > BOTTOM) {
    page = newPage();
    so = 162;
  }
  text(page, fillTokens(wording.sign_off[0]!, values), 'p', false, P, M, so);
  text(page, fillTokens(wording.sign_off[1]!, values), 'p', false, P, M, so + 25);
  drawPieces(page, ts.fromSegments(toSegments(wording.sign_off[2]!, values, { allBold: true }), 'p', P, true)[0] ?? [], M, so + 50, P);
  const lineTop = so + 148;
  if (sig) {
    const hgt = Math.min(50, sig.height);
    const s = Math.min(hgt / sig.height, 170 / sig.width);
    page.drawImage(sig, { x: 58, y: H - lineTop, width: sig.width * s, height: sig.height * s });
  }
  rule(page, M, 225, lineTop, 0.6);
  text(page, 'Signature & Acknowledgment', 'p', false, 8.5, M, lineTop + 7, GREY);
  text(page, values.signatory_name, 'p', true, 8.5, M, lineTop + 20, INK);
  text(page, values.signatory_title, 'p', false, 8.5, M, lineTop + 33, GREY);

  // acceptance block
  let dv = Math.max(557, lineTop + 33 + 50);
  const ACC_H = 190;
  if (dv + ACC_H > BOTTOM) {
    page = newPage();
    dv = 162;
  }
  {
    const label = wording.acceptance_label.replace(/\{\{[^}]*\}\}/g, '').trim();
    const lw = ts.width(ts.pieces(` ${label} `, 'p', false, 8.5));
    const dash = ts.width(ts.pieces('- ', 'p', false, 8.5));
    const side = Math.max(2, Math.floor((R - M - lw) / 2 / dash));
    const bar = '- '.repeat(side);
    text(page, `${bar}${label} ${bar.trimEnd()}`.replace(/\s+/g, ' '), 'p', false, 8.5, 0, dv, GREY, 'center');
  }
  const stmtEnd = para(page, toSegments(wording.acceptance_statement, values, { boldName: true }), 'p', P, STEP, dv + 33);
  const candLine = Math.max(710, stmtEnd + 50);
  rule(page, M, 225, candLine, 0.6);
  text(page, 'Signature & Acknowledgment', 'p', false, 8.5, M, candLine + 9, GREY);
  text(page, values.candidate_name, 'p', false, 8.5, M, candLine + 23, GREY);
  {
    const ps = ts.fromSegments(toSegments('Date: {{issue_date}}', values), 'p', 8.5)[0] ?? [];
    drawPieces(page, ps, R - ts.width(ps), candLine + 9, 8.5, GREY);
  }

  // footer on every page, with the final page count
  pages.forEach((pg, i) => {
    rule(pg, M, R, 785, 0.5, HAIR);
    const left = [values.company_name, values.company_email].filter(Boolean).join(' | ');
    text(pg, left, 'i', false, 7, M, 799, GREY);
    text(pg, `Page ${i + 1} of ${pages.length}`, 'i', false, 7, 0, 799, GREY, 'right');
  });
  return Buffer.from(await pdf.save());
}
