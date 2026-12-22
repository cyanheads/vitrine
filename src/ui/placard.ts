/**
 * @file ui/placard.ts
 * The card beside the case. It introduces the piece until the star rests on a
 * creature, then it becomes that creature's label. The star lights it.
 */

import { noteNames } from '../sound/harmony.ts';
import type { Creature } from '../world/creature.ts';
import type { World } from '../world/world.ts';

const LINGER_SECONDS = 2.6;
const NOTICE_SECONDS = 0.18;

export type LinkOutcome = 'copied' | 'address' | 'empty';

const LINK_REPLIES: Record<LinkOutcome, string> = {
  copied: 'Link copied',
  address: 'In address bar',
  empty: 'Draw first',
};

export interface PlacardActions {
  toggleSound(): boolean;
  /** Where the link ended up, or 'empty' when there is no glass to share. */
  copyLink(): Promise<LinkOutcome>;
  empty(): void;
}

function find<T extends Element>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (!element) throw new Error(`The page is missing ${selector}.`);
  return element;
}

function list(names: readonly string[]): string {
  if (names.length < 2) return names.join('');
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

function describeDate(date: Date): string {
  const time = date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  const today = new Date().toDateString() === date.toDateString();
  const day = today ? 'today' : date.toLocaleDateString([], { month: 'long', day: 'numeric' });
  return `Drawn ${day} at ${time}`;
}

export class Placard {
  private readonly card = find<HTMLElement>('.placard');
  private readonly about = find<HTMLElement>('.about');
  private readonly specimen = find<HTMLElement>('.specimen');
  private readonly name = find<HTMLElement>('.specimen h2');
  private readonly drawn = find<HTMLElement>('.specimen .drawn');
  private readonly sings = find<HTMLElement>('.specimen .sings');
  private readonly sound = find<HTMLButtonElement>('#sound');
  private readonly link = find<HTMLButtonElement>('#link');
  private subject: Creature | null = null;
  private candidate: Creature | null = null;
  private candidateFor = 0;
  private away = 0;
  private box = { x: 0, y: 0, width: 1, height: 1 };

  /** Told whenever the card moves or changes size, in CSS pixels. */
  onPlaced: (box: { x: number; y: number; width: number; height: number }) => void = () => {};

  constructor(actions: PlacardActions) {
    this.sound.addEventListener('click', () => this.showSound(actions.toggleSound()));
    this.link.addEventListener('click', async () => {
      this.link.textContent = LINK_REPLIES[await actions.copyLink()];
      setTimeout(() => {
        this.link.textContent = 'Copy link';
      }, 2200);
    });
    find<HTMLButtonElement>('#empty').addEventListener('click', () => actions.empty());
    new ResizeObserver(() => this.measure()).observe(this.card);
    addEventListener('resize', () => this.measure());
  }

  showSound(on: boolean): void {
    this.sound.textContent = on ? 'Sound on' : 'Sound off';
    this.sound.setAttribute('aria-pressed', String(on));
  }

  reveal(): void {
    this.card.dataset.shown = 'true';
  }

  /** Someone has drawn; on small screens the introduction can step aside. */
  settle(): void {
    this.card.dataset.settled = 'true';
  }

  /** Replace the introduction with a problem and what to do about it. */
  explain(title: string, detail: string): void {
    this.about.replaceChildren();
    const heading = document.createElement('h1');
    heading.textContent = title;
    const body = document.createElement('p');
    body.textContent = detail;
    this.about.append(heading, body);
    find<HTMLElement>('.controls').hidden = true;
    this.reveal();
  }

  update(world: World, dt: number): void {
    const over = world.opening ? null : world.creatureAt(world.star.x, world.star.y, 26);
    this.candidateFor = over === this.candidate ? this.candidateFor + dt : 0;
    this.candidate = over;
    if (over && over !== this.subject && this.candidateFor > NOTICE_SECONDS) this.label(over);
    this.away = over === this.subject ? 0 : this.away + dt;
    if (this.subject && this.away > LINGER_SECONDS) this.label(null);
    this.light(world);
  }

  private label(creature: Creature | null): void {
    this.subject = creature;
    this.away = 0;
    this.card.dataset.view = creature ? 'specimen' : 'about';
    this.about.inert = creature !== null;
    this.specimen.inert = creature === null;
    if (!creature) return;
    this.name.textContent = creature.name;
    this.drawn.textContent = describeDate(creature.drawnAt);
    const notes = noteNames(creature.voice.phrase, creature.voice.register);
    this.sings.textContent = `Sings ${list(notes)}`;
  }

  private measure(): void {
    const { x, y, width, height } = this.card.getBoundingClientRect();
    this.box = { x, y, width, height };
    this.onPlaced(this.box);
  }

  /** Paper catches the star: brightest where it is nearest. */
  private light(world: World): void {
    const { x, y } = this.box;
    const px = (world.star.x / world.view.width) * innerWidth - x;
    const py = (world.star.y / world.view.height) * innerHeight - y;
    this.card.style.setProperty('--star-x', `${px.toFixed(1)}px`);
    this.card.style.setProperty('--star-y', `${py.toFixed(1)}px`);
    this.card.style.setProperty('--star-power', world.star.power.toFixed(3));
  }
}
