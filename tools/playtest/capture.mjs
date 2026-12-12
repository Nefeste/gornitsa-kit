// Adapted from studioigor-skill/scripts/templates/web/capture.mjs (MIT, see LICENSE).
// The caller owns Playwright, launch, inputs and assertions. No command or JS strings.
import { createHash } from 'node:crypto';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const filename = i => String(i + 1).padStart(4, '0') + '.png';
const label = value => typeof value === 'string' && value.trim().length > 0;
const positive = value => Number.isSafeInteger(value) && value > 0;
const counters = ['pageerror', 'crash', 'consoleError'];

function describe(png) {
  if (png.length < 45 || png.toString('hex', 0, 16) !== '89504e470d0a1a0a0000000d49484452' ||
      png.toString('hex', png.length - 12) !== '0000000049454e44ae426082') {
    throw new Error('Invalid PNG envelope');
  }
  const width = png.readUInt32BE(16), height = png.readUInt32BE(20);
  if (!width || !height) throw new Error('Empty image');
  return { width, height, sha256: createHash('sha256').update(png).digest('hex') };
}

export async function capture(page, { dir, build, scenario }, play) {
  if (![dir, build, scenario].every(label)) throw new Error('Need dir, build and scenario');
  await mkdir(dir);
  const framesDir = join(dir, 'frames');
  await mkdir(framesDir);
  const errors = { pageerror: 0, crash: 0, consoleError: 0 };
  const listeners = {
    pageerror: () => errors.pageerror++,
    crash: () => errors.crash++,
    console: message => { if (message.type() === 'error') errors.consoleError++; },
  };
  const frames = [];
  const start = performance.now();
  const ms = () => Math.round(performance.now() - start);
  let busy = false, closed = false, failed = false, complete = false;
  async function shot(step) {
    if (closed || busy || !label(step)) {
      failed = true;
      throw new Error('Await one named shot at a time');
    }
    busy = true;
    try {
      const viewport = await page.evaluate(() => ({
        cssWidth: innerWidth, cssHeight: innerHeight, dpr: devicePixelRatio,
      }));
      const fromMs = ms();
      const png = await page.screenshot({ type: 'png', scale: 'device' });
      const toMs = ms();
      const file = filename(frames.length);
      const info = describe(png);
      await writeFile(join(framesDir, file), png, { flag: 'wx' });
      frames.push({ file, step, fromMs, toMs, ...viewport, ...info });
    } catch (error) {
      failed = true;
      throw error;
    } finally {
      busy = false;
    }
  }
  try {
    for (const [event, fn] of Object.entries(listeners)) page.on(event, fn);
    await play(shot);
    if (busy || failed || !frames.length || Object.values(errors).some(Boolean)) {
      throw new Error('Incomplete capture or browser errors. Inspect manifest.json');
    }
    complete = true;
  } finally {
    closed = true;
    for (const [event, fn] of Object.entries(listeners)) page.off(event, fn);
    const manifest = { schema: 1, build, scenario, complete, errors, frames };
    await writeFile(join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' });
  }
  return verify(dir);
}

export async function verify(dir) {
  const m = JSON.parse(await readFile(join(dir, 'manifest.json'), 'utf8'));
  if (m.schema !== 1 || m.complete !== true || !label(m.build) || !label(m.scenario) ||
      !Array.isArray(m.frames) || !m.frames.length || counters.some(k => m.errors?.[k] !== 0)) {
    throw new Error('Invalid or incomplete capture');
  }
  const folder = join(dir, 'frames');
  const files = await readdir(folder, { withFileTypes: true });
  if (files.length !== m.frames.length || files.some(f => !f.isFile())) throw new Error('Unexpected files');
  const seen = new Map(), duplicates = [];
  let last = 0;
  for (const [i, frame] of m.frames.entries()) {
    const file = filename(i);
    if (frame.file !== file || !label(frame.step) || !positive(frame.cssWidth) || !positive(frame.cssHeight) ||
        !Number.isFinite(frame.dpr) || frame.dpr <= 0 || !Number.isSafeInteger(frame.fromMs) ||
        !Number.isSafeInteger(frame.toMs) || frame.fromMs < last || frame.toMs < frame.fromMs) {
      throw new Error('Invalid frame metadata: ' + file);
    }
    last = frame.toMs;
    const info = describe(await readFile(join(folder, file)));
    if (Object.entries(info).some(([k, v]) => frame[k] !== v)) throw new Error('Mismatch: ' + file);
    if (seen.has(info.sha256)) duplicates.push([seen.get(info.sha256), file]);
    else seen.set(info.sha256, file);
  }
  return { count: m.frames.length, duplicates };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  try {
    if (process.argv[2] !== 'verify' || process.argv.length !== 4) {
      throw new Error('Usage: node capture.mjs verify <dir>');
    }
    console.log(JSON.stringify(await verify(process.argv[3])));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
