/** A minimal one-font PDF writer for plain letters (no dependencies). A4, Helvetica, wrapped lines, multi page. */
const W = 595;
const H = 842;
const MARGIN = 56;
const SIZE = 11;
const LEAD = 16;

/** Printable Latin-1 only: other characters become "?" so the file always opens. */
function safe(s: string): string {
  return s.replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/[^\x20-\x7E]/g, '?');
}
const esc = (s: string) => s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');

export function wrapLines(text: string, maxChars = 90): string[] {
  const out: string[] = [];
  for (const para of text.split(/\r?\n/).map(safe)) {
    if (!para.trim()) {
      out.push('');
      continue;
    }
    let line = '';
    for (const word of para.split(/\s+/)) {
      if ((line + ' ' + word).trim().length > maxChars) {
        out.push(line);
        line = word;
      } else line = (line + ' ' + word).trim();
    }
    out.push(line);
  }
  return out;
}

export function buildPdf(text: string): Buffer {
  const lines = wrapLines(text);
  const perPage = Math.floor((H - 2 * MARGIN) / LEAD);
  const pages: string[][] = [];
  for (let i = 0; i < lines.length; i += perPage) pages.push(lines.slice(i, i + perPage));
  if (!pages.length) pages.push(['']);
  const objs: string[] = [];
  const kids: number[] = [];
  // 1 catalog, 2 pages, 3 font, then (page, content) pairs
  objs[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objs[3] = '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>';
  pages.forEach((pl, i) => {
    const pageId = 4 + i * 2;
    const contentId = pageId + 1;
    kids.push(pageId);
    const stream = ['BT', `/F1 ${SIZE} Tf`, `${LEAD} TL`, `${MARGIN} ${H - MARGIN} Td`, ...pl.map((l) => `(${esc(l)}) Tj T*`), 'ET'].join('\n');
    objs[pageId] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 3 0 R >> >> /Contents ${contentId} 0 R >>`;
    objs[contentId] = `<< /Length ${Buffer.byteLength(stream)} >>\nstream\n${stream}\nendstream`;
  });
  objs[2] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`;
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  for (let id = 1; id < objs.length; id += 1) {
    offsets[id] = Buffer.byteLength(out);
    out += `${id} 0 obj\n${objs[id]}\nendobj\n`;
  }
  const xref = Buffer.byteLength(out);
  out += `xref\n0 ${objs.length}\n0000000000 65535 f \n`;
  for (let id = 1; id < objs.length; id += 1) out += `${String(offsets[id]).padStart(10, '0')} 00000 n \n`;
  out += `trailer\n<< /Size ${objs.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}
