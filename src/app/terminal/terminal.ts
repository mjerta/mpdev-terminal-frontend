import {
  Component,
  DestroyRef,
  ElementRef,
  InjectionToken,
  afterNextRender,
  afterRenderEffect,
  computed,
  effect,
  inject,
  input,
  signal,
  untracked,
  viewChild,
} from '@angular/core';
import { CommandStore } from './command.store';
import { TerminalBoot } from './boot';
import {
  commandNotFound,
  EXIT_NOT_FOUND,
  resolveCommand,
  TerminalCommandContext,
} from './commands';
import { SettingsStore } from './settings.store';
import { LineKind, RenderLine, spliceBlock, trailingBackslashes } from './line';
import { Neofetch } from './neofetch/neofetch';
import { CvBlock } from './cv/cv';
import { CV_SOURCE } from './cv/cv.source';
import { KanbanBlock } from './kanban/kanban';
import { KANBAN_SOURCE } from './kanban/kanban.source';
import { CvProfile } from './cv/cv.model';
import { downloadCvPdf } from './cv/cv.pdf';
import { buildContinuation, buildPrompt, PromptSegment } from './prompt';
import { FICTIONAL_TERMINAL, FontChoice, TerminalConfig } from './terminal.config';
import { VisibleViewport } from './visible-viewport';

/** Shared empty array: a stable reference keeps the inner loop from re-rendering. */
const NO_SEGMENTS: readonly PromptSegment[] = [];

/**
 * The rhythm of the hold gesture that reveals the history arrows.
 *
 * A token rather than constants for the same reason the boot and reveal timings
 * are: the tests can shrink the two-second wait to nothing instead of paying it.
 */
export interface HoldTiming {
  /** How long the press has to stay still before it counts as a hold. */
  readonly ms: number;
  /** How far the finger may wander before the press becomes a scroll, in px. */
  readonly slopPx: number;
  /** How long the arrows stay after the last tap before hiding themselves. */
  readonly idleMs: number;
}

export const HOLD_TIMING = new InjectionToken<HoldTiming>('terminal.holdTiming', {
  providedIn: 'root',
  factory: () => ({ ms: 1200, slopPx: 12, idleMs: 6000 }),
});

/**
 * A fictional terminal: no PTY, no shell, no input element doing the work.
 *
 * Keystrokes are captured by an invisible helper input (so mobile browsers will
 * still raise a keyboard) and rendered from our own buffer. The caret is an
 * inline box that trails the text of the last logical line, so the browser places
 * it for us and no cell math is needed while the caret can only sit at the end.
 *
 * The buffer is one string that may contain newlines. `logicalLines` splits it so
 * each line is rendered as its own paragraph: that keeps "one <p> == one line you
 * typed" true, which is what stops a soft wrap from being confused with a real
 * newline.
 *
 * Two separate things are held here, which is deliberate:
 * - `scrollback` is what is on screen. Session-only, and what `clear` erases.
 * - `commands` is the history of what you typed. Persisted, and untouched by
 *   `clear`. Deriving one from the other is what made `clear` eat history, which
 *   no real shell does.
 */
@Component({
  selector: 'app-terminal',
  templateUrl: './terminal.html',
  styleUrl: './terminal.scss',
  imports: [Neofetch, CvBlock, KanbanBlock],
})
export class Terminal implements TerminalCommandContext {
  protected readonly config: TerminalConfig = FICTIONAL_TERMINAL;

  /**
   * The active palette id, only used by the `neofetch` report.
   *
   * The prompt itself never needs this: it asks for ANSI colour names and lets the
   * stylesheet resolve them against the theme. A report has to print the name as
   * text, though, so the id is passed down from the container that owns it.
   */
  readonly theme = input('tokyo-night');

  /** True while a command is executing (prevents overlapping menu runs). */
  private running = false;
  /** Public read for the menu. */
  readonly activeFontId = computed(() => this.fontChoice().id);
  /** Public read for the menu. */
  readonly loggedIn = computed(() => this.account() !== null);

  /** Lines on screen, oldest first. Empty entries are kept: a shell still shows a prompt. */
  protected readonly scrollback = signal<readonly RenderLine[]>([]);
  /** The persisted command history, oldest first. */
  private readonly commands = signal<readonly string[]>([]);
  /** How many commands have been remembered. `neofetch` reports it. */
  protected readonly commandCount = computed(() => this.commands().length);
  /** What is currently typed after the prompt; may span several lines. */
  protected readonly input = signal('');

  /** Solid rather than blinking for a moment after each keystroke. */
  protected readonly typing = signal(false);
  private typingTimer: ReturnType<typeof setTimeout> | undefined;

  /** Brief slide-out when a swipe-right submits the command. */
  protected readonly swipeExit = signal(false);
  /** Live horizontal drag offset for swipe-to-submit. */
  protected readonly swipeOffsetX = signal(0);
  protected readonly swipeDragging = signal(false);
  protected readonly swipeOpacity = computed(() => {
    const x = this.swipeOffsetX();
    if (x <= 0) return null;
    return String(Math.max(0.25, 1 - x / 280));
  });

  /*
    History browsing. `historyIndex` is null while the live line is your own
    text; once you walk back it is the position in `commands` being shown, and
    `draft` holds what you had typed so coming back past the newest entry
    restores it - the same contract readline keeps.
  */
  private historyIndex: number | null = null;
  private draft = '';

  /**
   * Where the hold-revealed arrows are, in host coordinates; null when hidden.
   * They appear where the finger is, because that is the spot the user is
   * already looking at.
   */
  protected readonly historyNav = signal<{ x: number; y: number } | null>(null);
  protected readonly historyToast = signal<{ label: string; detail: string; tone: 'oldest' | 'newest' | 'middle' | 'draft' } | null>(null);
  private holdTimer: ReturnType<typeof setTimeout> | undefined;
  private hideTimer: ReturnType<typeof setTimeout> | undefined;
  private historyToastTimer: ReturnType<typeof setTimeout> | undefined;
  private holdStart: { x: number; y: number } | null = null;
  private holdMoved = false;
  private holdFired = false;
  private swipeStart: { x: number; y: number } | null = null;
  private readonly hold = inject(HOLD_TIMING);

