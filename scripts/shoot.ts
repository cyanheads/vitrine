#!/usr/bin/env bun
/**
 * @file scripts/shoot.ts
 * Plays scripted sessions against the running dev server in a throwaway
 * headless Chrome and saves stills, so a visual change can be looked at without
 * opening a window. Input goes through real pointer events.
 *
 *   bun run dev                    # in another terminal
 *   bun run shoot                  # every scene
 *   bun run shoot title prism      # some scenes
 *   bun run shoot --url file:///…/dist/index.html title
 */

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { SCENES, type Stage } from './scenes.ts';

const CHROME =
  process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';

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

const names = positionals.length > 0 ? positionals : Object.keys(SCENES);
const unknown = names.filter((n) => !SCENES[n]);
if (unknown.length > 0) {
  console.error(`No scene named ${unknown.join(', ')}. Scenes: ${Object.keys(SCENES).join(', ')}`);
  process.exit(1);
}
const out = resolve(values.out);
mkdirSync(out, { recursive: true });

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
    if (message.id) waiting.get(message.id)?.(message);
    if (message.method === 'Runtime.exceptionThrown') report(JSON.stringify(message.params));
    if (message.method === 'Runtime.consoleAPICalled' && message.params?.type === 'error') {
      report(JSON.stringify(message.params.args));
    }
  });
  const send = (method: string, params: object = {}) =>
    new Promise<Reply>((r) => {
      const id = ++seq;
      waiting.set(id, r);
      socket.send(JSON.stringify({ id, method, params }));
    });

  await send('Runtime.enable');
  await send('Page.enable');
  for (const name of names) {
    const scene = SCENES[name] as (typeof SCENES)[string];
    const { width, height, scale = 1, touch = false } = scene;
    problems.clear();
    await send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: scale,
      mobile: touch,
    });
    await send('Emulation.setTouchEmulationEnabled', { enabled: touch });
    await send('Page.navigate', { url: 'about:blank' });
    const planted = scene.before
      ? await send('Page.addScriptToEvaluateOnNewDocument', { source: scene.before })
      : null;
    await send('Page.navigate', { url: values.url });

    let pressed = false;
    const mouse = (type: string, x: number, y: number, extra: object = {}) =>
      send('Input.dispatchMouseEvent', {
        type,
        x: x * width,
        y: y * height,
        button: pressed || type !== 'mouseMoved' ? 'left' : 'none',
        buttons: pressed ? 1 : 0,
        ...extra,
      });
    const stage: Stage = {
      width,
      height,
      wait: (s) => Bun.sleep(s * 1000),
      move: async (x, y) => {
        await mouse('mouseMoved', x, y);
      },
      draw: async (points, seconds = 0.8) => {
        const [first] = points;
        if (!first) return;
        await mouse('mouseMoved', ...first);
        pressed = true;
        await mouse('mousePressed', ...first, { clickCount: 1 });
        for (const p of points.slice(1)) {
          await mouse('mouseMoved', ...p);
          await Bun.sleep((seconds * 1000) / points.length);
        }
        const last = points[points.length - 1] ?? first;
        pressed = false;
        await mouse('mouseReleased', ...last, { clickCount: 1 });
      },
      doubleClick: async (x, y) => {
        for (const clickCount of [1, 2]) {
          await mouse('mousePressed', x, y, { clickCount, buttons: 1 });
          await mouse('mouseReleased', x, y, { clickCount });
        }
      },
      wheel: async (x, y, deltaY) => {
        await mouse('mouseWheel', x, y, { deltaX: 0, deltaY });
      },
      evaluate: async (expression) => {
        const reply = await send('Runtime.evaluate', {
          expression,
          awaitPromise: true,
          returnByValue: true,
        });
        return (reply.result?.result as { value?: unknown } | undefined)?.value;
      },
      shoot: async (label) => {
        const reply = await send('Page.captureScreenshot', { format: 'png' });
        const file = join(out, `${name}${label ? `-${label}` : ''}.png`);
        await Bun.write(file, Buffer.from(String(reply.result?.data), 'base64'));
        console.log(`  ${file}`);
      },
      log: (text) => console.log(`  ${text}`),
    };
    console.log(`${name} (${width}×${height}@${scale})`);
    const stopped = new Promise<never>((_, reject) => {
      raise = reject;
    });
    // The dev handle only exists where the case itself could start.
    const signal = scene.before
      ? 'true'
      : `!${JSON.stringify(values.url)}.startsWith('http') || 'vitrine' in window`;
    const ready = async () => {
      for (let i = 0; i < 100; i++) {
        if (await stage.evaluate(`document.readyState === 'complete' && (${signal})`)) return;
        await Bun.sleep(100);
      }
      throw new Error('The page never became ready.');
    };
    await Promise.race([ready().then(() => scene.play(stage)), stopped]).catch((error: Error) => {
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
