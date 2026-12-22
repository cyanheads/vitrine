#!/usr/bin/env bun
/**
 * @file scripts/shoot.ts
 * Plays scripted sessions against the running dev server in a throwaway
 * headless Chrome and saves stills, so a visual change can be looked at without
 * opening a window. Mouse, touch and keys all go through the browser's own input.
 *
 *   bun run dev                    # in another terminal
 *   bun run shoot                  # every scene
 *   bun run shoot title prism      # some scenes
 *   bun run shoot --url file:///…/dist/index.html title
 *   bun run shoot --url https://example.com/ title og
 *
 * Only `title` and `og` play against a production build; the rest reach into the
 * case through the handle the dev build leaves on `window`.
 */

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { SCENES, type Scene, type Spot, type Stage } from './scenes.ts';

const CHROME =
  process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

/** What Chrome needs to know about a key besides its name. */
const KEYS: Record<string, { code: string; windowsVirtualKeyCode: number; text?: string }> = {
  ArrowLeft: { code: 'ArrowLeft', windowsVirtualKeyCode: 37 },
  ArrowUp: { code: 'ArrowUp', windowsVirtualKeyCode: 38 },
  ArrowRight: { code: 'ArrowRight', windowsVirtualKeyCode: 39 },
  ArrowDown: { code: 'ArrowDown', windowsVirtualKeyCode: 40 },
  Escape: { code: 'Escape', windowsVirtualKeyCode: 27 },
  Tab: { code: 'Tab', windowsVirtualKeyCode: 9 },
  ' ': { code: 'Space', windowsVirtualKeyCode: 32, text: ' ' },
};

/** True once the case is lit or the card has said why it cannot be. */
const READY = `document.querySelector('#case')?.role === 'application' ||
  document.querySelector('.placard')?.dataset.shown === 'true'`;

/**
 * Cloudflare adds a bot check and an analytics beacon to pages it serves, and the
 * page's policy refuses both. The first can only be theirs: a scene plays once the
 * piece's own inline script has run.
 */
const REFUSED_ADDITIONS = [
  'Executing inline script violates',
  "Loading the script 'https://static.cloudflareinsights.com/",
];

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    url: { type: 'string', default: 'http://127.0.0.1:5190/' },
    out: { type: 'string', default: 'stills' },
  },
});

interface Reply {
  id?: number;
  method?: string;
  params?: Record<string, unknown>;
  result?: Record<string, unknown>;
}

type Send = (method: string, params?: object) => Promise<Reply>;

const names = positionals.length > 0 ? positionals : Object.keys(SCENES);
const unknown = names.filter((n) => !SCENES[n]);
if (unknown.length > 0) {
  console.error(`No scene named ${unknown.join(', ')}. Scenes: ${Object.keys(SCENES).join(', ')}`);
  process.exit(1);
}
const out = resolve(values.out);
mkdirSync(out, { recursive: true });

