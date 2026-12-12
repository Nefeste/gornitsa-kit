import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { capture, verify } from '../tools/playtest/capture.mjs';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');

async function fixture(t) {
  const base = await mkdtemp(join(tmpdir(), 'playtest-'));
  t.after(() => rm(base, { recursive: true, force: true }));
  const dir = join(base, 'round');
  const page = Object.assign(new EventEmitter(), {
    evaluate: async () => ({ cssWidth: 360, cssHeight: 740, dpr: 2 }),
    screenshot: async () => png,
  });
  const run = play => capture(page, { dir, build: 'test', scenario: 'retry' }, play);
  return { page, dir, run, json: join(dir, 'manifest.json'), frame: join(dir, 'frames', '0001.png') };
}

test('keeps evidence separate, flags duplicates, refuses overwrites', async t => {
  const { page, dir, run, json } = await fixture(t);
  const result = await run(async shot => { await shot('start'); await shot('again'); });
  assert.deepEqual(result, { count: 2, duplicates: [['0001.png', '0002.png']] });
  const m = JSON.parse(await readFile(json));
  assert.equal(m.frames[0].width, 1);
  assert.equal(m.frames[0].cssWidth, 360);
  assert.equal(m.frames[0].dpr, 2);
  assert.deepEqual(page.eventNames(), []);
  await assert.rejects(run(() => {}), { code: 'EEXIST' });
  assert.deepEqual(await verify(dir), result);
});

test('counts errors without recording their text, cleans listeners', async t => {
  const { page, dir, run, json } = await fixture(t);
  await assert.rejects(run(async shot => {
    await shot('one');
    page.emit('pageerror', Error('secret'));
    page.emit('console', { type: () => 'error', text: () => 'secret' });
    page.emit('crash');
  }), /Incomplete/);
  const data = await readFile(json, 'utf8');
  assert.doesNotMatch(data, /secret/);
  assert.deepEqual(JSON.parse(data).errors, { pageerror: 1, crash: 1, consoleError: 1 });
  assert.deepEqual(page.eventNames(), []);
  await assert.rejects(verify(dir), /incomplete/);
});

test('empty runs, invalid screenshots and interrupted scenarios fail closed', async t => {
  for (const play of [() => {}, shot => shot('bad'), () => { throw Error('stop'); }]) {
    const { page, dir, run } = await fixture(t);
    page.screenshot = async () => Buffer.from('oops');
    await assert.rejects(run(play));
    assert.deepEqual(page.eventNames(), []);
    await assert.rejects(verify(dir), /incomplete/);
  }
});

test('rejects missing, extra and changed frames', async t => {
  const { dir, run, frame } = await fixture(t);
  await run(shot => shot('one'));
  const extra = join(dir, 'frames', 'extra.png');
  await writeFile(extra, png);
  await assert.rejects(verify(dir), /Unexpected/);
  await rm(extra);
  const altered = Buffer.from(png);
  altered[41] ^= 1;
  await writeFile(frame, altered);
  await assert.rejects(verify(dir), /Mismatch/);
  await rm(frame);
  await assert.rejects(verify(dir), /Unexpected/);
});

test('rejects paths and reordered timestamps before opening files', async t => {
  const { dir, run, json } = await fixture(t);
  await run(async shot => { await shot('first'); await shot('second'); });
  const m = JSON.parse(await readFile(json));
  for (const patch of [{ file: '../other' }, { fromMs: -1 }, { toMs: -1 }, { dpr: 0 }]) {
    const copy = structuredClone(m);
    Object.assign(copy.frames[1], patch);
    await writeFile(json, JSON.stringify(copy));
    await assert.rejects(verify(dir), /metadata/);
  }
});
