/**
 * @file ui/placard.ts
 * The card beside the case. It introduces the piece until the star rests on a
 * creature, then it becomes that creature's label. The star lights it.
 *
 * A small screen cannot spare the room, so there the introduction comes in two
 * parts: how to draw, then, once something is drawn, what else can be done with
 * it. After that only the controls stay.
 */

import { noteNames } from '../sound/harmony.ts';
import type { Creature } from '../world/creature.ts';
import type { World } from '../world/world.ts';

const LINGER_SECONDS = 2.6;
const NOTICE_SECONDS = 0.18;
/** How near the star's centre a piece is named. */
export const NOTICE_UNITS = 26;
/** Matches the fade of `.placard[data-turning]` in style.css. */
const TURN_SECONDS = 0.16;
/** Time on show for the second part of the introduction. */
const READ_SECONDS = 12;
/** Must match the small layout's query in style.css. */
const SMALL = '(max-width: 640px), (max-height: 480px)';

export type LinkOutcome = 'copied' | 'address' | 'empty';

const LINK_REPLIES: Record<LinkOutcome, string> = {
  copied: 'Link copied',
  address: 'In address bar',
  empty: 'Draw first',
};

/** How much of the introduction a small screen shows. */
type Part = 'first' | 'second' | 'none' | 'all';

interface Face {
  readonly subject: Creature | null;
  readonly part: Part;
}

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
  const now = new Date();
  const time = date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  if (date.toDateString() === now.toDateString()) return `Drawn today at ${time}`;
  // A link may be opened years after it was made.
  const thisYear = date.getFullYear() === now.getFullYear();
  const day = date.toLocaleDateString([], {
    month: 'long',
    day: 'numeric',
    ...(thisYear ? {} : { year: 'numeric' }),
  });
  return `Drawn ${day} at ${time}`;
}

export class Placard {
  private readonly card = find<HTMLElement>('.placard');
  private readonly faces = find<HTMLElement>('.faces');
  private readonly about = find<HTMLElement>('.about');
  private readonly specimen = find<HTMLElement>('.specimen');
  private readonly name = find<HTMLElement>('.specimen h2');
  private readonly drawn = find<HTMLElement>('.specimen .drawn');
  private readonly sings = find<HTMLElement>('.specimen .sings');
  private readonly spoken = find<HTMLElement>('.spoken');
  private readonly sound = find<HTMLButtonElement>('#sound');
  private readonly link = find<HTMLButtonElement>('#link');
  private readonly more = find<HTMLButtonElement>('#about');
  private readonly small = matchMedia(SMALL);
  private face: Face = { subject: null, part: 'first' };
  /** The face the card is turning to, while the present one fades. */
  private next: Face | null = null;
  private turningFor = 0;
  private candidate: Creature | null = null;
  private candidateFor = 0;
  private away = 0;
  private readFor = 0;
  private box = { x: 0, y: 0, width: 1, height: 1 };

  /** Told whenever the card moves or changes size, in CSS pixels. */
  onPlaced: (box: { x: number; y: number; width: number; height: number }) => void = () => {};

  constructor(actions: PlacardActions) {
    this.sound.addEventListener('click', () => this.showSound(actions.toggleSound()));
    this.link.addEventListener('click', async () => {
      const reply = LINK_REPLIES[await actions.copyLink()];
      this.link.textContent = reply;
      this.say(reply);
      setTimeout(() => {
        this.link.textContent = 'Copy link';
      }, 2200);
    });
    find<HTMLButtonElement>('#empty').addEventListener('click', () => actions.empty());
    this.more.addEventListener('click', () => {
      const open = this.heading.part === 'all';
      this.turnTo({ subject: null, part: open ? 'none' : 'all' });
    });
    new ResizeObserver(() => this.measure()).observe(this.card);
    const text = new ResizeObserver(() => this.fit());
    text.observe(this.about);
    text.observe(this.specimen);
  }

  /** The face showing, or the one about to. */
  private get heading(): Face {
    return this.next ?? this.face;
  }

  showSound(on: boolean): void {
    this.sound.textContent = on ? 'Sound on' : 'Sound off';
  }