/** Turns a scene's directions into the browser's own input and screenshots. */
function stageFor(name: string, scene: Scene, send: Send): Stage {
  const { scale = 1, touch = false } = scene;
  let { width, height } = scene;
  let pressed = false;

  const mouse = (type: string, [x, y]: Spot, extra: object = {}) =>
    send('Input.dispatchMouseEvent', {
      type,
      x: x * width,
      y: y * height,
      button: pressed || type !== 'mouseMoved' ? 'left' : 'none',
      buttons: pressed ? 1 : 0,
      ...extra,
    });
  const fingers = (type: 'touchStart' | 'touchMove' | 'touchEnd', spots: readonly Spot[]) =>
    send('Input.dispatchTouchEvent', {
      type,
      touchPoints: spots.map(([x, y], id) => ({ x: x * width, y: y * height, id })),
    });
  /** Press, follow the points, let go: with a finger in a touch scene. */
  const stroke = async (points: readonly Spot[], seconds: number) => {
    const [first, ...rest] = points;
    if (!first) return;
    const pause = () => Bun.sleep((seconds * 1000) / points.length);
    if (touch) {
      await fingers('touchStart', [first]);
      for (const p of rest) {
        await fingers('touchMove', [p]);
        await pause();
      }
      await fingers('touchEnd', []);
      return;
    }
    await mouse('mouseMoved', first);
    pressed = true;
    await mouse('mousePressed', first, { clickCount: 1 });
    for (const p of rest) {
      await mouse('mouseMoved', p);
      await pause();
    }
    pressed = false;
    await mouse('mouseReleased', rest.at(-1) ?? first, { clickCount: 1 });
  };
  const key = (type: 'keyDown' | 'keyUp', pressedKey: string, autoRepeat = false) => {
    const known = KEYS[pressedKey] ?? { code: '', windowsVirtualKeyCode: 0, text: pressedKey };
    const { text, ...rest } = known;
    return send('Input.dispatchKeyEvent', {
      type,
      key: pressedKey,
      autoRepeat,
      ...rest,
      ...(type === 'keyDown' && text ? { text } : {}),
    });
  };
  const evaluate = async (expression: string) => {
    const reply = await send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    const thrown = reply.result?.exceptionDetails as
      | { exception?: { description?: string }; text: string }
      | undefined;
    if (thrown) throw new Error(thrown.exception?.description ?? thrown.text);
    return (reply.result?.result as { value?: unknown } | undefined)?.value;
  };

  return {
    wait: (s) => Bun.sleep(s * 1000),
    move: async (x, y) => {
      if (touch) throw new Error('A finger cannot hover; use draw in a touch scene.');
      // A hand arrives; it never appears. The page ignores a mouse that has not moved.
      await mouse('mouseMoved', [x - 0.02, y]);
      await mouse('mouseMoved', [x, y]);
    },
    draw: (points, seconds = 0.8) => stroke(points, seconds),
    doubleClick: async (x, y) => {
      if (touch) {
        for (let i = 0; i < 2; i++) await stroke([[x, y]], 0);
        return;
      }
      for (const clickCount of [1, 2]) {
        await mouse('mousePressed', [x, y], { clickCount, buttons: 1 });
        await mouse('mouseReleased', [x, y], { clickCount });
      }
    },
    twoFingers: async (from, to, seconds = 0.6) => {
      const steps = 24;
      await fingers('touchStart', [from[0]]);
      await fingers('touchStart', from);
      for (let i = 1; i <= steps; i++) {
        const between = (k: 0 | 1): Spot => [
          from[k][0] + ((to[k][0] - from[k][0]) * i) / steps,
          from[k][1] + ((to[k][1] - from[k][1]) * i) / steps,
        ];
        await fingers('touchMove', [between(0), between(1)]);
        await Bun.sleep((seconds * 1000) / steps);
      }
      await fingers('touchEnd', []);
    },
    wheel: async (x, y, deltaY) => {
      await mouse('mouseWheel', [x, y], { deltaX: 0, deltaY });
    },
    keys: async (held, seconds = 0.05) => {
      for (const k of held) await key('keyDown', k);
      // The last key held repeats after a moment, as it does on a real keyboard.
      const last = held.at(-1);
      for (let left = seconds; left > 0; left -= 0.05) {
        await Bun.sleep(Math.min(left, 0.05) * 1000);
        if (last && left < seconds - 0.4) await key('keyDown', last, true);
      }
      for (const k of held) await key('keyUp', k);
    },
    resize: async (w, h) => {
      width = w;
      height = h;
      await send('Emulation.setDeviceMetricsOverride', {
        width,
        height,
        deviceScaleFactor: scale,
        mobile: touch,
      });
    },
    reduceMotion: async (on) => {
      await send('Emulation.setEmulatedMedia', {
        features: [{ name: 'prefers-reduced-motion', value: on ? 'reduce' : 'no-preference' }],
      });
    },
    evaluate,
    until: async (expression, seconds = 10) => {
      for (let i = 0; i < seconds * 10; i++) {
        if (await evaluate(expression)) return;
        await Bun.sleep(100);
      }
      throw new Error(`Waited ${seconds} s for: ${expression}`);
    },
    shoot: async (label) => {
      const reply = await send('Page.captureScreenshot', { format: 'png' });
      const file = join(out, `${name}${label ? `-${label}` : ''}.png`);
      await Bun.write(file, Buffer.from(String(reply.result?.data), 'base64'));
      console.log(`  ${file}`);
    },
    log: (text) => console.log(`  ${text}`),
  };
}

