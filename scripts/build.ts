#!/usr/bin/env bun
/**
 * @file scripts/build.ts
 * Builds the piece into `dist/`, ready to upload. `index.html` is the whole
 * piece in one file (shaders, fonts and code inline), so it also runs from disk.
 * Beside it go the files in `public/` and Cloudflare's `_headers`.
 */

import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, rmSync } from 'node:fs';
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

const code = text('.js').replaceAll('</script', '<\\/script');
const style = text('.css');
let html = text('.html');
html = swap(html, /\s*<script type="module"[^>]*><\/script>/, '');
html = swap(html, /<link rel="stylesheet"[^>]*>/, `<style>${style}</style>`);
html = swap(html, /<\/body>/, `<script type="module">${code}</script>\n  </body>`);

const hash = (inline: string): string =>
  `'sha256-${createHash('sha256').update(inline).digest('base64')}'`;

// The page asks for nothing after it arrives, so the policy allows nothing but
// its own two inline blocks. No `no-transform` in Cache-Control: it would also
// stop Cloudflare compressing the page.
const headers = `/*
  Content-Security-Policy: default-src 'none'; script-src ${hash(code)}; style-src ${hash(style)}; font-src data:; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'
  Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()
  Referrer-Policy: no-referrer
  Strict-Transport-Security: max-age=31536000
  X-Content-Type-Options: nosniff
  X-Frame-Options: DENY
  Cross-Origin-Opener-Policy: same-origin
  Cross-Origin-Resource-Policy: same-origin

/og.jpg
  ! Cross-Origin-Resource-Policy
  Cross-Origin-Resource-Policy: cross-origin
  Cache-Control: public, max-age=86400
`;

rmSync('dist', { recursive: true, force: true });
mkdirSync('dist');
cpSync('public', 'dist', { recursive: true });
await Bun.write('dist/_headers', headers);
const size = await Bun.write('dist/index.html', html);
console.log(`dist/index.html ${(size / 1024).toFixed(0)} KB`);
