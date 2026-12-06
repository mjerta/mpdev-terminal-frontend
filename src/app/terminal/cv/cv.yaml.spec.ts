import { CURRENT_CV } from './cv.model';
import { cvToYaml, revealYamlLines, yamlLine } from './cv.yaml';

describe('cvToYaml', () => {
  const yaml = cvToYaml(CURRENT_CV);

  it('renders the public identity and current role', () => {
    expect(yaml).toContain('name: Maarten Postma');
    expect(yaml).toContain('title: Full-Stack Developer');
    expect(yaml).toContain('  - role: Software Developer');
    expect(yaml).toContain('    company: Magic Software Benelux');
    expect(yaml).toContain('    end: present');
  });

  it('uses YAML lists rather than lookalike mapping keys', () => {
    expect(yaml).toContain('  frontend:\n    - HTML\n    - CSS');
    expect(yaml).not.toContain('-:');
  });

  it('quotes dates and strings containing a colon', () => {
    expect(yaml).toContain('    start: "2025-04"');
    expect(yaml).toContain('  - name: "TOTAL: CompTIA A+ Certification (220-1002)"');
  });

  it('marks the document as a static public-profile snapshot', () => {
    expect(yaml).toContain('source:\n  kind: static\n  captured: "2026-12-05"');
    expect(yaml).toContain('  profile: https://www.linkedin.com/in/maarten-postma');
  });

  it('does not publish private contact fields', () => {
    expect(yaml).not.toMatch(/^ ?(email|phone):/m);
  });
});

describe('yamlLine', () => {
  it('splits a list mapping into visible YAML tokens', () => {
    const line = yamlLine('  - role: Software Developer');
    expect(line.segments.map((segment) => segment.kind)).toEqual([
      'indent',
      'marker',
      'key',
      'punctuation',
      'indent',
      'scalar',
    ]);
  });

  it('marks quoted scalars as strings', () => {
    expect(yamlLine('    start: "2025-04"').segments.at(-1)?.kind).toBe('string');
  });

  it('marks URLs as links and preserves their leading whitespace', () => {
    const line = yamlLine('  linkedin: https://www.linkedin.com/in/maarten-postma');
    expect(line.segments.at(-1)?.kind).toBe('link');
    expect(line.segments.map((segment) => segment.text).join('')).toBe(line.text);
  });

  it('never changes the document while highlighting it', () => {
    for (const text of cvToYaml(CURRENT_CV).split('\n')) {
      const line = yamlLine(text);
      expect(line.segments.map((segment) => segment.text).join('')).toBe(text);
    }
  });
});

describe('revealYamlLines', () => {
  const lines = cvToYaml(CURRENT_CV).split('\n').map(yamlLine);

  it('always returns a prefix of the finished document', () => {
    for (let emitted = 0; emitted <= lines.length; emitted++) {
      expect(revealYamlLines(lines, emitted)).toEqual(lines.slice(0, emitted));
    }
  });

  it('clamps counts outside the document', () => {
    expect(revealYamlLines(lines, -1)).toEqual([]);
    expect(revealYamlLines(lines, lines.length + 100)).toEqual(lines);
  });
});
