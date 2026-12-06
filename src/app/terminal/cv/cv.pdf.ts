import { CvProfile } from './cv.model';

const W = 595.28;
const H = 841.89;

function esc(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)')
    .replace(/[’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, '-')
    .replace(/[^\x20-\x7e]/g, '?');
}

function wrap(text: string, max: number): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const out: string[] = [];
  let line = '';
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (next.length > max && line) {
      out.push(line);
      line = word;
    } else line = next;
  }
  if (line) out.push(line);
  return out.length ? out : [''];
}

type RGB = readonly [number, number, number];
interface Item { text: string; x: number; y: number; size: number; font: 'F1' | 'F2'; color: RGB; }

const BLACK: RGB = [0.16, 0.19, 0.22];
const MUTED: RGB = [0.38, 0.43, 0.48];
const ACCENT: RGB = [0.26, 0.45, 0.58];
const WHITE: RGB = [1, 1, 1];
const SIDE_BG: RGB = [0.95, 0.96, 0.97];
const LINE: RGB = [0.84, 0.87, 0.9];

function text(items: Item[], value: string, x: number, y: number, size: number, color: RGB, font: 'F1' | 'F2' = 'F1'): number {
  items.push({ text: value, x, y, size, font, color });
  return y - size * 1.35;
}

function wrapped(items: Item[], value: string, x: number, y: number, size: number, color: RGB, max: number, font: 'F1' | 'F2' = 'F1', gap = 1.35): number {
  let yy = y;
  for (const line of wrap(value, max)) {
    items.push({ text: line, x, y: yy, size, font, color });
    yy -= size * gap;
  }
  return yy;
}

function section(items: Item[], label: string, x: number, y: number): number {
  items.push({ text: label.toUpperCase(), x, y, size: 8.8, font: 'F2', color: ACCENT });
  return y - 20;
}