  /*
    Tap trial: double-tap goes back one command, triple-tap goes forward. A
    single tap still focuses the input, but only after the tap window so it does
    not race a second/third tap. Touch-only; mouse keeps its normal click.
  */
  private tapCount = 0;
  private tapTimer: ReturnType<typeof setTimeout> | undefined;
  private lastTapAt = 0;
  private lastTapX = 0;
  private lastTapY = 0;
  private readonly tapWindowMs = 320;

  /** Whether the view is parked at the bottom, which decides if we auto-follow. */
  private atBottom = true;

  /** One-shot guard: the startup `neofetch` is printed at most once per session. */
  private motdShown = false;

  /**
   * The family in use, which starts as the config default and ends wherever the
   * `font` command puts it.
   *
   * A signal rather than a field because the published CSS property, the report's
   * `Font` row and the command's own reply all read it, and all three have to agree
   * at any moment - including mid-session after a `font mono`.
   */
  protected readonly fontChoice = signal<FontChoice>(FICTIONAL_TERMINAL.fonts[0]);
  /** What IndexedDB holds, as opposed to what is on screen. Null when never saved. */
  private readonly savedFont = signal<string | null>(null);

  private readonly scroller = viewChild<ElementRef<HTMLElement>>('scroller');
  private readonly capture = viewChild<ElementRef<HTMLInputElement>>('capture');
  private readonly settings = inject(SettingsStore);
  private readonly boot = inject(TerminalBoot);

  /** Read only for its `height` signal, which the scroll pin depends on. */
  private readonly viewport = inject(VisibleViewport);
  private readonly store = inject(CommandStore);
  private readonly cvSource = inject(CV_SOURCE);
  private readonly kanbanSource = inject(KANBAN_SOURCE) as import('./kanban/kanban.source').GatewayKanbanSource;
  /**
   * This visitor's name, loaded from IndexedDB. `guest` shows for the moment
   * before it resolves, because IndexedDB reads are asynchronous where a
   * configured `user` is not.
   */
  private readonly guest = signal<string | null>(null);
  /** Logged-in account label derived from the saved JWT, if any. */
  private readonly account = signal<string | null>(null);

  /** A configured user pins the name; otherwise logged-in account, then guest. */
  protected readonly user = computed(() => this.config.user ?? this.account() ?? this.guest() ?? 'guest');

  /*
    The prompt is a list of styled segments rather than one string, because that
    is the shape starship actually emits: each module carries its own style. The
    builder is in prompt.ts and records what `starship prompt` really produced on
    this machine. Trailing spaces live inside the segment text, since the Angular
    compiler strips whitespace between inline elements.
  */
  /**
   * Exit status of the last command, null until one has run. starship's whole
   * success/error symbol mechanism rests on this, so it is kept explicitly
   * rather than as a boolean: a real `$?` is a number.
   */
  private readonly lastStatus = signal<number | null>(null);

  /** Null means "nothing has run yet", which is not a failure. */
  private readonly failed = computed(() => {
    const status = this.lastStatus();
    return status !== null && status !== 0;
  });

  /**
   * Both prompt variants, built once and cached.
   *
   * Two arrays rather than one, so each committed line keeps the glyph it was
   * echoed with while the live line follows the current status. A single
   * status-driven array is the bug this avoids: every prompt in the scrollback
   * would flip to `✗` the first time a command failed.
   */
  private readonly promptVariants = computed(() => {
    const shared = {
      user: this.user(),
      host: this.config.host,
      cwd: this.config.cwd,
      symbol: this.config.promptSymbol,
      errorSymbol: this.config.errorSymbol,
      /*
        Withheld until the identity source has answered. The placeholder name would
        otherwise read as a settled answer: `guest@mpdev` is indistinguishable from
        a real guest that happens to be called "guest".

        Keyed on this one source rather than overall readiness, so a slow or missing
        unrelated source (a theme, a history) cannot hide the visitor's name forever.
      */
      showIdentity: this.config.showUserHost && this.boot.has('identity'),
    };
    return {
      ok: buildPrompt({ ...shared, failed: false }),
      failed: buildPrompt({ ...shared, failed: true }),
    };
  });

  /** PS2 for continuation lines. */
  protected readonly continuationSegments = computed(() =>
    buildContinuation(this.config.continuationSymbol),
  );

  /**
   * Segments for a committed line. Takes the whole line, not just its kind,
   * because the glyph depends on the status recorded when it was echoed. Output
   * lines get a shared empty array, and every branch returns a stable reference
   * so the inner loop does not re-render on unrelated change detection.
   */
  protected segmentsFor(line: RenderLine): readonly PromptSegment[] {
    if (line.kind === 'primary')
      return line.failed ? this.promptVariants().failed : this.promptVariants().ok;
    if (line.kind === 'continuation') return this.continuationSegments();
    return NO_SEGMENTS;
  }

  /** The line being typed: PS1 on its first line, PS2 on any that follow. */
  protected liveSegments(isFirst: boolean): readonly PromptSegment[] {
    if (!isFirst) return this.continuationSegments();
    return this.failed() ? this.promptVariants().failed : this.promptVariants().ok;
  }

  /**
   * Whether this line gets starship's `add_newline` gap above it: primary
   * prompts only, since continuation and output lines belong to the block above.
   *
   * That includes the very first prompt of a session. Checked against the real
   * thing rather than assumed: `starship prompt` at $HOME emits a leading
   * newline before any prompt, so starting with one gap is the faithful
   * behaviour, not a stray blank line.
   */
  protected readonly showsGapBefore = (kind: LineKind): boolean =>
    this.config.addNewline && kind === 'primary';

  /** Always at least one entry, so the caret has a line to sit on. */
  protected readonly logicalLines = computed(() => this.input().split('\n'));

  /**
   * What to show in place of typed text while stored state is still arriving.
   *
   * Empty once anything has been typed, so a slow boot can never overwrite or sit
   * under what the visitor is actually entering.
   */
  protected readonly bootHint = computed(() =>
    this.input() === '' && this.boot.showLoader() ? this.boot.hint() : '',
  );

  /**
   * What the muted span on the live line shows: the loader's hint while booting.
   * Typing hides it immediately.
   */
  protected readonly liveHint = computed(() => {
    if (this.input() !== '') return '';
    if (this.boot.showLoader()) return this.boot.hint();
    return '';
  });

