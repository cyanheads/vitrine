#!/usr/bin/env bun
/**
 * @file scripts/build.ts
 * Builds the piece into one self-contained file, `dist/index.html`: shaders,
 * fonts and code inline, no requests, so it runs from a server or from disk.
 */

import { mkdirSync, rmSync } from 'node:fs';
import { build } from 'vite';

const result = await build({
  logLevel: 'warn',
  build: { write: false, assetsInlineLimit: Number.MAX_SAFE_INTEGER, target: 'es2024' },
});
const files = (Array.isArray(result) ? result : [result]).flatMap((r) =>
  'output' in r ? r.output : [],
);
const text = (suffix: string): string => {
  const file = files.find((f) => f.fileName.endsWith(suffix));
  if (!file) throw new Error(`The build produced no ${suffix} file.`);
  return file.type === 'chunk' ? file.code : String(file.source);
};

const swap = (html: string, tag: RegExp, replacement: string): string => {
  if (!tag.test(html)) throw new Error(`index.html has no tag matching ${tag}.`);
  // A function replacement keeps `$` sequences in the code literal.
  return html.replace(tag, () => replacement);
};

let html = text('.html');
const code = text('.js').replaceAll('</script', '<\\/script');
html = swap(html, /\s*<script type="module"[^>]*><\/script>/, '');
html = swap(html, /<link rel="stylesheet"[^>]*>/, `<style>${text('.css')}</style>`);
html = swap(html, /<\/body>/, `<script type="module">${code}</script>\n  </body>`);

rmSync('dist', { recursive: true, force: true });
mkdirSync('dist');
const size = await Bun.write('dist/index.html', html);
console.log(`dist/index.html ${(size / 1024).toFixed(0)} KB`);
