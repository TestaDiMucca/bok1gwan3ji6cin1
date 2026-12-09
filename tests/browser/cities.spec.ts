import { expect, test } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildApp } from '#server/app';
import { initializeLeague } from '#server/league/repository';
import { openLeagueDatabase } from '#server/storage/database';
import { readCity } from '#server/cities/repository';
import { saveEnrichedCity } from '#server/cities/editor';
import { generationLocales } from '#models/generation-locales';

async function fixture() {
  const directory = mkdtempSync(join(tmpdir(), 'baseball-city-browser-'));
  const db = openLeagueDatabase(directory);
  initializeLeague(db, { seed: 81, preset: 'short' });
  const id = String(db.prepare("SELECT city_id FROM teams WHERE id='north-1'").get()!.city_id);
  const city = saveEnrichedCity(db, id, {
    ...readCity(db, id),
    name: 'Skyline Harbor',
    population: 450000,
    hostOverride: null,
    localeInherited: false,
    localeWeights: {
      version: 1,
      weights: Object.fromEntries(generationLocales.map((key) => [key, key === 'fi' ? 1 : 0])),
    },
    scene: [
      { id: 'reading', weight: 2 },
      { id: 'cooking', weight: 1 },
    ],
  });
  const town = saveEnrichedCity(db, undefined, {
    name: 'Quiet Hollow',
    timeZone: 'UTC',
    x: 300,
    y: 180,
    population: 4000,
    scene: [{ id: 'birdwatching', weight: 1 }],
  });
  const landscapes = [
    { name: 'Mixed Metropolis', population: 9000000 },
    { name: 'Hill City', population: 100000 },
    { name: 'River Town', population: 22000 },
  ].map((value, index) =>
    saveEnrichedCity(db, undefined, {
      ...value,
      x: 300 + index * 25,
      y: 210,
    }),
  );
  db.prepare(
    "UPDATE players SET player=json_set(player,'$.hometown',?,'$.interests',json('[\"reading\"]'),'$.name','City Player','$.firstName','City','$.lastName','Player') WHERE id='north-1-b1'",
  ).run(id);
  db.close();
  const app = buildApp({
    dataDirectory: directory,
    webRoot: fileURLToPath(new URL('../../dist/web', import.meta.url)),
  });
  const url = await app.listen({ port: 0, host: '127.0.0.1' });
  return {
    city,
    town,
    landscapes,
    url,
    app,
    async close() {
      await app.close();
      rmSync(directory, { recursive: true, force: true });
    },
  };
}

test('compact city list, tiny hover markers, skyline pages and hometown cards work across widths', async ({
  page,
}) => {
  const world = await fixture();
  try {
    await page.goto(`${world.url}/worlds/default/world`);
    await expect(page.locator('.world-city-list li').first()).toBeVisible();
    const town = page.getByRole('button', { name: 'Open Quiet Hollow', exact: true });
    await expect(town.locator('.world-map-city')).toHaveAttribute('r', '3');
    await expect(town.locator('.world-map-label')).toHaveCSS('opacity', '0');
    await town.hover();
    await expect(town.locator('.world-map-label')).toHaveCSS('opacity', '1');
    await town.focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(`${world.url}/worlds/default/cities/${world.town.id}`);
    await expect(page.getByRole('heading', { name: 'Quiet Hollow', exact: true })).toBeVisible();
    await expect(page.getByText('No teams are based here yet.')).toBeVisible();
    await expect(page.getByText('No players list this city as their hometown yet.')).toBeVisible();
    await page.goto(`${world.url}/worlds/default/cities/${world.city.id}`);
    await expect(page.locator('.city-skyline')).toBeVisible();
    await expect(page.locator('.city-skyline [data-layer]')).toHaveCount(3);
    await expect(page.locator('.city-title-card .breadcrumb')).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'Teams based here 1' })).toBeVisible();
    const players = page.getByRole('region', { name: 'Players from this hometown 1' });
    await expect(players.locator('.player-card-link')).toContainText('City Player');
    await expect(players).toContainText('Scene affinity: 67%');
    await page.screenshot({ path: join(tmpdir(), 'city-skyline-wide.png'), fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );
    await page.screenshot({ path: join(tmpdir(), 'city-skyline-narrow.png'), fullPage: true });
    await players.locator('.player-card-link').click();
    await expect(page.getByRole('heading', { name: 'City Player', exact: true })).toBeVisible();
    await page.getByRole('link', { name: 'Skyline Harbor', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Skyline Harbor', exact: true })).toBeVisible();
    await page.reload();
    await expect(page.locator('.city-skyline')).toBeVisible();
  } finally {
    await world.close();
  }
});