export function buildCvPdf(cv: CvProfile): Uint8Array {
  const items: Item[] = [];
  const commands: string[] = [];

  // sidebar
  commands.push(`${SIDE_BG[0]} ${SIDE_BG[1]} ${SIDE_BG[2]} rg`);
  commands.push(`0 0 210 ${H.toFixed(2)} re f`);
  commands.push(`${LINE[0]} ${LINE[1]} ${LINE[2]} RG 0.8 w 210 0 m 210 ${H.toFixed(2)} l S`);

  const left = 34;
  const right = 244;
  let ry = H - 58;

  // photo placeholder (exact square), aligned with left text margin
  const photoSize = 132;
  const photoX = left;
  const photoY = H - 58 - photoSize;
  commands.push(`1 1 1 rg ${photoX.toFixed(2)} ${photoY.toFixed(2)} ${photoSize} ${photoSize} re f`);
  commands.push(`${LINE[0]} ${LINE[1]} ${LINE[2]} RG 0.9 w ${photoX.toFixed(2)} ${photoY.toFixed(2)} ${photoSize} ${photoSize} re S`);
  items.push({ text: 'PHOTO', x: photoX + 49, y: photoY + photoSize / 2 - 4, size: 9, font: 'F2', color: [0.72, 0.76, 0.8] });

  let ly = photoY - 38;

  // left sidebar
  ly = section(items, 'Education', left, ly);
  for (const ed of cv.education) {
    ly = wrapped(items, ed.programme, left, ly, 8.6, BLACK, 30, 'F2');
    ly = wrapped(items, ed.school, left, ly + 1, 7.8, MUTED, 32);
    const p = [ed.start, ed.end].filter(Boolean).join(' - ');
    if (p) ly = text(items, p, left, ly + 1, 7.4, MUTED);
    ly -= 8;
  }

  ly -= 10;
  ly = section(items, 'Contact', left, ly);
  text(items, 'LOCATION', left, ly, 6.8, MUTED, 'F2'); ly -= 10;
  ly = wrapped(items, cv.location, left, ly, 7.8, BLACK, 32);
  ly -= 7;
  text(items, 'LINKEDIN', left, ly, 6.8, MUTED, 'F2'); ly -= 10;
  ly = wrapped(items, cv.links.linkedin.replace('https://www.', ''), left, ly, 7.6, ACCENT, 32);
  ly -= 7;
  text(items, 'GITHUB', left, ly, 6.8, MUTED, 'F2'); ly -= 10;
  ly = wrapped(items, cv.links.github.replace('https://', ''), left, ly, 7.6, ACCENT, 32);
  ly -= 7;
  text(items, 'WEBSITE', left, ly, 6.8, MUTED, 'F2'); ly -= 10;
  ly = wrapped(items, cv.links.website.replace('https://', ''), left, ly, 7.6, ACCENT, 32);

  ly -= 14;
  ly = section(items, 'Certifications', left, ly);
  for (const cert of cv.certifications) {
    ly = wrapped(items, cert.name, left, ly, 7.8, BLACK, 31, 'F2');
    const meta = cert.expires ? `${cert.issuer} | ${cert.issued}-${cert.expires}` : `${cert.issuer} | ${cert.issued}`;
    ly = wrapped(items, meta, left, ly + 1, 7.0, MUTED, 34);
    ly -= 7;
  }

  ly -= 10;
  ly = section(items, 'Skills', left, ly);
  for (const [name, values] of [['Frontend', cv.skills.frontend], ['Backend', cv.skills.backend], ['DevOps', cv.skills.devops]] as const) {
    ly = text(items, name, left, ly, 7.8, BLACK, 'F2');
    ly = wrapped(items, values.join(', '), left, ly + 2, 7.4, MUTED, 34);
    ly -= 6;
  }

  // right/main
  text(items, 'CURRICULUM VITAE', right, ry, 9, ACCENT, 'F2'); ry -= 30;
  ry = text(items, cv.name, right, ry, 30, BLACK, 'F2');
  ry = text(items, cv.title, right, ry - 10, 12, ACCENT);
  ry = wrapped(items, cv.summary, right, ry - 16, 9.3, MUTED, 66);
  ry -= 14;
  commands.push(`${LINE[0]} ${LINE[1]} ${LINE[2]} RG 0.8 w ${right} ${ry + 4} 555 ${ry + 4} l S`);
  ry -= 18;

  ry = section(items, 'Experience', right, ry);
  for (const job of cv.experience) {
    ry = wrapped(items, job.role, right, ry, 10.2, BLACK, 50, 'F2');
    const meta = [job.company, job.location].filter(Boolean).join(', ');
    const p = [job.start, job.end].filter(Boolean).join(' - ');
    ry = text(items, meta, right, ry + 1, 8.8, ACCENT);
    ry = text(items, p, right, ry + 1, 8.2, MUTED);
    ry -= 10;
  }

  ry -= 8;
  ry = section(items, 'Projects', right, ry);
  for (const project of cv.projects) {
    ry = wrapped(items, project.name, right, ry, 10, BLACK, 50, 'F2');
    const p = [project.start, project.end].filter(Boolean).join(' - ');
    if (p) ry = text(items, p, right, ry + 1, 8.2, MUTED);
    ry = wrapped(items, project.description, right, ry + 1, 8.8, MUTED, 68);
    ry -= 10;
  }

  for (const it of items) {
    commands.push('BT');
    commands.push(`/${it.font} ${it.size.toFixed(2)} Tf`);
    commands.push(`${it.color[0].toFixed(3)} ${it.color[1].toFixed(3)} ${it.color[2].toFixed(3)} rg`);
    commands.push(`1 0 0 1 ${it.x.toFixed(2)} ${it.y.toFixed(2)} Tm`);
    commands.push(`(${esc(it.text)}) Tj`);
    commands.push('ET');
  }

  const content = commands.join('\n');
  const objects: string[] = [];
  const add = (body: string) => { objects.push(body); return objects.length; };
  const f1 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const f2 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>');
  const resources = add(`<< /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >> >>`);
  const stream = add(`<< /Length ${new TextEncoder().encode(content).length} >>\nstream\n${content}\nendstream`);
  const pages = add('<< /Type /Pages /Kids [0 0 R] /Count 1 >>');
  const page = add(`<< /Type /Page /Parent ${pages} 0 R /MediaBox [0 0 ${W.toFixed(2)} ${H.toFixed(2)}] /Resources ${resources} 0 R /Contents ${stream} 0 R >>`);
  objects[pages - 1] = `<< /Type /Pages /Kids [${page} 0 R] /Count 1 >>`;
  const catalog = add(`<< /Type /Catalog /Pages ${pages} 0 R >>`);

  let pdf = '%PDF-1.4\n%\x80\x81\x82\x83\n';
  const offsets: number[] = [0];
  for (let i = 0; i < objects.length; i++) {
    offsets.push(new TextEncoder().encode(pdf).length);
    pdf += `${i + 1} 0 obj\n${objects[i]}\nendobj\n`;
  }
  const xref = new TextEncoder().encode(pdf).length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i++) pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root ${catalog} 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return new TextEncoder().encode(pdf);
}

export function downloadCvPdf(cv: CvProfile, filename = 'maarten-postma-cv.pdf'): void {
  const bytes = buildCvPdf(cv);
  const blob = new Blob([bytes as BlobPart], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener';
  document.body.append(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}
