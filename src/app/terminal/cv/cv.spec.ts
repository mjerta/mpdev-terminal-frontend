import { ComponentFixture, TestBed } from '@angular/core/testing';
import { CV_REDUCED_MOTION, CV_REVEAL_TIMING, CvBlock } from './cv';
import { CURRENT_CV } from './cv.model';
import { cvToYaml } from './cv.yaml';

const FAST = { msPerToken: 1 };

describe('CvBlock', () => {
  let fixture: ComponentFixture<CvBlock>;

  const root = (): HTMLElement => fixture.nativeElement as HTMLElement;
  const lines = (): HTMLElement[] => Array.from(root().querySelectorAll('.yaml-line'));

  function render(reducedMotion = false): void {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [CvBlock],
      providers: [
        { provide: CV_REVEAL_TIMING, useValue: FAST },
        { provide: CV_REDUCED_MOTION, useValue: reducedMotion },
      ],
    });
    fixture = TestBed.createComponent(CvBlock);
    fixture.componentRef.setInput('cv', CURRENT_CV);
    fixture.detectChanges();
  }

  async function typed(): Promise<void> {
    for (
      let i = 0;
      i < 500 && root().querySelector('.yaml')?.getAttribute('aria-busy') === 'true';
      i++
    ) {
      await new Promise((resolve) => setTimeout(resolve, 2));
      fixture.detectChanges();
    }
    fixture.detectChanges();
  }

  afterEach(() => fixture?.destroy());

  it('renders every generated YAML line once the reveal finishes', async () => {
    render();
    await typed();

    const expected = cvToYaml(CURRENT_CV).split('\n');
    expect(lines().map((line) => line.textContent)).toEqual(expected);
    expect(root().querySelector('.yaml')?.getAttribute('aria-busy')).toBeNull();
    expect(root().querySelector('.stream-caret')).toBeNull();
  });

  it('starts with only a prefix rather than showing the whole CV at once', async () => {
    render();
    const full = cvToYaml(CURRENT_CV);
    expect((root().textContent ?? '').length).toBeLessThan(full.length);
    await typed();
    expect(lines()).toHaveLength(full.split('\n').length);
  });

  it('honours reduced motion by skipping the reveal', async () => {
    render(true);
    await typed();
    expect(lines()).toHaveLength(cvToYaml(CURRENT_CV).split('\n').length);
  });

  it('makes URLs clickable without changing the YAML text', async () => {
    render(true);
    await typed();

    const anchors = Array.from(root().querySelectorAll<HTMLAnchorElement>('a.link'));
    expect(anchors.map((anchor) => anchor.getAttribute('href'))).toEqual([
      CURRENT_CV.links.linkedin,
      CURRENT_CV.links.github,
      CURRENT_CV.links.website,
      CURRENT_CV.source.profile,
    ]);
    for (const anchor of anchors) {
      expect(anchor.getAttribute('target')).toBe('_blank');
      expect(anchor.getAttribute('rel')).toContain('noopener');
      expect(anchor.getAttribute('rel')).toContain('noreferrer');
    }
    expect(lines().map((line) => line.textContent)).toEqual(cvToYaml(CURRENT_CV).split('\n'));
  });

  it('keeps an already printed CV as a snapshot', async () => {
    render(true);
    await typed();
    expect(root().textContent).toContain('Maarten Postma');

    fixture.componentRef.setInput('cv', { ...CURRENT_CV, name: 'Changed Later' });
    fixture.detectChanges();
    expect(root().textContent).toContain('Maarten Postma');
    expect(root().textContent).not.toContain('Changed Later');
  });
});
