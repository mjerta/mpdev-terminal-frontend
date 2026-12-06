import { CvProfile } from './cv.model';

/** A scalar is quoted unless it is plainly safe in a YAML block mapping. */
function scalar(value: string): string {
  if (/^https:\/\/\S+$/.test(value)) return value;
  if (/^[A-Za-z_][A-Za-z0-9_ .+&/@()'-]*$/.test(value)) return value;
  return JSON.stringify(value);
}

function field(lines: string[], indent: number, key: string, value: string): void {
  lines.push(`${' '.repeat(indent)}${key}: ${scalar(value)}`);
}

/** Fold prose so a phone gets real YAML lines instead of one long scalar. */
function folded(lines: string[], indent: number, key: string, value: string): void {
  lines.push(`${' '.repeat(indent)}${key}: >-`);
  const words = value.split(/\s+/);
  const width = Math.max(32, 64 - indent - 2);
  let line = '';
  for (const word of words) {
    if (line && `${line} ${word}`.length > width) {
      lines.push(`${' '.repeat(indent + 2)}${line}`);
      line = word;
    } else {
      line = line ? `${line} ${word}` : word;
    }
  }
  if (line) lines.push(`${' '.repeat(indent + 2)}${line}`);
}

/** Generate the actual document shown by the block; no hand-maintained twin. */
export function cvToYaml(cv: CvProfile): string {
  const lines: string[] = [];
  field(lines, 0, 'name', cv.name);
  field(lines, 0, 'title', cv.title);
  field(lines, 0, 'location', cv.location);
  folded(lines, 0, 'summary', cv.summary);

  lines.push('links:');
  field(lines, 2, 'linkedin', cv.links.linkedin);
  field(lines, 2, 'github', cv.links.github);
  field(lines, 2, 'website', cv.links.website);

  lines.push('skills:');
  for (const group of ['frontend', 'backend', 'devops'] as const) {
    lines.push(`  ${group}:`);
    for (const skill of cv.skills[group]) lines.push(`    - ${scalar(skill)}`);
  }

  lines.push('experience:');
  for (const item of cv.experience) {
    lines.push(`  - role: ${scalar(item.role)}`);
    field(lines, 4, 'company', item.company);
    field(lines, 4, 'start', item.start);
    field(lines, 4, 'end', item.end);
    if (item.location) field(lines, 4, 'location', item.location);
  }

  lines.push('education:');
  for (const item of cv.education) {
    lines.push(`  - programme: ${scalar(item.programme)}`);
    field(lines, 4, 'school', item.school);
    if (item.start) field(lines, 4, 'start', item.start);
    if (item.end) field(lines, 4, 'end', item.end);
  }

  lines.push('certifications:');
  for (const item of cv.certifications) {
    lines.push(`  - name: ${scalar(item.name)}`);
    field(lines, 4, 'issuer', item.issuer);
    field(lines, 4, 'issued', item.issued);
    if (item.expires) field(lines, 4, 'expires', item.expires);
  }

  lines.push('projects:');
  for (const item of cv.projects) {
    lines.push(`  - name: ${scalar(item.name)}`);
    if (item.start) field(lines, 4, 'start', item.start);
    if (item.end) field(lines, 4, 'end', item.end);
    folded(lines, 4, 'description', item.description);
  }

  lines.push('source:');
  field(lines, 2, 'kind', cv.source.kind);
  field(lines, 2, 'captured', cv.source.captured);
  field(lines, 2, 'profile', cv.source.profile);
  return lines.join('\n');
}

export type YamlSegmentKind =
  'indent' | 'marker' | 'key' | 'punctuation' | 'scalar' | 'string' | 'link' | 'comment';

export interface YamlSegment {
  readonly text: string;
  readonly kind: YamlSegmentKind;
}

export interface YamlLine {
  readonly text: string;
  readonly segments: readonly YamlSegment[];
}

/** Keep whitespace outside anchors so their href and hit area are exact. */
function valueSegments(value: string): YamlSegment[] {
  const indent = value.match(/^\s*/)?.[0] ?? '';
  const text = value.slice(indent.length);
  const segments: YamlSegment[] = [];
  if (indent) segments.push({ text: indent, kind: 'indent' });
  if (text) {
    const kind = /^https:\/\/\S+$/.test(text) ? 'link' : text.startsWith('"') ? 'string' : 'scalar';
    segments.push({ text, kind });
  }
  return segments;
}

/**
 * Highlight the small YAML subset this serializer emits. This is deliberately a
 * lexer for our document, not a second YAML parser that could drift from it.
 */
export function yamlLine(text: string): YamlLine {
  const segments: YamlSegment[] = [];
  if (text.trimStart().startsWith('#')) {
    return { text, segments: [{ text, kind: 'comment' }] };
  }

  const mapping = text.match(/^(\s*)(-\s+)?([A-Za-z][A-Za-z0-9_-]*)(:)(.*)$/);
  if (mapping) {
    const [, indent = '', marker, key = '', colon = '', value = ''] = mapping;
    if (indent) segments.push({ text: indent, kind: 'indent' });
    if (marker) segments.push({ text: marker, kind: 'marker' });
    segments.push({ text: key, kind: 'key' }, { text: colon, kind: 'punctuation' });
    segments.push(...valueSegments(value));
    return { text, segments };
  }

  const list = text.match(/^(\s*)(-)(\s+)(.*)$/);
  if (list) {
    const [, indent = '', marker = '', space = '', value = ''] = list;
    if (indent) segments.push({ text: indent, kind: 'indent' });
    segments.push({ text: marker, kind: 'marker' }, { text: space, kind: 'indent' });
    segments.push(...valueSegments(value));
    return { text, segments };
  }

  const indent = text.match(/^\s*/)?.[0] ?? '';
  if (indent) segments.push({ text: indent, kind: 'indent' });
  const value = text.slice(indent.length);
  segments.push(...valueSegments(value));
  return { text, segments };
}

/** Split YAML into small reveal units while preserving the exact document. */
export function yamlTokens(text: string): readonly string[] {
  // Words/URLs/numbers/punctuation as tokens, whitespace kept as separate tokens.
  return text.match(/\S+|\s+/g) ?? [];
}

/** A reveal is always a prefix of the finished document. */
export function revealYaml(text: string, emitted: number): readonly YamlLine[] {
  const tokens = yamlTokens(text);
  const shown = Math.max(0, Math.min(emitted, tokens.length));
  const prefix = tokens.slice(0, shown).join('');
  if (!prefix) return [];
  return prefix.split('\n').map(yamlLine);
}

/** Compatibility helper for line-based callers/tests. */
export function revealYamlLines(lines: readonly YamlLine[], emitted: number): readonly YamlLine[] {
  const shown = Math.max(0, Math.min(emitted, lines.length));
  return lines.slice(0, shown);
}