  constructor(
    private readonly host: ElementRef<HTMLElement>,
    destroyRef: DestroyRef,
  ) {
    destroyRef.onDestroy(() => {
      clearTimeout(this.typingTimer);
      clearTimeout(this.holdTimer);
      clearTimeout(this.hideTimer);
    });

    // Publish the config as the custom properties the Tailwind utilities read.
    // --animate-caret is written as the whole shorthand on purpose: a nested
    // var() in the token would be substituted at :root and could not be retuned
    // from here.
    //
    // Two families, deliberately. `--font-terminal` follows the visitor's choice and
    // is what the text, the caret and the report are drawn in. `--font-logo` does not
    // move: the `neofetch` art is a grid of cells, and a device family that has to
    // substitute a face for the box-drawing range puts those cells on a different
    // pitch from its own spaces, which is the lean. The picture stays in the one face
    // known to be uniform; see `font.logoFamily`.
    effect(() => {
      const { font, cursor } = this.config;
      const style = this.host.nativeElement.style;
      style.setProperty('--font-terminal', this.fontChoice().family);
      style.setProperty('--font-logo', font.logoFamily);
      style.setProperty('--text-terminal', font.size);
      style.setProperty('--leading-terminal', font.lineHeight);
      style.setProperty('--animate-caret', `caret-blink ${cursor.blinkMs}ms step-end infinite`);
    });

    // Keep the newest line in view.
    //
    // This must be afterRenderEffect, not effect: the scroll write reads
    // scrollHeight, and a plain effect runs while the new lines are still in
    // pending DOM operations. It then measures the *old* height, writes a number
    // that the browser clamps to the pre-update bottom, and silently leaves the
    // newest line off screen. Reading the signals here registers them as
    // dependencies, so this runs again after every edit.
    //
    // viewport.height() is read for the same reason: when the on-screen keyboard
    // opens, the text has not changed but the shell has just become much
    // shorter, and without this the caret line would stay pinned below the fold.
    afterRenderEffect(() => {
      this.scrollback();
      this.input();
      this.viewport.height();
      const el = this.scroller()?.nativeElement;
      // Only follow the output if the user is already parked at the bottom, so
      // scrolling back through the log is not yanked away by the next line.
      if (el && this.atBottom) el.scrollTop = el.scrollHeight;
    });

    // Streaming blocks (neofetch/cv) grow after they are appended, so the
    // scrollback signal alone won't re-pin. Keep following while at bottom.
    afterNextRender(() => {
      const el = this.scroller()?.nativeElement;
      if (!el) return;
      const stick = (): void => {
        if (this.atBottom) el.scrollTop = el.scrollHeight;
      };
      const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(stick) : null;
      ro?.observe(el);
      const mo = typeof MutationObserver !== 'undefined'
        ? new MutationObserver(stick)
        : null;
      mo?.observe(el, { childList: true, subtree: true, characterData: true });
      destroyRef.onDestroy(() => {
        ro?.disconnect();
        mo?.disconnect();
      });
    });

    void this.restore();

    /*
      The MOTD: one `neofetch` block, printed the moment the boot screen lifts.

      The scrollback length is read through `untracked` on purpose. This effect has
      to fire on the reveal, not on every later scrollback edit; tracking the length
      would re-run it each time a command printed something, leaving the one-shot
      flag as the only thing between the visitor and a second copy.

      Skipped when the scrollback is not empty: a command committed during the dwell
      is already on screen, and a report pushed under it would read as that command's
      output rather than as the greeting it is.
    */
    effect(() => {
      if (!this.boot.revealed() || this.motdShown) return;
      if (untracked(() => this.scrollback().length) > 0) return;
      this.motdShown = true;
      this.showNeofetch();
    });

    // Both reads can land after the view is gone, so guard the writes.
    let alive = true;
    destroyRef.onDestroy(() => {
      alive = false;
    });
    // Capture OAuth redirect token before anything else renders.
    this.consumeKanbanTokenFromUrl();

    if (this.config.user) {
      // Nothing to look up, but the source still counts as settled.
      this.boot.mark('identity');
    } else {
      void this.settings.guestName().then((name) => {
        /*
          Marked unconditionally: this is app-level readiness, not view state, so a
          view torn down mid-read must not leave the loader waiting forever.
        */
        this.boot.mark('identity');
        if (alive) this.guest.set(name);
      });
    }

    /*
      The chosen font, read the same way the name is.

      Marking `font` as a boot source is what makes the stored choice the *first*
      one painted: the loader does not lift until this read answers, so there is no
      swap visible under it. Without the mark the terminal would boot in the default
      face and change every cell on screen a beat later.

      An id that is not in the catalogue is dropped rather than trusted - the same
      rule the container applies to a theme that has since been removed. It is not
      remembered as saved either: a choice that cannot be applied is not one the
      reload will bring back, so reporting it would promise something the app cannot
      do.
    */
    void this.settings.load<string>(SettingsStore.FONT).then((stored) => {
      this.boot.mark('font');
      const choice = FICTIONAL_TERMINAL.fonts.find((candidate) => candidate.id === stored);
      if (!alive || !choice) return;
      this.fontChoice.set(choice);
      this.savedFont.set(choice.id);
    });
  }

  /**
   * Load the saved command history. Prepending rather than setting means a command
   * recorded while the read is in flight cannot be lost, whichever order the two
   * resolve in.
   *
   * The screen itself is not restored: reloading opens a fresh session with a
   * blank scrollback and the full history behind it, which is what opening a new
   * terminal tab does.
   */
  private async restore(): Promise<void> {
    const stored = await this.store.load();
    /*
      Marked before the early return: boot has to complete whether or not there
      was anything to restore, otherwise an empty history would leave the loader
      hanging on a source that is never going to answer.
    */
    this.boot.mark('history');
    if (stored.length === 0) return;
    this.commands.update((current) => [...stored.map((command) => command.text), ...current]);
  }

  /** Track whether the user is at the bottom, which decides if we auto-follow. */
  protected onScroll(event: Event): void {
    // A scrolling finger is not a holding one, whatever the timer thought.
    this.cancelHold();
    const el = event.target as HTMLElement;
    this.atBottom = el.scrollHeight - el.clientHeight - el.scrollTop <= 1;
  }