test('admin edits population, locale weights and scene weights, then selects player interests', async ({
  page,
}) => {
  const world = await fixture();
  try {
    await page.goto(`${world.url}/worlds/default/manage/world`);
    await page.getByLabel('Username').fill('admin');
    await page.getByLabel('Password', { exact: true }).fill('beisbol');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.getByLabel('New password').fill('city editor test password');
    await page.getByRole('button', { name: 'Save changes', exact: true }).click();
    await page
      .getByRole('button', { name: 'Open Skyline Harbor', exact: true })
      .locator('.world-map-hit')
      .click();
    await expect(page.getByRole('button', { name: 'Add name pool', exact: true })).toHaveCount(0);
    await expect(page.getByLabel('Default calendar time zone', { exact: true })).toHaveCount(0);
    const form = page
      .locator('section')
      .filter({ has: page.getByLabel('Population', { exact: true }) });
    await expect(page).toHaveURL(
      `${world.url}/worlds/default/manage/world/cities/${world.city.id}`,
    );
    await expect(
      page
        .getByRole('navigation', { name: 'Manage', exact: true })
        .getByRole('link', { name: 'World', exact: true }),
    ).toHaveAttribute('aria-current', 'page');
    await form.getByLabel('Population', { exact: true }).fill('1234567');
    await expect(page.locator('.world-map')).toHaveCount(0);
    await expect(form.getByRole('combobox', { name: 'Back layer', exact: true })).toHaveCSS(
      'opacity',
      '0.55',
    );
    await form.getByLabel('Use automatic skyline').uncheck();
    await form
      .getByRole('combobox', { name: 'Back layer', exact: true })
      .selectOption('mountains2');
    await form.getByRole('combobox', { name: 'Mid layer', exact: true }).selectOption('forest2');
    await form.getByRole('combobox', { name: 'Front layer', exact: true }).selectOption('village2');
    await expect(form.locator('[data-layer="mid"]')).toHaveAttribute('data-landscape', 'forest2');
    await form.getByLabel('Finnish', { exact: true }).fill('9');
    await form.getByLabel('Reading Weight', { exact: true }).fill('4');
    await expect(
      form.getByRole('button', { name: 'Preview locale names', exact: true }),
    ).toHaveCount(0);
    await expect(form.getByLabel('Time zone', { exact: true })).toHaveCount(0);
    const saveCity = page.waitForResponse(
      (response) =>
        response.request().method() === 'PUT' && response.url().includes('/manage/world/cities/'),
    );
    await form.getByRole('button', { name: 'Save changes', exact: true }).click();
    expect((await saveCity).ok()).toBe(true);
    const city = await (
      await page.request.get(`${world.url}/api/worlds/default/cities/${world.city.id}`)
    ).json();
    expect(city.city.population).toBe(1234567);
    expect(city.city.skyline).toEqual({ back: 'mountains2', mid: 'forest2', front: 'village2' });
    await page.screenshot({ path: join(tmpdir(), 'city-editor-wide.png'), fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );
    await page.screenshot({ path: join(tmpdir(), 'city-editor-narrow.png'), fullPage: true });
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.reload();
    await expect(page.getByRole('combobox', { name: 'Back layer', exact: true })).toHaveValue(
      'mountains2',
    );
    expect(city.city.localeWeights.weights.fi).toBe(9);
    expect(city.players[0].affinity.scene).toBe(0.8);
    await page.goto(`${world.url}/worlds/default/cities/${world.city.id}`);
    await expect(page.locator('[data-layer="front"]')).toHaveAttribute(
      'data-landscape',
      'village2',
    );
    await page.goto(`${world.url}/worlds/default/manage/world/cities/${world.town.id}`);
    const weights = await page
      .locator('.city-locale-fields input')
      .evaluateAll((inputs) => inputs.map((input) => (input as HTMLInputElement).value));
    expect(weights.every((value) => /^\d+(\.\d{1,4})?$/.test(value))).toBe(true);
    await page.goto(`${world.url}/worlds/default/manage/teams/north-1/players/north-1-b1`);
    await page.getByRole('button', { name: 'Edit Player details' }).click();
    await expect(page.getByText('Hobbies', { exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: 'Interests', exact: true }).click();
    await page.getByRole('menuitemcheckbox', { name: 'Music · Very common', exact: true }).click();
    await page.keyboard.press('Escape');
    const savePlayer = page.waitForResponse(
      (response) =>
        response.request().method() === 'PUT' && response.url().includes('/players/north-1-b1'),
    );
    await page.getByRole('button', { name: 'Save changes', exact: true }).click();
    expect((await savePlayer).ok()).toBe(true);
    const player = await (
      await page.request.get(`${world.url}/api/worlds/default/players/north-1-b1`)
    ).json();
    expect(player.biography.interests).toEqual(['Reading', 'Music']);
  } finally {
    await world.close();
  }
});

test('city size selects layered landscapes and mixed demographics stay compact', async ({
  page,
}) => {
  const world = await fixture();
  try {
    for (const city of [world.town, ...world.landscapes]) {
      await page.goto(`${world.url}/worlds/default/cities/${city.id}`);
      await expect(page.getByRole('heading', { name: city.name, exact: true })).toBeVisible();
      const layers = page.locator('.city-skyline [data-layer]');
      await expect(layers).toHaveCount(3);
      if (city.population < 250000)
        await expect(layers.first()).toHaveAttribute('data-landscape', /mountains|plains/);
      else {
        await expect(layers.first()).toHaveAttribute('data-landscape', /^towers2?$/);
        await expect(page.getByText('People from all over')).toBeVisible();
        await expect(page.locator('.city-locale-summary li')).toHaveCount(1);
      }
      await page.screenshot({
        path: join(tmpdir(), `city-landscape-${city.tier}.png`),
        fullPage: true,
      });
    }
  } finally {
    await world.close();
  }
});
