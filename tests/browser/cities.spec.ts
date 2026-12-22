import { expect, test } from '@playwright/test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildApp } from '#server/app';
import { initializeLeague } from '#server/baseball/league/repository';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { readCity } from '#server/world/cities/repository';
import { readParks } from '#server/world/cities/parks/repository';
import { saveEnrichedCity } from '#server/world/cities/editor';
import { generationLocales } from '#models/generation-locales';
import { landscapeKinds } from '#models/world-enrichment';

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
  const parks = readParks(db, id);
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
  db.prepare('UPDATE world_cities SET mixed=1,locale_inherited=0,locale_weights=? WHERE id=?').run(
    JSON.stringify({
      version: 1,
      weights: Object.fromEntries(generationLocales.map((id) => [id, 1])),
    }),
    landscapes[0].id,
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
    parks,
    town,
    landscapes,
    url,
    app,
    async close() {
      app.server.closeAllConnections();
      await app.close();
      rmSync(directory, { recursive: true, force: true });
    },
  };
}

test('city detail cards list parks and the city editor can update a park', async ({
  page,
}, info) => {
  const world = await fixture();
  const park = world.parks[0];
  try {
    await page.goto(`${world.url}/worlds/default/cities/${world.city.id}`);
    await expect(page.getByRole('heading', { name: 'Ballparks', exact: true })).toBeVisible();
    await expect(page.getByText(park.name, { exact: true })).toBeVisible();
    await expect(page.getByText(`${park.capacity.toLocaleString('en')} seats`)).toBeVisible();

    await page.goto(`${world.url}/worlds/default/manage/world/cities/${world.city.id}`);
    await page.getByLabel('Username').fill('admin');
    await page.getByLabel('Password', { exact: true }).fill('beisbol');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.getByLabel('New password').fill('park editor test password');
    await page.getByRole('button', { name: 'Save changes', exact: true }).click();
    await expect(page).toHaveURL(
      `${world.url}/worlds/default/manage/world/cities/${world.city.id}`,
    );

    const parkManager = page.locator('.city-park-manager');
    await expect(parkManager.getByLabel('Capacity', { exact: true })).toHaveCount(0);
    await page.getByRole('link', { name: park.name, exact: true }).click();
    await expect(page).toHaveURL(
      world.url +
        '/worlds/default/manage/world/cities/' +
        world.city.id +
        '/parks/' +
        encodeURIComponent(park.id),
    );
    const parkForm = page.locator('form');
    await expect(parkForm.getByRole('button', { name: 'Delete park' })).toBeDisabled();
    const affectedClub = page.locator('.city-park-affected-teams').getByRole('link').first();
    await expect(affectedClub).toBeVisible();
    await expect(affectedClub.locator('.player-league-icon')).toBeVisible();
    await parkForm.getByLabel('Capacity', { exact: true }).fill('15000');
    const preset = parkForm.getByRole('combobox', { name: 'Wall preset' });
    const architecture = parkForm.getByRole('combobox', { name: 'Architecture' });
    const angledWall = parkForm.getByRole('checkbox', { name: 'Angled outfield wall' });
    const preview = page.getByRole('img', { name: 'Field preview' });
    const distances = page.locator('.park-diagram figcaption');
    await architecture.selectOption('custom');
    await preset.selectOption('standard');
    await angledWall.check();
    await expect(preset).toHaveValue('custom');
    await preset.selectOption('uniform');
    await expect(angledWall).not.toBeChecked();
    await expect(distances).toContainText('LF 400 ft · CF 400 ft · RF 400 ft');
    await preview.screenshot({ path: info.outputPath('uniform-outfield.png') });

    await architecture.selectOption('jewelBox');
    await parkForm.getByRole('button', { name: 'Apply layout preset' }).click();
    await expect(angledWall).toBeChecked();
    await preview.screenshot({ path: info.outputPath('jewel-box-outfield.png') });
    await preset.selectOption('standard');
    await expect(angledWall).not.toBeChecked();
    await expect(distances).toContainText('LF 330 ft · CF 400 ft · RF 330 ft');
    await preview.screenshot({ path: info.outputPath('standard-outfield.png') });

    await architecture.selectOption('multipurpose');
    await preset.selectOption('spacious');
    await parkForm.getByRole('button', { name: 'Regenerate layout' }).click();
    await expect(preset).toHaveValue('spacious');
    await expect(angledWall).not.toBeChecked();
    await preview.screenshot({ path: info.outputPath('multipurpose-outfield.png') });
    await parkForm.getByLabel('Domed park', { exact: true }).check();
    await expect(page.locator('.park-roof')).toBeVisible();
    await parkForm.getByRole('combobox', { name: 'Backdrop', exact: true }).selectOption('trees');
    await expect(page.locator('.park-diagram-trees')).toBeVisible();
    const saved = page.waitForResponse(
      (response) =>
        response.request().method() === 'PUT' &&
        response.url().includes(`/manage/world/cities/${world.city.id}/parks/`),
    );
    await page.getByRole('button', { name: 'Save changes', exact: true }).click();
    expect((await saved).ok()).toBe(true);
    await page.goto(`${world.url}/worlds/default/cities/${world.city.id}`);
    await page.getByRole('link', { name: park.name, exact: true }).click();
    await expect(page.getByRole('heading', { name: park.name, exact: true })).toBeVisible();
    await expect(page.locator('.park-club-list').getByRole('link').first()).toBeVisible();
    await expect(page.locator('.park-diagram-trees')).toBeVisible();
    await expect(page.locator('.park-roof')).toBeVisible();
    await page.setViewportSize({ width: 390, height: 800 });
    await expect(page.getByRole('img', { name: 'Field preview' })).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(`${world.url}/worlds/default/manage/world/cities/${world.city.id}`);

    await page.getByRole('button', { name: 'Add park', exact: true }).click();
    const createDialog = page.getByRole('dialog', { name: 'Add park', exact: true });
    await createDialog.getByLabel('Park name', { exact: true }).fill('Community Field');
    const created = page.waitForResponse(
      (response) =>
        response.request().method() === 'POST' &&
        response.url().endsWith(`/manage/world/cities/${world.city.id}/parks`),
    );
    await createDialog.getByRole('button', { name: 'Add park', exact: true }).click();
    expect((await created).ok()).toBe(true);
    await expect(page.getByRole('link', { name: 'Community Field', exact: true })).toBeVisible();

    const detail = await (
      await page.request.get(`${world.url}/api/worlds/default/cities/${world.city.id}`)
    ).json();
    const updated = detail.parks.find((entry: { id: string }) => entry.id === park.id);
    expect(updated).toMatchObject({
      capacity: 15000,
      tier: 'earth',
      wallDistances: { leftField: 350, centerField: 420, rightField: 350 },
      quirks: [{ key: 'domed', strength: 1 }],
    });
    expect(detail.parks.some((entry: { name: string }) => entry.name === 'Community Field')).toBe(
      true,
    );
  } finally {
    await world.close();
  }
});

