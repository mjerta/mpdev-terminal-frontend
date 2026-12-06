import {
  Component,
  InjectionToken,
  OnInit,
  afterNextRender,
  computed,
  inject,
  input,
  signal,
} from '@angular/core';
import { FICTIONAL_TERMINAL } from '../terminal.config';
import { CvProfile } from './cv.model';
import { cvToYaml, revealYaml, yamlTokens } from './cv.yaml';

/** Own cadence: reveal the YAML linearly, like neofetch reveals words. */
export const CV_REVEAL_TIMING = new InjectionToken<{ readonly msPerToken: number }>(
  'cv.revealTiming',
  {
    providedIn: 'root',
    factory: () => FICTIONAL_TERMINAL.cvReveal,
  },
);

/** Same platform preference as neofetch, with its own token for isolated tests. */
export const CV_REDUCED_MOTION = new InjectionToken<boolean>('cv.reducedMotion', {
  providedIn: 'root',
  factory: () =>
    typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches,
});

/**
 * A CV as a YAML document in the scrollback.
 *
 * Like neofetch this is a snapshot and a dedicated block rather than output
 * strings: the source is resolved before the line is appended, the document is
 * generated once, and a timer reveals a prefix of it. Later edits to the CV
 * source therefore never rewrite something already printed.
 */
@Component({
  selector: 'app-cv',
  templateUrl: './cv.html',
  styleUrl: './cv.scss',
})
export class CvBlock implements OnInit {
  readonly cv = input.required<CvProfile>();

  private readonly yaml = signal('');
  private readonly tokens = signal<readonly string[]>([]);
  private readonly emitted = signal(0);
  private revealTimer: ReturnType<typeof setInterval> | undefined;
  private readonly timing = inject(CV_REVEAL_TIMING);
  private readonly reducedMotion = inject(CV_REDUCED_MOTION);

  protected readonly shownLines = computed(() => revealYaml(this.yaml(), this.emitted()));
  protected readonly done = computed(() => this.emitted() >= this.tokens().length);

  constructor() {
    afterNextRender(() => {
      this.startStream();
      return () => clearInterval(this.revealTimer);
    });
  }

  ngOnInit(): void {
    const yaml = cvToYaml(this.cv());
    this.yaml.set(yaml);
    this.tokens.set(yamlTokens(yaml));
  }

  private startStream(): void {
    const total = this.tokens().length;
    if (total === 0 || this.emitted() >= total) return;
    if (this.reducedMotion) {
      this.emitted.set(total);
      return;
    }

    this.revealTimer = setInterval(() => {
      const next = this.emitted() + 1;
      this.emitted.set(next);
      if (next >= total) clearInterval(this.revealTimer);
    }, this.timing.msPerToken);
  }
}
