import {expect, test as base} from '@playwright/test';
import {once} from 'node:events';
import {readFileSync} from 'node:fs';
import {makeRecording} from '../core/demo.js';
import {decodeWav, encodePcm16} from '../core/wav.js';
import {startServer} from '../server.js';

const test = base.extend({
  address: async ({}, use) => {
    const server = startServer(0);
    try {
      await once(server, 'listening');
      await use(`http://127.0.0.1:${server.address().port}`);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  },
});

test('desktop measures the demo, plays a local preview and exports valid aligned WAV', async ({page, address}, info) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.setViewportSize({width: 1430, height: 1060});
  await page.goto(address);
  await page.getByRole('button', {name: 'Load demo'}).click();
  await expect(page.getByRole('status')).toHaveText('Measured 2 targets · 2 stable clock fits.');
  await expect(page.locator('#offset')).toHaveText(/\+142\.0[0-9] ms/);
  await expect(page.locator('#ppm')).toHaveText(/\+379\.[0-9] ppm|\+380\.[0-9] ppm/);
  await expect(page.locator('#confidence')).toHaveText('Strong');
  await expect(page.getByRole('row').filter({hasText: 'quiet reference'})).toBeVisible();
  await page.getByRole('button', {name: 'Prepare preview'}).click();
  await expect(page.getByRole('status')).toContainText('Preview ready');
  await expect(page.getByRole('heading', {name: 'Target after correction'})).toBeVisible();
  await page.screenshot({path: info.outputPath('desktop-clockhush.png')});

  const old = await page.locator('audio').first().elementHandle();
  await old.evaluate((audio) => audio.play());
  await expect.poll(() => old.evaluate((audio) => audio.paused)).toBe(false);

  const download = page.waitForEvent('download');
  await page.getByRole('button', {name: 'Export aligned WAV'}).click();
  const saved = await download;
  expect(saved.suggestedFilename()).toBe('Handheld · near-aligned.wav');
  const audio = decodeWav(readFileSync(await saved.path()));
  expect(audio.rate).toBe(8000);
  expect(audio.frames).toBe(256000);
  expect(audio.channels).toHaveLength(2);

  await page.getByRole('combobox', {name: 'Target recording'}).selectOption('3');
  await expect(page.locator('#offset')).toHaveText(/−87\.0[0-9] ms/);
  await expect(page.locator('audio')).toHaveCount(0);
  expect(await old.evaluate((audio) => ({paused: audio.paused, source: audio.getAttribute('src'), state: audio.readyState})))
    .toEqual({paused: true, source: null, state: 0});
  expect(errors).toEqual([]);
});

test('narrow measures uploaded files, refuses an unrelated fit, and changes the reference', async ({page, address}, info) => {
  await page.setViewportSize({width: 390, height: 900});
  await page.goto(address);
  const fixtures = [
    ['desk.wav', {seconds: 10.4, rate: 8000, noiseSeed: 35}],
    ['recorder.wav', {seconds: 10.4, rate: 11025, offset: -0.091, ppm: -350, noiseSeed: 72}],
    ['tone.wav', {seconds: 10.4, rate: 8000, kind: 'tone', noise: 0}],
  ];
  await page.getByLabel('Choose WAV recordings').setInputFiles(fixtures.map(([name, config]) => ({
    name, mimeType: 'audio/wav', buffer: Buffer.from(encodePcm16(makeRecording(config)).buffer),
  })));
  await expect(page.getByRole('status')).toHaveText('Loaded 3 WAV recordings.');
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
  await page.getByRole('button', {name: 'Measure alignment'}).click();
  await expect(page.getByRole('status')).toHaveText('Measured 2 targets · 1 stable clock fit.');
  await expect(page.locator('#offset')).toHaveText(/−9[01]\.[0-9]+ ms/);
  await expect(page.locator('#ppm')).toHaveText(/−3[3456][0-9]\.[0-9] ppm/);
  await page.getByRole('combobox', {name: 'Target recording'}).selectOption('3');
  await expect(page.locator('#confidence')).toHaveText('Uncertain');
  await expect(page.getByRole('button', {name: 'Export aligned WAV'})).toBeHidden();
  await page.getByRole('combobox', {name: 'Target recording'}).selectOption('2');
  await page.screenshot({path: info.outputPath('narrow-clockhush.png'), fullPage: true});

  await page.getByRole('combobox', {name: 'Reference recording'}).selectOption('2');
  await expect(page.getByRole('status')).toContainText('Reference changed');
  await expect(page.getByRole('region', {name: 'Alignment result'})).toBeHidden();
  await page.getByRole('button', {name: 'Measure alignment'}).click();
  await expect(page.locator('#offset')).toHaveText(/\+9[01]\.[0-9]+ ms/);
});