test('region filters show matching map markers and cities in both world views', async ({
  page,
}) => {
  const world = await fixture();
  try {
    const data = await (await page.request.get(`${world.url}/api/worlds/default/world`)).json();
    const expected = data.cities
      .filter((city: { region: string }) => city.region === 'northWest')
      .map((city: { name: string }) => city.name)
      .sort();
    expect(expected.length).toBeGreaterThan(0);
    expect(expected.length).toBeLessThan(data.cities.length);
    for (const editing of [false, true]) {
      await page.goto(`${world.url}/worlds/default/${editing ? 'manage/world' : 'world'}`);
      if (editing) {
        await page.getByLabel('Username').fill('admin');
        await page.getByLabel('Password', { exact: true }).fill('beisbol');
        await page.getByRole('button', { name: 'Sign in', exact: true }).click();
        await page.getByLabel('New password').fill('region filter test password');
        await page.getByRole('button', { name: 'Save changes', exact: true }).click();
      }
      const filter = page.getByRole('combobox', { name: 'Region', exact: true });
      await filter.selectOption('northWest');
      await expect(page.locator('.world-map-marker')).toHaveCount(expected.length);
      expect((await page.locator('.world-map-label').allTextContents()).sort()).toEqual(expected);
      await page.getByRole(editing ? 'button' : 'tab', { name: 'Cities', exact: true }).click();
      await expect(page.locator('.world-city-list li')).toHaveCount(expected.length);
      expect((await page.locator('.world-city-list li a').allTextContents()).sort()).toEqual(
        expected,
      );
      await filter.selectOption('');
      await expect(page.locator('.world-city-list li')).toHaveCount(data.cities.length);
      if (!editing) await page.getByRole('tab', { name: 'Map', exact: true }).click();
      await expect(page.locator('.world-map-marker')).toHaveCount(data.cities.length);
      if (editing) continue;
      await page.setViewportSize({ width: 390, height: 844 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
        390,
      );
      await page.setViewportSize({ width: 1280, height: 720 });
    }
  } finally {
    await world.close();
  }
});

test('Has clubs filters world cities and map markers, combined with region', async ({ page }) => {
  const world = await fixture();
  try {
    const data = await (await page.request.get(`${world.url}/api/worlds/default/world`)).json();
    const cityIdsWithClubs = new Set(data.clubs.map((club: { cityId: string }) => club.cityId));
    const expectedWithClubs = data.cities.filter((city: { id: string }) =>
      cityIdsWithClubs.has(city.id),
    );
    const expectedNorthWestWithClubs = expectedWithClubs.filter(
      (city: { region: string }) => city.region === 'northWest',
    );
    await page.goto(`${world.url}/worlds/default/world`);
    const filter = page.getByRole('switch', { name: 'Has clubs', exact: true });
    await filter.click();
    await expect(page.locator('.world-map-marker')).toHaveCount(expectedWithClubs.length);
    const region = page.getByRole('combobox', { name: 'Region', exact: true });
    await region.selectOption('northWest');
    await expect(page.locator('.world-map-marker')).toHaveCount(expectedNorthWestWithClubs.length);
    await page.getByRole('tab', { name: 'Cities', exact: true }).click();
    await expect(page.locator('.world-city-list li')).toHaveCount(
      expectedNorthWestWithClubs.length,
    );
    expect((await page.locator('.world-city-list li a').allTextContents()).sort()).toEqual(
      expectedNorthWestWithClubs.map((city: { name: string }) => city.name).sort(),
    );
  } finally {
    await world.close();
  }
});

test('hovering a city with clubs shows their logos', async ({ page }) => {
  const world = await fixture();
  try {
    const data = await (await page.request.get(`${world.url}/api/worlds/default/world`)).json();
    const club = data.clubs[0];
    const city = data.cities.find((value: { id: string }) => value.id === club.cityId);
    await page.goto(`${world.url}/worlds/default/world`);
    const marker = page.getByRole('button', { name: `Open ${city.name}`, exact: true });
    await marker.hover();
    const tooltip = page.locator('.world-map-hover-tooltip');
    await expect(tooltip).toBeVisible();
    await expect(tooltip).toContainText(club.name);
    await expect(tooltip.locator('.portrait-sample-mark').first()).toBeVisible();
  } finally {
    await world.close();
  }
});

test('compact city list, tiny hover markers, skyline pages and hometown cards work across widths', async ({
  page,
}) => {
  const world = await fixture();
  try {
    await page.goto(`${world.url}/worlds/default/world`);
    await expect(page.getByRole('tab', { name: 'Cities', exact: true })).toHaveAttribute(
      'aria-selected',
      'false',
    );
    await page.getByRole('tab', { name: 'Cities', exact: true }).click();
    await expect(page.locator('.world-city-list li').first()).toBeVisible();
    await page.getByRole('tab', { name: 'Map', exact: true }).click();
    for (const [tier, radius] of Object.entries({
      topLevel: '6',
      lowerLevel: '5',
      moonLevel: '4',
      hometownOnly: '3',
    })) {
      const markers = page.locator(`.world-map-marker[data-tier="${tier}"] .world-map-city`);
      for (const marker of await markers.all()) await expect(marker).toHaveAttribute('r', radius);
    }
    const town = page.getByRole('button', { name: 'Open Quiet Hollow', exact: true });
    await expect(town.locator('.world-map-city')).toHaveAttribute('r', '4');
    await expect(town.locator('.world-map-label')).toHaveCSS('opacity', '0');
    await town.hover();
    await expect(town.locator('.world-map-label')).toHaveCSS('opacity', '1');
    await town.focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(`${world.url}/worlds/default/cities/${world.town.id}`);
    await expect(page.getByRole('heading', { name: 'Quiet Hollow', exact: true })).toBeVisible();
    await expect(page.getByText('No teams are based here yet.')).toBeVisible();
    await page.getByRole('button', { name: 'Players from this hometown (0)' }).click();
    await expect(page.getByText('No players list this city as their hometown yet.')).toBeVisible();
    await page.goto(`${world.url}/worlds/default/cities/${world.city.id}`);
    await expect(page.locator('.city-skyline')).toBeVisible();
    await expect(page.locator('.city-skyline [data-layer]')).toHaveCount(3);
    await expect(page.locator('.city-title-card .breadcrumb')).toHaveCount(0);
    await expect(page.getByRole('region', { name: 'Teams based here 1' })).toBeVisible();
    await page.getByRole('button', { name: 'Players from this hometown (1)' }).click();
    const players = page.locator('.city-hometown-list');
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
    await page
      .getByRole('group', { name: 'Map location actions' })
      .getByRole('button', { name: 'Full setup' })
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
    for (const kind of landscapeKinds) {
      await form.getByRole('combobox', { name: 'Back layer', exact: true }).selectOption(kind);
      const layer = form.locator('[data-layer="back"]');
      await expect(layer).toHaveAttribute('data-landscape', kind);
      await expect(layer.locator('path, rect, ellipse, circle').first()).toBeAttached();
    }
    await form
      .getByRole('combobox', { name: 'Back layer', exact: true })
      .selectOption('mountains3');
    await form.getByRole('combobox', { name: 'Mid layer', exact: true }).selectOption('forest4');
    await form.getByRole('combobox', { name: 'Front layer', exact: true }).selectOption('village3');
    await expect(form.locator('[data-layer="mid"]')).toHaveAttribute('data-landscape', 'forest4');
    await form.getByLabel('Finnish', { exact: true }).fill('0.9');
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
    expect(city.city.skyline).toEqual({ back: 'mountains3', mid: 'forest4', front: 'village3' });
    await page.screenshot({ path: join(tmpdir(), 'city-editor-wide.png'), fullPage: true });
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );
    await page.screenshot({ path: join(tmpdir(), 'city-editor-narrow.png'), fullPage: true });
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.reload();
    await expect(page.getByRole('combobox', { name: 'Back layer', exact: true })).toHaveValue(
      'mountains3',
    );
    expect(city.city.localeWeights.weights.fi).toBe(0.9);
    expect(city.players[0].affinity.scene).toBe(0.8);
    await page.goto(`${world.url}/worlds/default/cities/${world.city.id}`);
    await expect(page.locator('[data-layer="front"]')).toHaveAttribute(
      'data-landscape',
      'village3',
    );
    await page.goto(`${world.url}/worlds/default/manage/world/cities/${world.town.id}`);
    const weights = await page
      .locator('.city-locale-fields input')
      .evaluateAll((inputs) => inputs.map((input) => (input as HTMLInputElement).value));
    expect(weights.every((value) => Number.isFinite(Number(value)) && Number(value) >= 0)).toBe(
      true,
    );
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

test('player editor allows four distinct interests and prevents selecting a fifth', async ({
  page,
}) => {
  const world = await fixture();
  try {
    await page.goto(`${world.url}/worlds/default/manage/world`);
    await page.getByLabel('Username').fill('admin');
    await page.getByLabel('Password', { exact: true }).fill('beisbol');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.getByLabel('New password').fill('player interest test password');
    await page.getByRole('button', { name: 'Save changes', exact: true }).click();
    await expect(page).toHaveURL(`${world.url}/worlds/default/manage/world`);
    await page.goto(`${world.url}/worlds/default/manage/teams/north-1/players/north-1-b1`);
    await page.getByRole('button', { name: 'Edit Player details' }).click();
    await page.getByRole('button', { name: 'Interests', exact: true }).click();
    const selected = page.getByRole('menuitemcheckbox', { checked: true });
    while (await selected.count()) await selected.first().click();
    for (const interest of ['Music', 'Reading', 'Film', 'Cooking']) {
      await page
        .getByRole('menuitemcheckbox', { name: `${interest} · Very common`, exact: true })
        .click();
    }
    await expect(
      page.getByRole('menuitemcheckbox', { name: 'Walking · Very common', exact: true }),
    ).toBeDisabled();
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
    expect(player.biography.interests).toEqual(['Music', 'Reading', 'Film', 'Cooking']);
  } finally {
    await world.close();
  }
});

test('world region names and demographics can be edited', async ({ page }) => {
  const world = await fixture();
  try {
    await page.goto(`${world.url}/worlds/default/manage/world`);
    await page.getByLabel('Username').fill('admin');
    await page.getByLabel('Password', { exact: true }).fill('beisbol');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.getByLabel('New password').fill('region editor test password');
    await page.getByRole('button', { name: 'Save changes', exact: true }).click();
    await page.getByRole('button', { name: 'Edit regions' }).click();
    const dialog = page.getByRole('dialog', { name: 'Regions' });
    await expect(dialog.getByRole('group', { name: 'Region map' })).toBeVisible();
    const point = await dialog.locator('svg.world-map').evaluate((svg: SVGSVGElement) => {
      const point = new DOMPoint(250, 260).matrixTransform(svg.getScreenCTM()!);
      return { x: point.x, y: point.y };
    });
    await page.mouse.click(point.x, point.y);
    await expect(dialog.getByRole('heading', { name: 'South-west' })).toBeVisible();
    await dialog.getByLabel('Select region').selectOption('southWest');
    await expect(dialog.getByRole('heading', { name: 'South-west' })).toBeVisible();
    await dialog.getByLabel('Select region').selectOption('northWest');
    await expect(dialog.getByRole('heading', { name: 'North-west' })).toBeVisible();
    await dialog.getByLabel('Region name').fill('Northern Coast');
    await dialog.getByLabel('Finnish', { exact: true }).fill('0.9');
    await expect(dialog.getByLabel('Finnish', { exact: true })).toHaveValue('0.9');
    const response = page.waitForResponse(
      (response) =>
        response.url().endsWith('/regions/northWest') && response.request().method() === 'PUT',
    );
    await dialog.getByRole('button', { name: 'Save changes' }).click();
    const savedResponse = await response;
    expect(await savedResponse.json()).toMatchObject({ localeWeights: { weights: { fi: 0.9 } } });
    await expect(dialog.getByRole('heading', { name: 'Northern Coast' })).toBeVisible();
    await dialog.getByRole('button', { name: 'Close editor' }).click();
    await page.reload();
    await page.getByRole('button', { name: 'Edit regions' }).click();
    const saved = page.getByRole('dialog', { name: 'Regions' });
    await expect(saved.getByLabel('Finnish', { exact: true })).toHaveValue('0.9');
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );
    await saved.getByRole('button', { name: 'Close editor' }).click();
  } finally {
    await world.close();
  }
});

test('reprocessing regions confirms before replacing settings and shows map regions', async ({
  page,
}) => {
  const world = await fixture();
  try {
    await page.goto(`${world.url}/worlds/default/manage/world`);
    await page.getByLabel('Username').fill('admin');
    await page.getByLabel('Password', { exact: true }).fill('beisbol');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.getByLabel('New password').fill('region reset test password');
    await page.getByRole('button', { name: 'Save changes', exact: true }).click();
    const reset = page.getByRole('button', { name: 'Reprocess regions' });
    page.once('dialog', (dialog) => void dialog.dismiss());
    await reset.click();
    await expect(
      page.locator('.management-list').getByText('North-west', { exact: true }),
    ).toBeVisible();
    page.once('dialog', (dialog) => void dialog.accept());
    await reset.click();
    await expect(
      page.locator('.management-list').getByText('Region 1', { exact: true }),
    ).toBeVisible();
    await page.getByRole('switch', { name: 'Show regions' }).click();
    await expect(page.locator('.world-map polygon').first()).toBeAttached();
    await page.getByRole('button', { name: 'Edit regions' }).click();
    const editor = page.getByRole('dialog', { name: 'Regions' });
    await editor.getByLabel('Region name').fill('Edited region');
    page.once('dialog', (dialog) => void dialog.dismiss());
    await editor.getByLabel('Select region').selectOption('region-2');
    await expect(editor.getByLabel('Region name')).toHaveValue('Edited region');
    page.once('dialog', (dialog) => void dialog.accept());
    await editor.getByLabel('Select region').selectOption('region-2');
    await expect(editor.getByRole('heading', { name: 'Region 2' })).toBeVisible();
    await editor.getByRole('button', { name: 'Close editor' }).click();
    await page.setViewportSize({ width: 390, height: 844 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );
    await page.reload();
    await expect(
      page.locator('.management-list').getByText('Region 1', { exact: true }),
    ).toBeVisible();
  } finally {
    await world.close();
  }
});

test('region preview labels hover and combines regions', async ({ page }) => {
  const world = await fixture();
  try {
    await page.goto(`${world.url}/worlds/default/manage/world`);
    await page.getByLabel('Username').fill('admin');
    await page.getByLabel('Password', { exact: true }).fill('beisbol');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.getByLabel('New password').fill('region merge test password');
    await page.getByRole('button', { name: 'Save changes', exact: true }).click();
    await page.getByRole('button', { name: 'Edit regions' }).click();
    const editor = page.getByRole('dialog', { name: 'Regions' });
    const point = await editor.locator('svg.world-map').evaluate((svg: SVGSVGElement) => {
      const point = new DOMPoint(250, 260).matrixTransform(svg.getScreenCTM()!);
      return { x: point.x, y: point.y };
    });
    await page.mouse.move(point.x, point.y);
    await expect(editor.locator('svg text').getByText('South-west')).toBeVisible();
    await page.mouse.click(point.x, point.y);
    await expect(editor.getByRole('heading', { name: 'South-west' })).toBeVisible();
    await editor.getByLabel('Combine selected region into').selectOption('northWest');
    page.once('dialog', (dialog) => void dialog.accept());
    await editor.getByRole('button', { name: 'Combine regions' }).click();
    await expect(editor.getByRole('heading', { name: 'North-west' })).toBeVisible();
    await editor.getByRole('button', { name: 'Close editor' }).click();
    await expect(
      page.locator('.management-list').getByText('South-west', { exact: true }),
    ).toHaveCount(0);
  } finally {
    await world.close();
  }
});

test('spectator map zooms and pans while city list shows business counts', async ({ page }) => {
  const world = await fixture();
  try {
    await page.goto(`${world.url}/worlds/default/world`);
    const map = page.locator('svg.world-map');
    await expect(map).toBeVisible();
    const tools = page.locator('.world-map-tools');
    await expect(tools.getByRole('button')).toHaveCount(3);
    const mapBounds = await map.boundingBox();
    const toolsBounds = await tools.boundingBox();
    if (!mapBounds || !toolsBounds) throw new Error('Map controls are not visible');
    expect(toolsBounds.x).toBeGreaterThan(mapBounds.x + mapBounds.width / 2);
    expect(toolsBounds.y).toBeGreaterThan(mapBounds.y);
    expect(toolsBounds.y + toolsBounds.height).toBeLessThan(mapBounds.y + mapBounds.height);
    const label = map.locator('.world-map-label').first();
    await expect(label).toBeAttached();
    await page.getByRole('button', { name: 'Zoom in' }).click();
    await page.getByRole('button', { name: 'Zoom in' }).click();
    await expect(page.getByRole('button', { name: 'Zoom in' })).toBeDisabled();
    await expect(map).toHaveAttribute('viewBox', '160 80 640 320');
    const bounds = await map.boundingBox();
    if (!bounds) throw new Error('Map is not visible');
    await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2);
    await page.mouse.down();
    await page.mouse.move(bounds.x + bounds.width / 2 + 40, bounds.y + bounds.height / 2 + 20);
    await page.mouse.up();
    await expect(map).not.toHaveAttribute('viewBox', '160 80 640 320');
    await page.getByRole('button', { name: 'Reset map view' }).click();
    await expect(map).toHaveAttribute('viewBox', '0 0 960 480');
    await page.getByRole('tab', { name: 'Cities', exact: true }).click();
    const row = page.locator('.world-city-list li').filter({ hasText: world.city.name });
    await expect(row).toContainText(/\d+ businesses/);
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
      if (city.tier === 'topLevel') {
        await expect(layers.first()).toHaveAttribute('data-landscape', /^towers[234]?$/);
      } else {
        await expect(layers.first()).toHaveAttribute('data-landscape', /mountains|plains/);
      }
      if (city.id === world.landscapes[0].id) {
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

test('adds a city from the map and offers full setup', async ({ page }) => {
  const world = await fixture();
  try {
    await page.goto(`${world.url}/worlds/default/manage/world`);
    await page.getByLabel('Username').fill('admin');
    await page.getByLabel('Password', { exact: true }).fill('beisbol');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.getByLabel('New password').fill('quick city test password');
    await page.getByRole('button', { name: 'Save changes', exact: true }).click();
    const map = page.getByRole('group', { name: 'World map' });
    async function chooseLand() {
      await map.scrollIntoViewIfNeeded();
      const point = await map.evaluate((node) => {
        for (let y = 140; y <= 260; y += 20)
          for (let x = 140; x <= 400; x += 20) {
            const screen = new DOMPoint(x, y).matrixTransform(
              (node as SVGSVGElement).getScreenCTM()!,
            );
            if (document.elementFromPoint(screen.x, screen.y)?.classList.contains('world-map-land'))
              return { x: screen.x, y: screen.y };
          }
        throw new Error('No clear land point was available.');
      });
      await page.mouse.click(point.x, point.y);
    }
    await chooseLand();
    const actions = page.getByRole('dialog', { name: 'Map location actions' });
    await actions.getByRole('button', { name: 'New city' }).click();
    await actions.getByLabel('City name').fill('Quick Harbor');
    await actions.getByLabel('City rank').selectOption({ label: 'Town' });
    const response = page.waitForResponse(
      (result) =>
        result.url().endsWith('/manage/world/cities') && result.request().method() === 'POST',
    );
    await actions.getByRole('button', { name: 'Add city', exact: true }).click();
    const saved = await response;
    expect(saved.ok()).toBe(true);
    expect((await saved.json()).tier).toBe('moonLevel');
    const marker = page.getByRole('button', { name: 'Open Quick Harbor' });
    await expect(marker).toBeVisible();
    await marker.focus();
    await page.keyboard.press('Enter');
    await expect(actions.getByLabel('City name')).toHaveValue('Quick Harbor');
    await expect(actions.getByLabel('City rank')).toHaveValue('moonLevel');
    await actions.getByLabel('City name').fill('Quick Port');
    await actions.getByLabel('City rank').selectOption('lowerLevel');
    const update = page.waitForResponse(
      (result) =>
        result.url().includes('/manage/world/cities/') && result.request().method() === 'PUT',
    );
    await actions.getByRole('button', { name: 'Save changes' }).click();
    const updated = await update;
    expect(updated.ok()).toBe(true);
    expect((await updated.json()).tier).toBe('lowerLevel');
    const updatedMarker = page.getByRole('button', { name: 'Open Quick Port' });
    await expect(updatedMarker).toBeVisible();
    await updatedMarker.focus();
    await page.keyboard.press('Enter');
    await actions.getByRole('button', { name: 'Full setup' }).click();
    await expect(page).toHaveURL(/\/manage\/world\/cities\/(?!new)/);
    await expect(page.getByLabel('Population', { exact: true })).toBeVisible();
    await page.goto(`${world.url}/worlds/default/manage/world`);
    await chooseLand();
    await actions.getByRole('button', { name: 'Full setup' }).click();
    await expect(page).toHaveURL(/\/manage\/world\/cities\/new\?x=\d+&y=\d+/);
    await expect(page.getByLabel('Population', { exact: true })).toBeVisible();
  } finally {
    await world.close();
  }
});

test('city placement and relocation work with the keyboard', async ({ page }) => {
  const world = await fixture();
  try {
    await page.goto(`${world.url}/worlds/default/manage/world`);
    await page.getByLabel('Username').fill('admin');
    await page.getByLabel('Password', { exact: true }).fill('beisbol');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.getByLabel('New password').fill('keyboard map test password');
    await page.getByRole('button', { name: 'Save changes', exact: true }).click();
    await expect(page.getByLabel('Map X coordinate')).toHaveCount(0);
    const choose = page.getByRole('group', { name: 'World map' });
    await choose.focus();
    for (let i = 0; i < 28; i++) await choose.press('Shift+ArrowLeft');
    for (let i = 0; i < 6; i++) await choose.press('Shift+ArrowUp');
    await page.keyboard.press('Enter');
    const actions = page.getByRole('dialog', { name: 'Map location actions' });
    await expect(actions).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(actions).toHaveCount(0);
    await expect(choose).toBeFocused();
    const marker = page.locator('.world-map-marker').first();
    await marker.focus();
    await marker.press('Enter');
    await expect(actions).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(marker).toBeFocused();
    await choose.press('Space');
    await actions.getByRole('button', { name: 'New city' }).press('Enter');
    await actions.getByLabel('City name').fill('Keyboard Harbor');
    await actions.getByRole('button', { name: 'Add city' }).press('Enter');
    await expect(actions).toHaveCount(0);
    await choose.press('Enter');
    await actions.getByRole('button', { name: /Move city here/ }).press('Enter');
    await actions.getByRole('combobox').selectOption(world.city.id);
    await expect(page).toHaveURL(new RegExp(`cities/${world.city.id}\\?x=200&y=180`));
    const saved = page.waitForResponse(
      (response) =>
        response.request().method() === 'PUT' &&
        response.url().endsWith(`/cities/${world.city.id}`),
    );
    await page.getByRole('button', { name: 'Save changes', exact: true }).first().click();
    expect((await saved).ok()).toBe(true);
    const city = await (
      await page.request.get(`${world.url}/api/worlds/default/manage/world/cities/${world.city.id}`)
    ).json();
    expect(city.city).toMatchObject({ x: 200, y: 180 });
  } finally {
    await world.close();
  }
});

test('city editor shares its interest read and preserves selections after retry', async ({
  page,
}) => {
  const world = await fixture();
  try {
    await page.goto(`${world.url}/worlds/default/manage/world/cities/${world.city.id}`);
    await page.getByLabel('Username').fill('admin');
    await page.getByLabel('Password', { exact: true }).fill('beisbol');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.getByLabel('New password').fill('city catalog test password');
    await page.getByRole('button', { name: 'Save changes', exact: true }).click();
    await expect(page.getByLabel('Population', { exact: true })).toBeVisible();
    let requests = 0;
    await page.route('**/interests', async (route) => {
      requests++;
      if (requests === 1)
        await route.fulfill({ status: 503, json: { error: 'Catalog unavailable' } });
      else await route.continue();
    });
    await page.reload();
    await expect(page.getByText('Catalog unavailable')).toBeVisible();
    await expect(page.locator('input[name="scene"]')).toHaveValue(/reading/);
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(page.getByLabel('Reading Weight')).toHaveValue('2');
    expect(requests).toBe(2);
  } finally {
    await world.close();
  }
});

test('world validation links cross-field errors and retains the entered values', async ({
  page,
}) => {
  const world = await fixture();
  try {
    await page.goto(`${world.url}/worlds/default/manage/world`);
    await page.getByLabel('Username').fill('admin');
    await page.getByLabel('Password', { exact: true }).fill('beisbol');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.getByLabel('New password').fill('world validation test password');
    await page.getByRole('button', { name: 'Save changes', exact: true }).click();
    const minimum = page.getByLabel('Minimum civic population');
    const maximum = page.getByLabel('Maximum civic population');
    await minimum.fill('90');
    await maximum.fill('50');
    await page.getByRole('button', { name: 'Save changes', exact: true }).click();
    await expect(page.locator('.field-error-summary')).toBeFocused();
    await expect(minimum).toHaveAttribute('aria-invalid', 'true');
    await expect(maximum).toHaveAttribute('aria-invalid', 'true');
    await expect(minimum).toHaveValue('90');
    await expect(maximum).toHaveValue('50');
    await page.getByRole('button', { name: /at least as large as the minimum/ }).click();
    await expect(maximum).toBeFocused();
  } finally {
    await world.close();
  }
});