  protected focusCapture(): void {
    this.capture()?.nativeElement.focus();
  }

  protected onKeydown(event: KeyboardEvent): void {
    this.settleCaret();

    /*
      ↑ / ↓ walk the command history, the same thing the hold-revealed arrows
      do. A soft keyboard has no arrow keys, which is why the gesture exists -
      the shared recall logic is below, used by both.
    */
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      event.preventDefault();
      if (event.key === 'ArrowUp') this.recallPrevious();
      else this.recallNext();
      return;
    }

    if (event.key === 'Enter') {
      event.preventDefault();
      // Shift+Enter breaks the line without submitting. A soft keyboard has no
      // shift+Enter at all, so mobile relies on the backslash path instead.
      if (event.shiftKey) {
        this.newline();
      } else {
        void this.submit();
      }
      return;
    }

    // With a real keyboard the capture input is always empty, so Backspace
    // produces no beforeinput event and has to be handled here. When it does
    // hold text (mid-composition) we let beforeinput handle it instead.
    if (event.key === 'Backspace' && !event.isComposing && this.captureValue() === '') {
      event.preventDefault();
      // When the buffer ends in a newline this deletes it, which rejoins the two
      // lines — the same thing a real terminal does.
      this.exitBrowsing();
      this.pop();
    }
  }

  protected onBeforeInput(event: Event): void {
    const inputEvent = event as InputEvent;
    const type = inputEvent.inputType;

    /*
      Any real typing ends the history walk: the recalled text becomes an edited
      draft rather than a position in the log, so the next recall starts from the
      newest command again. Recall itself sets the buffer directly and never
      passes through here.
    */
    this.exitBrowsing();

    // Everything is preventDefault-ed: the buffer is the single source of truth
    // and the helper input is never allowed to accumulate text.
    if (type === 'insertParagraph') {
      event.preventDefault();
      this.settleCaret();
      void this.submit();
      return;
    }

    if (type === 'insertLineBreak') {
      event.preventDefault();
      this.settleCaret();
      this.newline();
      return;
    }

    if (type === 'deleteContentBackward' || type === 'deleteWordBackward') {
      event.preventDefault();
      this.settleCaret();
      if (type === 'deleteWordBackward') {
        this.input.update((text) => text.replace(/\S+\s*$/, ''));
      } else {
        this.pop();
      }
      return;
    }

    if (type.startsWith('insert')) {
      event.preventDefault();
      const text = inputEvent.data;
      if (text) {
        this.settleCaret();
        this.input.update((current) => current + text);
      }
    }
  }

  /** Safety net: autocorrect can still write to the element behind our back. */
  protected onInput(event: Event): void {
    const el = event.target as HTMLInputElement;
    if (el.value) el.value = '';
  }

  private captureValue(): string {
    return this.capture()?.nativeElement.value ?? '';
  }

  private pop(): void {
    this.input.update((text) => text.slice(0, -1));
  }

  private newline(): void {
    this.input.update((buffer) => `${buffer}\n`);
  }

  /*
    History recall. Shared by the arrow keys and the hold-revealed arrows, so the
    gesture and the keyboard cannot drift apart.
  */

  /** One step older in the history: what ↑ does in a real terminal. */
  protected recallPrevious(): void {
    const history = this.commands();
    if (history.length === 0) return;

    if (this.historyIndex === null) {
      // Stepping away from your own text: keep it, so ↓ past the newest entry
      // brings it back instead of losing what was half typed.
      this.draft = this.input();
      this.historyIndex = history.length - 1;
    } else {
      this.historyIndex = Math.max(0, this.historyIndex - 1);
    }
    const idx = this.historyIndex;
    const cmd = history[idx];
    this.input.set(cmd);
    const total = history.length;
    const tone = idx === 0 ? 'oldest' : (idx === total - 1 ? 'newest' : 'middle');
    this.showHistoryToast(`history ${idx + 1}/${total}`, this.toastDetail(cmd), tone);
    this.remainVisible();
  }

  /** One step newer, and past the end back to the draft you left. */
  protected recallNext(): void {
    if (this.historyIndex === null) return;

    const history = this.commands();
    if (this.historyIndex < history.length - 1) {
      this.historyIndex += 1;
      const idx = this.historyIndex;
      const cmd = history[idx];
      this.input.set(cmd);
      const total = history.length;
      const tone = idx === total - 1 ? 'newest' : (idx === 0 ? 'oldest' : 'middle');
      this.showHistoryToast(`history ${idx + 1}/${total}`, this.toastDetail(cmd), tone);
    } else {
      this.historyIndex = null;
      const draft = this.draft;
      this.input.set(draft);
      this.draft = '';
      this.showHistoryToast('draft', draft ? this.toastDetail(draft) : '(empty)', 'draft');
    }
    this.remainVisible();
  }

  /** Typing or running a line ends the walk and puts the arrows away. */
  private exitBrowsing(): void {
    this.historyIndex = null;
    this.draft = '';
    this.hideHistoryNav();
  }

  /*
    The hold gesture: a press that stays still for `hold.ms` reveals the ↑ ↓
    arrows at that spot. Any travel beyond the slop is a scroll, not a hold, and
    the timer is cancelled - otherwise every slow flick would end in arrows.

    Two channels, one gesture. Touch events are the primary channel on a phone:
    they fire first and are not the events the browser retires when its own
    long-press recognizer wakes up. Pointer events cover mouse and pen, and the
    touch variants are skipped so the channels cannot double-start a timer.
  */

  protected onHoldStart(event: PointerEvent): void {
    if (event.pointerType === 'touch') return; // touchstart has this one
    // Only the primary button counts; a right-click is not a hold.
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if (this.isInteractiveTarget(event.target)) return;
    this.beginHold(event.clientX, event.clientY);
  }

  protected onHoldTouchStart(event: TouchEvent): void {
    if (event.touches.length > 1) {
      this.cancelHold();
      this.resetTaps();
      return;
    }
    if (this.isInteractiveTarget(event.target)) return;
    const touch = event.touches[0];
    if (touch) this.beginHold(touch.clientX, touch.clientY);
  }

  protected onHoldMove(event: PointerEvent): void {
    if (event.pointerType === 'touch') return;
    this.moveHold(event.clientX, event.clientY);
  }

  protected onHoldTouchMove(event: TouchEvent): void {
    const touch = event.touches[0];
    if (!touch) return;
    this.moveHold(touch.clientX, touch.clientY);
    this.updateSwipeDrag(touch.clientX, touch.clientY);
  }

  /**
   * Mouse and pen end here. Touch ends are deliberately not: when the phone's
   * own long-press recognizer wakes up it can retire the pointer stream with a
   * `pointercancel`, and that must not kill the timer the touch channel started.
   */
  protected onHoldPointerEnd(event: PointerEvent): void {
    // The pointer stream can be retired mid-hold; leave the touch timer alone.
    if (event.pointerType === 'touch') return;
    const wasHold = this.holdFired;
    const moved = this.holdMoved;
    this.cancelHold();
    this.swipeStart = null;
    if (!wasHold && !moved && !this.isInteractiveTarget(event.target)) this.focusCapture();
  }

  /** A real lift: the finger left the glass, so the hold is over. */
  protected onHoldTouchEnd(event: TouchEvent): void {
    const touch = event.changedTouches?.[0];
    const wasHold = this.holdFired;
    const moved = this.holdMoved;
    const start = this.swipeStart;
    const dragging = this.swipeDragging();
    const offset = this.swipeOffsetX();
    this.cancelHold();
    this.swipeStart = null;

    if (wasHold || !touch) {
      this.resetSwipeDrag();
      return;
    }
    if (this.isInteractiveTarget(event.target)) {
      this.resetSwipeDrag();
      return;
    }

    if (dragging) {
      const shouldSubmit = offset >= 72 && this.input().trim().length > 0;
      if (shouldSubmit) {
        this.resetTaps();
        this.settleCaret();
        this.finishSwipeSubmit();
      } else {
        this.resetSwipeDrag();
      }
      return;
    }

    if (moved && start && this.isSwipeRight(start, touch.clientX, touch.clientY)) {
      this.resetTaps();
      if (this.input().trim().length > 0) {
        this.settleCaret();
        this.triggerSwipeSubmit();
      }
      return;
    }

    if (moved) return;
    this.registerTap(touch.clientX, touch.clientY);
  }

  /**
   * `touchcancel` is not a lift. The browser sends it when its own long-press
   * recognizer - or another system gesture - takes the touch stream away, and
   * the finger can still be down and still. A real lift arrives as `touchend`.
   *
   * So the timer keeps running. If the gesture really was interrupted, the cost
   * is a pill that retires on its own after a few idle seconds; that is cheaper
   * than a hold that never fires on the phones whose recognizer is awake.
   */
  protected onHoldTouchCancel(): void {
    // The timer keeps running; see above.
    this.resetSwipeDrag();
  }

  private beginHold(x: number, y: number): void {
    this.cancelHold();
    this.hideHistoryNav();
    this.resetSwipeDrag();
    this.holdStart = { x, y };
    this.swipeStart = { x, y };
    this.holdMoved = false;
    this.holdFired = false;
    this.holdTimer = setTimeout(() => {
      this.holdTimer = undefined;
      // No history yet means there is nothing to walk back to.
      if (this.commands().length === 0) return;
      this.holdFired = true;
      this.resetTaps();
      this.showHistoryNav(x, y);
    }, this.hold.ms);
  }

  private moveHold(x: number, y: number): void {
    if (!this.holdTimer || !this.holdStart) return;
    const moved = Math.hypot(x - this.holdStart.x, y - this.holdStart.y);
    if (moved > this.hold.slopPx) {
      this.holdMoved = true;
      this.resetTaps();
      this.cancelHold();
    }
  }

  private cancelHold(): void {
    if (this.holdTimer !== undefined) {
      clearTimeout(this.holdTimer);
      this.holdTimer = undefined;
    }
    this.holdStart = null;
  }

  private registerTap(x: number, y: number): void {
    const now = Date.now();
    const near = Math.hypot(x - this.lastTapX, y - this.lastTapY) < 28;
    const recent = now - this.lastTapAt < this.tapWindowMs;

    if (recent && near) this.tapCount += 1;
    else this.tapCount = 1;

    this.lastTapAt = now;
    this.lastTapX = x;
    this.lastTapY = y;

    if (this.tapTimer !== undefined) clearTimeout(this.tapTimer);

    // Triple tap resolves immediately: forward one in history.
    if (this.tapCount >= 3) {
      this.tapCount = 0;
      this.recallNext();
      return;
    }

    // Wait to see if another tap is coming; then resolve single/double.
    this.tapTimer = setTimeout(() => {
      const count = this.tapCount;
      this.tapCount = 0;
      this.tapTimer = undefined;
      if (count === 2) this.recallPrevious();
      else if (count === 1) this.focusCapture();
    }, this.tapWindowMs);
  }

  private resetTaps(): void {
    this.tapCount = 0;
    if (this.tapTimer !== undefined) {
      clearTimeout(this.tapTimer);
      this.tapTimer = undefined;
    }
  }

  /** Don't steal focus/keyboard when the user tapped an interactive control. */
  private isInteractiveTarget(target: EventTarget | null): boolean {
    if (!(target instanceof Element)) return false;
    return !!target.closest('button, a, input, textarea, select, [role="button"], .kanban-card, .kanban-project-card, .kanban-project, .kanban-modal, .kanban-modal-backdrop');
  }

  /** A deliberate right swipe executes the current input. */
  private isSwipeRight(start: { x: number; y: number }, endX: number, endY: number): boolean {
    const dx = endX - start.x;
    const dy = endY - start.y;
    return dx >= 72 && Math.abs(dx) > Math.abs(dy) * 1.5;
  }

  private updateSwipeDrag(x: number, y: number): void {
    const start = this.swipeStart;
    if (!start || this.holdFired) return;
    if (this.input().trim().length === 0) return;
    const dx = x - start.x;
    const dy = y - start.y;
    if (!this.swipeDragging()) {
      if (dx > 12 && Math.abs(dx) > Math.abs(dy) * 1.2) {
        this.swipeDragging.set(true);
      } else {
        return;
      }
    }
    this.swipeOffsetX.set(Math.max(0, Math.min(dx, 320)));
  }

  private resetSwipeDrag(): void {
    this.swipeDragging.set(false);
    this.swipeOffsetX.set(0);
  }

  private triggerSwipeSubmit(): void {
    if (this.swipeExit()) return;
    this.swipeExit.set(true);
    setTimeout(() => {
      this.swipeExit.set(false);
      void this.submit();
    }, 160);
  }

  private finishSwipeSubmit(): void {
    if (this.swipeExit()) return;
    this.swipeExit.set(true);
    // Keep the current drag offset visible; animate the rest via CSS class.
    this.swipeDragging.set(false);
    setTimeout(() => {
      this.swipeExit.set(false);
      this.resetSwipeDrag();
      void this.submit();
    }, 120);
  }

  private showHistoryNav(clientX: number, clientY: number): void {
    /*
      Positioned in host coordinates and clamped so the pill cannot leave the
      terminal, even for a hold at the very edge. The width is a constant: the
      pill contains fixed-size buttons, so it never needs measuring.
    */
    const rect = this.host.nativeElement.getBoundingClientRect();
    const half = 96;
    this.historyNav.set({
      x: Math.min(Math.max(clientX - rect.left, half), rect.width - half),
      y: Math.max(clientY - rect.top, 72),
    });
    this.remainVisible();
  }

  /** Submit the current line from the on-screen button. */
  protected submitInput(): void {
    this.settleCaret();
    void this.submit();
  }

  /** Run a command as if typed (used by the menu). Leaves the current draft alone. */
  async runCommand(line: string): Promise<void> {
    if (this.running) return;
    this.running = true;
    this.hideHistoryNav();
    this.exitBrowsing();
    try {
      const command = spliceBlock(line);
      this.recordBlock(line);
      this.rememberCommand(command);
      if (command.trim() === '') return;
      const resolution = resolveCommand(command);
      if (resolution.found) {
        const outcome = resolution.command.run(this, resolution.args);
        this.lastStatus.set((outcome instanceof Promise ? await outcome : outcome) ?? 0);
        return;
      }
      this.printOutput([commandNotFound(this.config.shell, resolution.name)]);
      this.lastStatus.set(EXIT_NOT_FOUND);
    } finally {
      this.running = false;
    }
  }

  protected hideHistoryNav(): void {
    this.historyNav.set(null);
    if (this.hideTimer !== undefined) {
      clearTimeout(this.hideTimer);
      this.hideTimer = undefined;
    }
  }

  /** Keep the arrows alive for a while after they were last used. */
  private remainVisible(): void {
    if (this.historyNav() === null) return;
    if (this.hideTimer !== undefined) clearTimeout(this.hideTimer);
    this.hideTimer = setTimeout(() => this.historyNav.set(null), this.hold.idleMs);
  }

  private showHistoryToast(label: string, detail: string, tone: 'oldest' | 'newest' | 'middle' | 'draft'): void {
    this.historyToast.set({ label, detail, tone });
    if (this.historyToastTimer !== undefined) clearTimeout(this.historyToastTimer);
    this.historyToastTimer = setTimeout(() => this.historyToast.set(null), 1400);
  }

  private toastDetail(text: string): string {
    const oneLine = text.replace(/\s+/g, ' ').trim();
    return oneLine.length > 28 ? oneLine.slice(0, 27) + '…' : oneLine;
  }

  /**
   * Enter without shift. A line whose trailing backslash count is odd is
   * unfinished in bash's eyes, so drop that one backslash and keep typing on the
   * next line. An even count means the backslash was escaped (`foo \\`) and the
   * block is complete.
   *
   * Bash splices `\<newline>` out before parsing, so committing an open block by
   * accident is not possible here: submit only ever happens on a closed line.
   */
  private async submit(): Promise<void> {
    if (this.running) return;
    /*
      Running a line ends the walk, whatever it was showing. The recalled command
      is recorded as a fresh history entry below, which is exactly what bash does.
    */
    this.exitBrowsing();

    const buffer = this.input();
    const lastLine = buffer.slice(buffer.lastIndexOf('\n') + 1);

    if (trailingBackslashes(lastLine) % 2 === 1) {
      this.input.set(`${buffer.slice(0, -1)}\n`);
      return;
    }

    this.input.set('');
    this.running = true;
    try {

    // Splice once, up front: the command that runs, the command remembered and the
    // command `history` prints are all the same one string, so they cannot drift.
    const command = spliceBlock(buffer);

    // Echo before running. A real terminal leaves the command line on screen with
    // its output under it, and bash has already recorded `history` by the time it
    // prints, so `history` lists itself last.
    this.recordBlock(buffer);
    this.rememberCommand(command);

    // An empty line runs nothing: bash prints no reply and leaves $? untouched,
    // so this must return before the not-found path can claim the blank as a
    // missing command named "".
    if (command.trim() === '') return;

    const resolution = resolveCommand(command);

    if (resolution.found) {
      /*
        Status 0 unless the command says otherwise. A promise is awaited first,
        because a command that finishes its work later must not have its success
        recorded before that work is known: `font --save` that the browser refused
        has to be followed by `✗`, not by the `❯` the call itself earned.
      */
      const outcome = resolution.command.run(this, resolution.args);
      if (outcome instanceof Promise) this.lastStatus.set((await outcome) ?? 0);
      else this.lastStatus.set(outcome ?? 0);
      return;
    }

    this.printOutput([commandNotFound(this.config.shell, resolution.name)]);
    this.lastStatus.set(EXIT_NOT_FOUND);
    } finally {
      this.running = false;
    }
  }

  /** Echo a finished block on screen, one entry per physical line. Not persisted. */
  private recordBlock(buffer: string): void {
    /*
      Read the status *now*, before anything runs: this is the glyph the prompt
      was actually showing while the line was being typed. By the time submit
      resolves the command, lastStatus has already moved on.
    */
    const failed = this.failed();
    const lines: RenderLine[] = buffer.split('\n').map((text, index) => ({
      text,
      kind: index === 0 ? 'primary' : 'continuation',
      failed,
    }));
    this.scrollback.update((scrollback) => [...scrollback, ...lines]);
  }

  /** Add to the history bash-style: blank lines are not commands, so not kept. */
  private rememberCommand(command: string): void {
    if (command.trim() === '') return;
    this.commands.update((commands) => [...commands, command]);
    void this.store.append(command);
  }

  /**
   * The `clear` command. Public because TerminalCommandContext requires it.
   *
   * Clears the screen only: the command history and the persisted log are left
   * alone, which is what a real terminal does, since its history lives in a file
   * rather than in the scrollback.
   *
   * Re-pins to the bottom afterwards: the old last line is gone, and a stale false
   * here would leave a cleared terminal refusing to follow new input.
   */
  clearScreen(): void {
    this.scrollback.set([]);
    this.atBottom = true;
  }

  /** The remembered commands, oldest first. Survives `clear` and survives reload. */
  commandList(): readonly string[] {
    return this.commands();
  }

  /** Machine output: drawn without a prompt, on screen only. */
  printOutput(lines: readonly string[]): void {
    if (lines.length === 0) return;
    const output = lines.map((text) => ({ text, kind: 'output' as const }));
    this.scrollback.update((scrollback) => [...scrollback, ...output]);
  }

  /**
   * The `neofetch` block. Public because TerminalCommandContext requires it.
   *
   * Uptime is stamped here, when the command runs, rather than read by the
   * component at paint time: a report is a snapshot, and scrolling back to it later
   * must not quietly restate how long the session has been open since.
   */
  showNeofetch(): void {
    const block: RenderLine = {
      text: '',
      kind: 'neofetch',
      uptimeMs: this.boot.uptimeMs(),
    };
    this.scrollback.update((scrollback) => [...scrollback, block]);
  }

  /**
   * Resolve before appending, so the line owns the exact CV snapshot it prints.
   * The async source is the future HTTP/LinkedIn seam; the command stays the same.
   */
  async showCv(): Promise<void> {
    const cv: CvProfile = await this.cvSource.load();
    const block: RenderLine = { text: '', kind: 'cv', cv };
    this.scrollback.update((scrollback) => [...scrollback, block]);
  }

  /** Download the current CV as a PDF file. */
  async downloadCv(): Promise<void | number> {
    const cv: CvProfile = await this.cvSource.load();
    try {
      downloadCvPdf(cv);
      this.printOutput(['Downloaded maarten-postma-cv.pdf']);
    } catch {
      this.printOutput(['cv: could not create the PDF download']);
      return 1;
    }
  }

  /** Start Google OAuth via gateway; token comes back in URL hash. */
  login(): void | number {
    if (typeof window === 'undefined') return 1;
    const gatewayOrigin = this.kanbanGatewayOrigin();
    const returnTo = window.location.origin + window.location.pathname;
    const url = gatewayOrigin + '/auth/terminal/login?returnTo=' + encodeURIComponent(returnTo);
    this.printOutput(['Redirecting to Google login...']);
    window.location.href = url;
  }

  private kanbanGatewayOrigin(): string {
    // base is like https://gateway.mpdev.nl/project-manager-backend/api/v1
    try {
      return new URL(this.kanbanSourceBase()).origin;
    } catch {
      return 'https://gateway.mpdev.nl';
    }
  }

  private kanbanSourceBase(): string {
    // GatewayKanbanSource stores baseUrl privately; read via known shape.
    return (this.kanbanSource as unknown as { baseUrl?: string }).baseUrl
      ?? 'https://gateway.mpdev.nl/project-manager-backend/api/v1';
  }

  private consumeKanbanTokenFromUrl(): void {
    if (typeof window === 'undefined') return;
    const hash = window.location.hash?.startsWith('#') ? window.location.hash.slice(1) : '';
    if (!hash) {
      this.syncAccountFromToken(this.kanbanSource.getToken());
      return;
    }
    const params = new URLSearchParams(hash);
    const token = params.get('access_token') || params.get('token');
    if (!token) {
      this.syncAccountFromToken(this.kanbanSource.getToken());
      return;
    }
    this.kanbanSource.setToken(token);
    this.syncAccountFromToken(token);
    // Clean the URL so the token doesn't linger in history.
    const clean = window.location.origin + window.location.pathname + window.location.search;
    window.history.replaceState(null, '', clean);
    this.printOutput(['logged in (token saved)']);
  }

  private syncAccountFromToken(token: string | null): void {
    if (!token) {
      this.account.set(null);
      return;
    }
    this.account.set(this.accountFromJwt(token));
  }

  private accountFromJwt(token: string): string | null {
    try {
      const parts = token.split('.');
      if (parts.length < 2) return null;
      const base64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
      const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, '=');
      const json = JSON.parse(atob(padded)) as Record<string, unknown>;
      const candidate = json['email'] ?? json['preferred_username'] ?? json['name'] ?? json['sub'];
      if (typeof candidate !== 'string' || !candidate.trim()) return null;
      const value = candidate.trim();
      // keep prompt compact
      return value.includes('@') ? value.split('@')[0] : value;
    } catch {
      return null;
    }
  }

  /** Read-only Kanban board snapshot from the project-manager API (via gateway). */
  async showKanban(): Promise<void | number> {
    try {
      const board = await this.kanbanSource.load();
      const block: RenderLine = { text: '', kind: 'kanban', kanban: board };
      this.scrollback.update((scrollback) => [...scrollback, block]);
    } catch (err) {
      this.printOutput([`kanban: could not load board (${this.errorMessage(err)})`]);
      return 1;
    }
  }

  logout(): void {
    this.kanbanSource.clearToken();
    this.account.set(null);
    this.printOutput(['logged out (token cleared)']);
  }

  async kanbanProjects(): Promise<void | number> {
    try {
      const projects = await this.kanbanSource.listProjects();
      if (projects.length === 0) {
        this.printOutput(['No projects.']);
        return;
      }
      this.printOutput(projects.map((p) => `${p.id}  ${p.title}${p.description ? ` - ${p.description}` : ''}`));
    } catch (err) {
      this.printOutput([`kanban: could not list projects (${this.errorMessage(err)})`]);
      return 1;
    }
  }

  async kanbanStatuses(): Promise<void | number> {
    try {
      const statuses = await this.kanbanSource.listStatuses();
      if (statuses.length === 0) {
        this.printOutput(['No statuses.']);
        return;
      }
      this.printOutput(statuses.map((s) => `${s.id}  ${s.name}${s.description ? ` - ${s.description}` : ''}`));
    } catch (err) {
      this.printOutput([`kanban: could not list statuses (${this.errorMessage(err)})`]);
      return 1;
    }
  }

  async kanbanAddProject(title: string, description: string): Promise<void | number> {
    try {
      const created = await this.kanbanSource.createProject({ title, description });
      this.printOutput([`created project ${created.id}: ${created.title}`]);
      await this.showKanban();
    } catch (err) {
      this.printOutput([`kanban: could not create project (${this.errorMessage(err)})`]);
      return 1;
    }
  }

  async kanbanAddTask(projectId: number, statusId: number, name: string, description: string): Promise<void | number> {
    try {
      const created = await this.kanbanSource.createTask({
        projectId,
        statusId,
        name,
        description,
      });
      this.printOutput([`created task ${created.id}: ${created.name} [project ${created.projectId}, status ${created.statusId}]`]);
      await this.showKanban();
    } catch (err) {
      this.printOutput([`kanban: could not create task (${this.errorMessage(err)})`]);
      return 1;
    }
  }

  async kanbanMoveTask(taskId: number, statusId: number): Promise<void | number> {
    try {
      const task = await this.kanbanSource.getTask(taskId);
      const updated = await this.kanbanSource.updateTask(taskId, {
        name: task.name,
        description: task.description ?? '',
        projectId: task.projectId,
        statusId,
      });
      this.printOutput([`moved task ${updated.id}: ${updated.name} -> status ${updated.statusId} (${updated.statusName})`]);
      await this.showKanban();
    } catch (err) {
      this.printOutput([`kanban: could not move task (${this.errorMessage(err)})`]);
      return 1;
    }
  }

  async kanbanEditTask(
    taskId: number,
    patch: { name?: string; description?: string; projectId?: number; statusId?: number },
  ): Promise<void | number> {
    try {
      const task = await this.kanbanSource.getTask(taskId);
      const updated = await this.kanbanSource.updateTask(taskId, {
        name: patch.name ?? task.name,
        description: patch.description ?? task.description ?? '',
        projectId: patch.projectId ?? task.projectId,
        statusId: patch.statusId ?? task.statusId,
      });
      this.printOutput([`updated task ${updated.id}: ${updated.name}`]);
      await this.showKanban();
    } catch (err) {
      this.printOutput([`kanban: could not update task (${this.errorMessage(err)})`]);
      return 1;
    }
  }

  protected async onKanbanTaskMoved(lineIndex: number, event: { taskId: number; statusId: number }): Promise<void> {
    try {
      const task = await this.kanbanSource.getTask(event.taskId);
      if (task.statusId === event.statusId) return;
      await this.kanbanSource.updateTask(event.taskId, {
        name: task.name,
        description: task.description ?? '',
        projectId: task.projectId,
        statusId: event.statusId,
      });
      await this.refreshKanbanLine(lineIndex);
    } catch (err) {
      this.printOutput([`kanban: could not move task (${this.errorMessage(err)})`]);
    }
  }

  protected async onKanbanTaskEdited(
    lineIndex: number,
    event: { taskId: number; patch: { name?: string; description?: string } },
  ): Promise<void> {
    try {
      const task = await this.kanbanSource.getTask(event.taskId);
      await this.kanbanSource.updateTask(event.taskId, {
        name: event.patch.name ?? task.name,
        description: event.patch.description ?? task.description ?? '',
        projectId: task.projectId,
        statusId: task.statusId,
      });
      await this.refreshKanbanLine(lineIndex);
    } catch (err) {
      this.printOutput([`kanban: could not edit task (${this.errorMessage(err)})`]);
    }
  }

  protected async onKanbanTaskAdded(
    lineIndex: number,
    event: { name: string; description: string; projectId: number; statusId: number },
  ): Promise<void> {
    try {
      await this.kanbanSource.createTask({
        name: event.name,
        description: event.description,
        projectId: event.projectId,
        statusId: event.statusId,
      });
      await this.refreshKanbanLine(lineIndex);
    } catch (err) {
      this.printOutput([`kanban: could not add task (${this.errorMessage(err)})`]);
    }
  }

  protected async onKanbanProjectAdded(
    lineIndex: number,
    event: { title: string; description: string },
  ): Promise<void> {
    try {
      await this.kanbanSource.createProject({ title: event.title, description: event.description });
      await this.refreshKanbanLine(lineIndex);
    } catch (err) {
      this.printOutput([`kanban: could not add project (${this.errorMessage(err)})`]);
    }
  }

  private async refreshKanbanLine(lineIndex: number): Promise<void> {
    const board = await this.kanbanSource.load();
    this.scrollback.update((lines) =>
      lines.map((line, i) => (i === lineIndex && line.kind === 'kanban' ? { ...line, kanban: board } : line)),
    );
  }

  private errorMessage(err: unknown): string {
    return err instanceof Error ? err.message : 'unknown error';
  }

  /** The selectable fonts. Config order, which is the order `--list` should show. */
  fontCatalogue(): readonly FontChoice[] {
    return FICTIONAL_TERMINAL.fonts;
  }

  currentFont(): FontChoice {
    return this.fontChoice();
  }

  savedFontId(): string | null {
    return this.savedFont();
  }

  /**
   * Select for this session.
   *
   * Returns false rather than throwing for an unknown id: the command has to say
   * "no such font" and leave the screen exactly as it was, which is also what makes
   * trying a font out safe - a wrong guess cannot half-apply a family.
   */
  selectFont(id: string): boolean {
    const choice = FICTIONAL_TERMINAL.fonts.find((candidate) => candidate.id === id);
    if (!choice) return false;
    this.fontChoice.set(choice);
    return true;
  }

  /**
   * Persist the choice on screen, reporting whether the browser accepted the write.
   *
   * `savedFont` only moves when the transaction completed. A refusal - private
   * mode, quota, a second tab holding the database - leaves the reported state
   * saying "session only", which is true, rather than "saved", which would not be.
   */
  async saveFont(): Promise<boolean> {
    const chosen = this.fontChoice().id;
    const stored = await this.settings.save(SettingsStore.FONT, chosen);
    if (stored) this.savedFont.set(chosen);
    return stored;
  }

  private settleCaret(): void {
    this.typing.set(true);
    clearTimeout(this.typingTimer);
    this.typingTimer = setTimeout(
      () => this.typing.set(false),
      this.config.cursor.steadyAfterKeyMs,
    );
  }
}