  reveal(): void {
    this.card.dataset.shown = 'true';
  }

  /** Say something to a screen reader that the case shows everyone else. */
  say(text: string): void {
    this.spoken.textContent = text;
  }

  /** Put a remark above the introduction. It goes once something is drawn. */
  note(text: string): void {
    const note = document.createElement('p');
    note.className = 'note';
    note.textContent = text;
    this.about.prepend(note);
    this.say(text);
    this.reveal();
  }

  /** The case has been touched, so the card opened over it can close. */
  stepAside(): void {
    if (this.heading.part === 'all') this.turnTo({ ...this.heading, part: 'none' });
  }

  /** Someone has let go of something. `drew` when it was a finished line. */
  settle(drew: boolean): void {
    this.card.dataset.used = 'true';
    if (!drew || this.heading.part !== 'first') return;
    this.turnTo({ ...this.heading, part: 'second' });
  }

  /** Replace the introduction with a problem and what to do about it. */
  explain(title: string, detail: string): void {
    const heading = document.createElement('h1');
    heading.textContent = title;
    const body = document.createElement('p');
    body.textContent = detail;
    this.about.replaceChildren(heading, body);
    find<HTMLElement>('.controls').hidden = true;
    this.next = null;
    this.show({ subject: null, part: 'all' });
    this.say(`${title}. ${detail}`);
    this.reveal();
  }

  update(world: World, dt: number): void {
    if (this.next) {
      this.turningFor += dt;
      if (this.turningFor > TURN_SECONDS) {
        this.show(this.next);
        this.next = null;
      }
    } else this.follow(world, dt);
    this.light(world);
  }

  /** Name what the star rests on, and drop the name a little after it leaves. */
  private follow(world: World, dt: number): void {
    const { subject, part } = this.face;
    // Names answer a visitor who points. Until one does, the introduction stays;
    // and one that was asked for is not turned over by a passing fish.
    const pointing =
      world.star.claimed && !world.opening && !(part === 'all' && this.small.matches);
    const over = pointing ? world.creatureAt(world.star.x, world.star.y, NOTICE_UNITS) : null;
    this.candidateFor = over === this.candidate ? this.candidateFor + dt : 0;
    this.candidate = over;
    this.away = over === subject ? 0 : this.away + dt;
    if (over && over !== subject && this.candidateFor > NOTICE_SECONDS) {
      this.turnTo({ subject: over, part });
    } else if (subject && this.away > LINGER_SECONDS) {
      this.turnTo({ subject: null, part });
    }
    if (part === 'second' && !subject) this.readFor += dt;
    if (part === 'second' && this.readFor > READ_SECONDS) {
      this.turnTo({ subject: null, part: 'none' });
    }
  }

  /** Fade the card's words out, then in again as the next face. */
  private turnTo(next: Face): void {
    // The parts only differ on a small screen; elsewhere there is nothing to turn.
    if (next.subject === this.face.subject && !this.small.matches) {
      this.next = null;
      this.show(next);
      return;
    }
    this.next = next;
    this.turningFor = 0;
    this.card.dataset.turning = 'true';
  }

  private show(face: Face): void {
    const { subject, part } = face;
    this.face = face;
    this.away = 0;
    if (part !== 'first') this.about.querySelector('.note')?.remove();
    delete this.card.dataset.turning;
    this.card.dataset.view = subject ? 'specimen' : 'about';
    this.card.dataset.part = part;
    this.more.setAttribute('aria-expanded', String(part === 'all'));
    this.about.inert = subject !== null;
    this.specimen.inert = subject === null;
    if (subject) {
      const sings = `Sings ${list(noteNames(subject.voice.phrase, subject.voice.register))}`;
      this.name.textContent = subject.name;
      this.drawn.textContent = describeDate(subject.drawnAt);
      this.sings.textContent = sings;
      this.say(`${subject.name}. ${sings}.`);
    }
    this.fit();
  }

  /** Cut the paper to the words on it. */
  private fit(): void {
    const showing = this.face.subject ? this.specimen : this.about;
    this.faces.style.height = `${showing.offsetHeight}px`;
  }

  /** Find the card on the page. Call it after the page has been laid out anew. */
  measure(): void {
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
