import { Component, computed, input, output, signal } from '@angular/core';
import { Theme } from '../../framework/themes';
import { FontChoice } from '../../terminal/terminal.config';

export type MenuAction =
  | { kind: 'command'; command: string }
  | { kind: 'theme'; id: string }
  | { kind: 'font'; id: string };

type Section = 'root' | 'theme' | 'font' | 'cv' | 'kanban';

@Component({
  selector: 'app-menu',
  standalone: true,
  templateUrl: './menu.html',
  styleUrl: './menu.scss',
})
export class Menu {
  readonly themes = input.required<readonly Theme[]>();
  readonly fonts = input.required<readonly FontChoice[]>();
  readonly themeId = input.required<string>();
  readonly fontId = input.required<string>();
  readonly loggedIn = input(false);

  readonly action = output<MenuAction>();

  protected readonly isOpen = signal(false);
  protected readonly section = signal<Section>('root');

  protected readonly currentThemeName = computed(
    () => this.themes().find((t) => t.id === this.themeId())?.name ?? this.themeId(),
  );

  protected readonly currentFontName = computed(
    () => this.fonts().find((f) => f.id === this.fontId())?.label ?? this.fontId(),
  );

  protected toggle(): void {
    const next = !this.isOpen();
    this.isOpen.set(next);
    if (!next) this.section.set('root');
  }

  protected close(): void {
    this.isOpen.set(false);
    this.section.set('root');
  }

  protected openSection(section: Section): void {
    this.section.set(section);
  }

  protected back(): void {
    this.section.set('root');
  }

  protected pickTheme(id: string): void {
    this.action.emit({ kind: 'theme', id });
    this.close();
  }

  protected pickFont(id: string): void {
    this.action.emit({ kind: 'font', id });
    this.close();
  }

  protected run(command: string): void {
    this.action.emit({ kind: 'command', command });
    this.close();
  }
}
