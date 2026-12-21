import { expect, test } from '@playwright/test';
import { fileURLToPath } from 'node:url';
import { buildApp } from '#server/app';
import type { CivicDirectory, CivicMapFigure } from '#models/world/civic';
import type { RailMapData } from '#models/world/rail';

test('visits a rail station and saves a civilian portrait from management', async ({
  page,
}, info) => {
  const app = buildApp({ webRoot: fileURLToPath(new URL('../../dist/web', import.meta.url)) });
  const url = await app.listen({ port: 0, host: '127.0.0.1' });
  try {
    const rail: RailMapData = await (await page.request.get(url + '/api/world/rail')).json();
    const stop =
      rail.stations.find(({ services }) => services.length > 1) ??
      rail.stations.find(({ services }) => services.length > 0)!;
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(url + '/world');
    const transit = page.getByRole('switch', { name: 'Show transit' });
    await transit.click();
    await expect(page.getByRole('complementary', { name: 'Rail network' })).toBeVisible();
    await expect(page.locator('.world-transit-lines polyline').first()).toBeAttached();
    const figures = (await (
      await page.request.get(url + '/api/world/civic')
    ).json()) as CivicMapFigure[];
    const civicToggle = page.getByRole('switch', { name: 'Show civic figures' });
    const markers = page.locator('[data-civic-marker]');
    await expect(markers).toHaveCount(0);
    await civicToggle.click();
    await expect(markers.first()).toBeVisible();
    await expect(markers.first()).toHaveAttribute('data-civic-marker', figures[0].id);
    const markerCount = await markers.count();
    expect(markerCount).toBeLessThanOrEqual(18);
    const marker = markers.first();
    expect((await marker.boundingBox())!.height).toBeLessThanOrEqual(25);
    await expect(marker).toHaveCSS('pointer-events', 'none');
    await page.locator('.world-map').screenshot({ path: info.outputPath('civic-map.png') });
    await page.setViewportSize({ width: 1920, height: 1080 });
    await expect
      .poll(async () => (await marker.boundingBox())?.height ?? Infinity)
      .toBeLessThanOrEqual(25);
    await page.setViewportSize({ width: 390, height: 844 });
    await civicToggle.click();
    await expect(markers).toHaveCount(0);
    const crowded = figures.slice(0, 6).map((figure) => ({ ...figure, cityId: stop.cityId }));
    await page.route('**/api/world/civic', (route) => route.fulfill({ json: crowded }));
    await civicToggle.click();
    await expect(markers).toHaveCount(4);
    expect(
      await markers.evaluateAll((nodes) =>
        nodes.map((node) => node.getAttribute('data-civic-marker')),
      ),
    ).toEqual(crowded.slice(0, 4).map(({ id }) => id));
    const station = page.getByRole('button', { name: 'Open ' + rail.names[stop.cityId] });
    await station.locator('.world-map-city').click();
    await expect(
      page.getByRole('heading', { name: rail.names[stop.cityId], exact: true }),
    ).toBeVisible();
    const civicPanel = page.getByRole('region', { name: 'Visiting civic figures' });
    const establishments = page.getByRole('region', { name: 'Establishments' });
    await expect(civicPanel).toBeVisible();
    const civicBounds = await civicPanel.boundingBox();
    const establishmentBounds = await establishments.boundingBox();
    expect(civicBounds!.y).toBeGreaterThan(establishmentBounds!.y + establishmentBounds!.height);
    expect(civicBounds!.width).toBeCloseTo(establishmentBounds!.width);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );
    await expect(establishments.getByRole('heading', { name: 'Connections' })).toBeVisible();
    await expect(establishments.getByRole('link').first()).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390,
    );

    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(url + '/manage/world');
    await page.getByLabel('Username').fill('admin');
    await page.getByLabel('Password', { exact: true }).fill('beisbol');
    await page.getByRole('button', { name: 'Sign in', exact: true }).click();
    await page.getByLabel('New password').fill('civilian portrait test password');
    await page.getByRole('button', { name: 'Save changes', exact: true }).click();
    const manageNav = page.getByRole('navigation', { name: 'Manage', exact: true });
    await manageNav.getByRole('link', { name: 'Characters' }).click();
    const characterNav = page.getByRole('navigation', { name: 'Characters', exact: true });
    await expect(characterNav.getByRole('link', { name: 'Players' })).toHaveAttribute(
      'aria-current',
      'page',
    );
    await expect(characterNav.getByRole('link', { name: 'Managers' })).toBeVisible();
    await expect(characterNav.getByRole('link', { name: 'Coaches' })).toBeVisible();
    const civicLink = characterNav.getByRole('link', { name: 'Civic figures' });
    await civicLink.click();
    await expect(civicLink).toHaveAttribute('aria-current', 'page');

    const directory: CivicDirectory = await (
      await page.request.get(url + '/api/manage/world/civic')
    ).json();
    const figure = directory.figures[0];
    const card = page.locator('.player-card-link').first();
    await expect(card).toContainText(figure.name);
    await expect(card).toContainText(figure.hometown.name);
    await expect(card.locator('.player-card-portrait')).toBeAttached();
    await page.goto(url + '/cities/' + encodeURIComponent(figure.currentCity.id));
    await expect(
      civicPanel.getByRole('img', { name: /^(Low|Medium|High) influence$/ }).first(),
    ).toBeVisible();
    await civicPanel
      .getByRole('button', { name: 'Actions for ' + figure.name, exact: true })
      .click();
    await page.getByRole('menuitem', { name: 'Edit' }).click();
    await expect(page.getByRole('heading', { name: figure.name, exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Visit history' })).toBeVisible();
    const edit = page.getByRole('button', { name: 'Edit Profile' });
    await edit.click();
    const profile = page.getByRole('dialog', { name: 'Profile' });
    const portrait = profile.getByRole('img', { name: 'Portrait' });
    const interests = profile.getByRole('button', { name: 'Interests (up to 4)' });
    const previousInterests = await interests.textContent();
    await interests.click();
    const checked = profile.getByRole('menuitemcheckbox', { checked: true });
    await ((await checked.count()) ? checked : profile.getByRole('menuitemcheckbox'))
      .first()
      .click();
    await interests.click();
    await expect(profile.getByRole('menu', { name: 'Interests (up to 4)' })).toHaveCount(0);
    await expect(interests).not.toHaveText(previousInterests!);
    const editedInterests = await interests.textContent();
    await profile.getByRole('button', { name: 'Artwork', exact: true }).click();
    const gender = profile.getByRole('combobox', { name: 'Gender', exact: true });
    await gender.selectOption('M');
    await expect(portrait).toHaveAttribute('data-portrait-pool', 'm');
    await gender.selectOption('F');
    await expect(portrait).toHaveAttribute('data-portrait-pool', 'f');
    const mouth = profile.getByRole('combobox', { name: 'Mouth', exact: true });
    const mouthId = await mouth.locator('option').last().getAttribute('value');
    await mouth.selectOption(mouthId!);
    await expect(portrait.locator(`[data-asset="mouths/${mouthId}.svg"]`)).toBeVisible();
    const hairstyle = profile.getByRole('combobox', { name: 'Hairstyle', exact: true });
    await gender.selectOption('M');
    await hairstyle.selectOption({ label: 'Combover' });
    await expect(
      portrait.locator('[data-asset="non-player/m/hair/combover.front.svg"]'),
    ).toBeVisible();
    const hat = profile.getByRole('combobox', { name: 'Hat', exact: true });
    await hat.selectOption('2');
    await expect(portrait.locator('[data-asset="caps/2.svg"]')).toBeVisible();
    await hat.selectOption('none');
    await gender.selectOption('F');
    await hairstyle.selectOption({ label: 'Long curls' });
    await expect(portrait.locator('[data-asset="hair/3.front.svg"]')).toBeVisible();
    const clothing = profile.getByRole('combobox', { name: 'Clothing', exact: true });
    const outfitColors = profile.getByRole('group', { name: 'Outfit colors' });
    const previousPalette = await outfitColors
      .getByRole('radio', { checked: true })
      .getAttribute('aria-label');
    await profile.getByRole('button', { name: 'Generate outfit colors' }).click();
    await expect(outfitColors.getByRole('radio', { checked: true })).not.toHaveAttribute(
      'aria-label',
      previousPalette!,
    );
    const sage = outfitColors.getByRole('radio', { name: 'Sage and linen' });
    await sage.check();
    await hat.selectOption('fedora');
    await clothing.selectOption('dress');
    const dress = portrait.locator('[data-asset="civic/clothes/dress.svg"]');
    await expect(dress.locator('[data-fill="primary"]')).toHaveCSS('fill', 'rgb(83, 115, 106)');
    await expect(dress.locator('[data-fill="secondary"]')).toHaveCSS('fill', 'rgb(222, 212, 183)');
    const neckline = dress.locator('[data-fill="skin"]');
    await expect(portrait.locator('[data-asset="necks/1.svg"]')).toHaveCount(0);
    await expect(portrait.locator('[data-asset]').first()).toHaveAttribute(
      'data-asset',
      'hair/3.back.svg',
    );
    const skinPalette = profile.getByRole('group', { name: 'Skin tone' });
    await skinPalette.getByRole('radio', { name: 'Porcelain' }).check();
    await expect(neckline).toHaveCSS('fill', 'rgb(255, 225, 207)');
    await portrait.screenshot({ path: info.outputPath('f-dress-porcelain.png') });
    await skinPalette.getByRole('radio', { name: 'Deep umber' }).check();
    await expect(neckline).toHaveCSS('fill', 'rgb(100, 63, 53)');
    await expect(dress.locator('[data-fill="skinShade"]')).toHaveCSS('fill', 'rgb(72, 41, 32)');
    await portrait.screenshot({ path: info.outputPath('f-dress-deep-umber.png') });
    await expect(portrait.locator('[data-asset="civic/hats/fedora.svg"]')).toBeVisible();
    await hairstyle.selectOption('7');
    for (const [id, label] of [
      ['headphones', 'Headphones'],
      ['headband', 'Fabric headband'],
      ['beret', 'Beret'],
      ['bucket-hat', 'Bucket hat'],
      ['visor', 'Sun visor'],
    ]) {
      await hat.selectOption({ label });
      await expect(portrait.locator(`[data-asset="civic/hats/${id}.svg"]`)).toBeVisible();
      await portrait.screenshot({ path: info.outputPath(`civic-headwear-${id}.png`) });
    }
    const outfitAccessory = profile.getByRole('combobox', { name: 'Outfit accessory' });
    const outfitLayers = portrait.locator('[data-asset^="civic/accessories/"]');
    const faceAccessory = profile.getByRole('combobox', { name: 'Accessory', exact: true });
    await faceAccessory.selectOption('3');
    const glasses = portrait.locator('[data-asset="accessories/3.svg"]');
    await expect(outfitAccessory).toHaveValue('none');
    await expect(outfitLayers).toHaveCount(0);
    await hat.selectOption('none');
    await hairstyle.selectOption('7');
    for (const outfit of ['dress-shirt', 'hoodie', 'denim-jacket', 'cardigan', 'striped-sweater']) {
      await clothing.selectOption(outfit);
      await expect(portrait.locator(`[data-asset="civic/clothes/${outfit}.svg"]`)).toBeVisible();
      await portrait.screenshot({ path: info.outputPath(`f-${outfit}.png`) });
    }
    await clothing.selectOption('dress-shirt');
    for (const id of [
      'pendant-necklace',
      'pearl-necklace',
      'chain-necklace',
      'lapel-pin',
      'flower-brooch',
      'bow-tie',
    ]) {
      await outfitAccessory.selectOption(id);
      await expect(outfitLayers).toHaveAttribute('data-asset', `civic/accessories/${id}.svg`);
      await expect(outfitLayers.locator('g, path, rect').first()).toBeVisible();
      await expect(glasses).toBeVisible();
      await portrait.screenshot({ path: info.outputPath(`civic-outfit-accessory-${id}.png`) });
    }
    await outfitAccessory.selectOption('none');
    await expect(outfitLayers).toHaveCount(0);
    await expect(glasses).toBeVisible();
    await outfitAccessory.selectOption('bow-tie');
    const layers = await portrait
      .locator('[data-asset]')
      .evaluateAll((elements) => elements.map((element) => element.getAttribute('data-asset')));
    const bow = layers.indexOf('civic/accessories/bow-tie.svg');
    expect(bow).toBeGreaterThan(layers.indexOf('necks/1.svg'));
    expect(bow).toBeLessThan(layers.findIndex((layer) => layer?.startsWith('faces/')));
    await hat.selectOption('headphones');
    await hairstyle.selectOption('3');
    await clothing.selectOption('hoodie');
    await profile.getByRole('textbox', { name: 'Name', exact: true }).fill('Civic editor test');
    await profile.getByRole('button', { name: 'Save changes', exact: true }).click();
    await expect(profile).toHaveCount(0);
    await expect(edit).toBeFocused();
    await expect(
      page.getByRole('heading', { name: 'Civic editor test', exact: true }),
    ).toBeVisible();
    await page.reload();
    await expect(
      page.getByRole('heading', { name: 'Civic editor test', exact: true }),
    ).toBeVisible();
    await expect(page.locator('.civic-profile [data-portrait-pool="f"]')).toBeVisible();
    await edit.click();
    await expect(interests).toHaveText(editedInterests!);
    await profile.getByRole('button', { name: 'Artwork', exact: true }).click();
    await expect(hat).toHaveValue('headphones');
    await expect(clothing).toHaveValue('hoodie');
    await expect(sage).toBeChecked();
    await expect(outfitAccessory).toHaveValue('bow-tie');
    await expect(mouth).toHaveValue(mouthId!);
    await expect(faceAccessory).toHaveValue('3');
    await expect(hairstyle).toHaveValue('3');
  } finally {
    await page.close();
    app.server.closeAllConnections();
    await app.close();
  }
});
