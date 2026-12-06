import { CURRENT_CV } from './cv.model';
import { buildCvPdf } from './cv.pdf';

describe('buildCvPdf', () => {
  it('creates a PDF file with key CV content', () => {
    const bytes = buildCvPdf(CURRENT_CV);
    const text = new TextDecoder('latin1').decode(bytes);

    expect(text.startsWith('%PDF-1.4')).toBe(true);
    expect(text).toContain('%%EOF');
    expect(text).toContain('Maarten Postma');
    expect(text).toContain('Magic Software Benelux');
    expect(text).toContain('EXPERIENCE');
    expect(text).toContain('EDUCATION');
  });
});