const profile = mkdtempSync(join(tmpdir(), 'vitrine-shoot-'));
const chrome = Bun.spawn(
  [
    CHROME,
    '--headless=new',
    '--remote-debugging-port=0',
    `--user-data-dir=${profile}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--mute-audio',
    'about:blank',
  ],
  { stdout: 'ignore', stderr: 'ignore' },
);

let failed = false;
try {
  const portFile = join(profile, 'DevToolsActivePort');
  for (let i = 0; i < 100 && !existsSync(portFile); i++) await Bun.sleep(100);
  const port = readFileSync(portFile, 'utf8').split('\n')[0];
  const tabs = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as {
    type: string;
    webSocketDebuggerUrl: string;
  }[];
  const tab = tabs.find((t) => t.type === 'page');
  if (!tab) throw new Error('Chrome opened no page to drive.');
  const socket = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((r) => socket.addEventListener('open', r, { once: true }));

  let seq = 0;
  const waiting = new Map<number, (r: Reply) => void>();
  const problems = new Set<string>();
  let raise: (error: Error) => void = () => {};
  const report = (text: string) => {
    problems.add(text.slice(0, 1200));
    // A broken page only repeats itself; end the scene on the first problem.
    raise(new Error('The page reported a problem.'));
  };
  socket.addEventListener('message', (event) => {
    const message = JSON.parse(String(event.data)) as Reply;
    if (message.id) {
      waiting.get(message.id)?.(message);
      waiting.delete(message.id);
    }
    if (message.method === 'Runtime.exceptionThrown') report(JSON.stringify(message.params));
    if (message.method === 'Runtime.consoleAPICalled' && message.params?.type === 'error') {
      report(JSON.stringify(message.params.args));
    }
    // The browser's own complaints: a blocked request, a breach of the content policy.
    if (message.method === 'Log.entryAdded') {
      const entry = message.params?.entry as { level: string; text: string; url?: string };
      if (entry.level === 'error' && !REFUSED_ADDITIONS.some((r) => entry.text.startsWith(r))) {
        report(`${entry.text} ${entry.url ?? ''}`);
      }
    }
  });
  const send: Send = (method, params = {}) =>
    new Promise((r) => {
      const id = ++seq;
      waiting.set(id, r);
      socket.send(JSON.stringify({ id, method, params }));
    });

  await send('Runtime.enable');
  await send('Log.enable');
  await send('Page.enable');
  for (const name of names) {
    const scene = SCENES[name] as Scene;
    const { width, height, scale = 1, touch = false } = scene;
    problems.clear();
    const stage = stageFor(name, scene, send);
    await stage.resize(width, height);
    await stage.reduceMotion(scene.reducedMotion ?? false);
    await send('Emulation.setTouchEmulationEnabled', { enabled: touch, maxTouchPoints: 5 });
    await send('Page.navigate', { url: 'about:blank' });
    const planted = scene.before
      ? await send('Page.addScriptToEvaluateOnNewDocument', { source: scene.before })
      : null;
    const arrival = await send('Page.navigate', { url: values.url + (scene.fragment ?? '') });

    console.log(`${name} (${width}×${height}@${scale})`);
    const stopped = new Promise<never>((_, reject) => {
      raise = reject;
    });
    const play = async () => {
      const unreachable = arrival.result?.errorText;
      if (unreachable) throw new Error(`${values.url} did not open: ${unreachable}`);
      await stage.until(READY);
      await scene.play(stage);
    };
    await Promise.race([play(), stopped]).catch((error: Error) => {
      failed = true;
      console.error(`  ✗ ${error.message}`);
    });
    if (planted?.result) await send('Page.removeScriptToEvaluateOnNewDocument', planted.result);
    for (const p of problems) console.error(`    ${p}`);
    if (failed) break;
  }
  socket.close();
} finally {
  chrome.kill();
  await chrome.exited;
  rmSync(profile, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
