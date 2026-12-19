import { expect, test } from '@playwright/test';
import { hairColors } from '#data/portraits/catalog';

test('mixes portrait variants and palettes at all preview sizes', async ({ page }, info) => {
  await page.goto('/exhibition/portraits');
  await expect(page.getByRole('heading', { name: 'Portrait preview' })).toBeVisible();
  await expect(
    page.getByText(/options available · [\d,]+ non-clothing combinations/),
  ).toBeVisible();
  const art = page.getByRole('img', { name: 'Player portrait preview' });
  await expect(
    art.locator('[data-asset="faces/1/piece.svg"] [data-fill="skin"]').first(),
  ).toHaveCSS('fill', 'rgb(211, 155, 123)');
  await expect(art.locator('[data-asset="hair/1/front.svg"] [data-fill="hair"]')).toHaveCSS(
    'fill',
    'rgb(101, 72, 60)',
  );
  const neutral = await art.screenshot();

  await page.getByRole('combobox', { name: 'Eyes', exact: true }).selectOption('2');
  await expect(art.locator('[data-asset="eyes/2/piece.svg"]')).toHaveCount(1);
  await expect(art.locator('[data-asset="noses/1/piece.svg"]')).toHaveCount(1);
  await page.getByRole('combobox', { name: 'Nose', exact: true }).selectOption('2');
  await page.getByRole('combobox', { name: 'Mouth', exact: true }).selectOption('2');
  await expect(art.locator('[data-asset="noses/2/piece.svg"]')).toHaveCount(1);
  await expect(art.locator('[data-asset="mouths/2/piece.svg"]')).toHaveCount(1);
  await page.getByRole('combobox', { name: 'Face', exact: true }).selectOption('2');
  await page.getByRole('combobox', { name: 'Hairstyle', exact: true }).selectOption('2');
  await page.getByRole('combobox', { name: 'Facial hair', exact: true }).selectOption('1');
  await page.getByRole('combobox', { name: 'Accessory', exact: true }).selectOption('1');
  await page.getByRole('combobox', { name: 'Cap', exact: true }).selectOption('1');
  await page.getByRole('combobox', { name: 'Jersey', exact: true }).selectOption('3');
  await expect(page.getByRole('group', { name: 'Skin tone' }).getByRole('radio')).toHaveCount(8);
  await expect(page.getByRole('group', { name: 'Hair color' }).getByRole('radio')).toHaveCount(
    Object.keys(hairColors).length,
  );
  await page.getByRole('radio', { name: 'Deep umber' }).check();
  await page.getByRole('radio', { name: 'Blonde' }).check();
  await page.getByLabel('Primary').fill('#763842');
  await page.getByLabel('Secondary', { exact: true }).fill('#d5ab51');

  const layers = await art
    .locator('[data-asset]')
    .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-asset')));
  expect(layers.indexOf('hair/2/back.svg')).toBeLessThan(layers.indexOf('faces/2/piece.svg'));
  expect(layers.indexOf('faces/2/piece.svg')).toBeLessThan(layers.indexOf('hair/2/front.svg'));
  expect(layers.indexOf('hair/2/front.svg')).toBeLessThan(layers.indexOf('caps/1/piece.svg'));
  expect(layers).toContain('facial-hair/1/piece.svg');
  expect(layers.indexOf('facial-hair/1/piece.svg')).toBe(layers.indexOf('mouths/2/piece.svg') + 1);
  expect(layers.at(-1)).toBe('caps/1/piece.svg');
  expect(layers.indexOf('accessories/1/piece.svg')).toBeLessThan(
    layers.indexOf('caps/1/piece.svg'),
  );
  await expect(page.locator('[data-asset="faces/2/piece.svg"]')).toHaveCount(3);
  await expect(
    art.locator('[data-asset="faces/2/piece.svg"] [data-fill="skin"]').first(),
  ).toHaveCSS('fill', 'rgb(100, 63, 53)');
  await expect(art.locator('[data-asset="hair/2/back.svg"] [data-fill="hair"]').first()).toHaveCSS(
    'fill',
    'rgb(229, 197, 139)',
  );
  await expect(art.locator('[data-asset="hair/2/front.svg"] [data-fill="hair"]').first()).toHaveCSS(
    'fill',
    'rgb(229, 197, 139)',
  );
  await expect(
    art.locator('[data-asset="caps/1/piece.svg"] [data-fill="primary"]').first(),
  ).toHaveCSS('fill', 'rgb(118, 56, 66)');
  await expect(
    art.locator('[data-asset="jerseys/3/piece.svg"] [data-fill="secondary"]').first(),
  ).toHaveCSS('fill', 'rgb(213, 171, 81)');
  await expect(page.locator('.portrait-matchup-example')).toHaveCSS(
    'border-left-color',
    'rgb(118, 56, 66)',
  );
  const variant = await art.screenshot();
  expect(variant.equals(neutral)).toBe(false);
  await info.attach('Neutral portrait', { body: neutral, contentType: 'image/png' });
  await info.attach('Layered variant', { body: variant, contentType: 'image/png' });
  await info.attach('Portrait preview', {
    body: await page.screenshot({ fullPage: true }),
    contentType: 'image/png',
  });
  await page.getByRole('combobox', { name: 'Accessory', exact: true }).selectOption('2');
  await page.getByRole('combobox', { name: 'Jersey', exact: true }).selectOption('2');
  await expect(
    art.locator('[data-asset="accessories/2/piece.svg"] [data-stroke="skinShade"]'),
  ).toHaveCSS('stroke', 'rgb(72, 41, 32)');
  await expect(
    art.locator('[data-asset="jerseys/2/piece.svg"] [data-fill="secondary"]').first(),
  ).toHaveCSS('fill', 'rgb(213, 171, 81)');

  await page.getByRole('button', { name: 'Randomize layers' }).click();
  await expect(page.getByRole('radio', { name: 'Deep umber' })).toBeChecked();
  await expect(page.getByLabel('Primary')).toHaveValue('#763842');

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByRole('button', { name: 'Reset sample' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await page.getByRole('button', { name: 'Reset sample' }).press('Enter');
  await expect(page.getByRole('combobox', { name: 'Hairstyle', exact: true })).toHaveValue('1');
  await expect(page.getByRole('radio', { name: 'Chestnut' })).toBeChecked();
  await expect(art.locator('[data-asset="caps/1/piece.svg"]')).toHaveCount(0);
  const pool = page.getByRole('combobox', { name: 'Portrait pool', exact: true });
  await pool.selectOption('f');
  await expect(art).toHaveAttribute('data-portrait-pool', 'f');
  await page
    .getByRole('combobox', { name: 'Hairstyle', exact: true })
    .selectOption({ label: 'High bun' });
  await expect(art.locator('[data-asset="hair/2/front.svg"]')).toBeVisible();
  await pool.selectOption('m');
  await expect(art).toHaveAttribute('data-portrait-pool', 'm');
});

test('renders every expanded facial feature and hairstyle in the preview', async ({ page }) => {
  await page.goto('/exhibition/portraits');
  const art = page.getByRole('img', { name: 'Player portrait preview' });
  const categories = [
    { field: 'Face', folder: 'faces', file: 'piece.svg', count: 9 },
    { field: 'Eyes', folder: 'eyes', file: 'piece.svg', count: 14 },
    { field: 'Nose', folder: 'noses', file: 'piece.svg', count: 4 },
    { field: 'Mouth', folder: 'mouths', file: 'piece.svg', count: 13 },
    { field: 'Hairstyle', folder: 'hair', file: 'front.svg', count: 17 },
    { field: 'Facial hair', folder: 'facial-hair', file: 'piece.svg', count: 10 },
    { field: 'Accessory', folder: 'accessories', file: 'piece.svg', count: 10 },
  ];
  for (const { field, folder, file, count } of categories) {
    const select = page.getByRole('combobox', { name: field, exact: true });
    for (let id = 1; id <= count; id++) {
      await select.selectOption(String(id));
      await expect(art.locator(`[data-asset="${folder}/${id}/${file}"]`)).toHaveCount(1);
    }
  }

  await page.getByRole('combobox', { name: 'Cap', exact: true }).selectOption('1');
  for (const id of ['8', '11', '12', '13', '14', '16']) {
    await page.getByRole('combobox', { name: 'Hairstyle', exact: true }).selectOption(id);
    await expect(art.locator(`[data-asset="hair/${id}/back.svg"]`)).toBeVisible();
    const layers = await art
      .locator('[data-asset]')
      .evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-asset')));
    expect(layers.indexOf(`hair/${id}/back.svg`)).toBeLessThan(layers.indexOf('faces/9/piece.svg'));
    expect(layers.indexOf(`hair/${id}/front.svg`)).toBeLessThan(layers.indexOf('caps/1/piece.svg'));
  }
});

test('scales all portrait layers around the same bottom-center anchor', async ({ page }, info) => {
  await page.goto('/exhibition/portraits');
  await page.getByRole('combobox', { name: 'Face', exact: true }).selectOption('6');
  await page.getByRole('combobox', { name: 'Cap', exact: true }).selectOption('1');
  await page.getByRole('combobox', { name: 'Hairstyle', exact: true }).selectOption('13');
  const preview = page.getByRole('img', { name: 'Player portrait preview' });
  const width = page.getByRole('slider', { name: 'Portrait width' });
  const height = page.getByRole('slider', { name: 'Portrait height' });
  const measure = () =>
    preview.locator(':scope > g').evaluate((element: SVGGElement) => {
      const matrix = element.getScreenCTM()!;
      const canvas = element.ownerSVGElement!.getScreenCTM()!;
      const local = canvas.inverse().multiply(matrix);
      const anchor = new DOMPoint(56, 128).matrixTransform(local);
      const bounds = element.getBBox();
      return {
        width: local.a,
        height: local.d,
        x: anchor.x,
        y: anchor.y,
        left: bounds.x * local.a + local.e,
        top: bounds.y * local.d + local.f,
      };
    });

  await width.press('End');
  let scale = await measure();
  expect(scale.width).toBeCloseTo(1.15);
  expect(scale.height).toBeCloseTo(1);
  await height.press('End');
  scale = await measure();
  expect(scale.height).toBeCloseTo(1.06);
  expect(scale.x).toBeCloseTo(56);
  expect(scale.y).toBeCloseTo(128);
  expect(scale.left).toBeGreaterThan(0);
  expect(scale.top).toBeGreaterThan(0);
  const transform = await preview.locator(':scope > g').getAttribute('transform');
  expect(
    await page
      .locator('.player-portrait > g')
      .evaluateAll((layers) => layers.map((layer) => layer.getAttribute('transform'))),
  ).toEqual([transform, transform, transform]);
  await info.attach('Full round face at maximum scale', {
    body: await preview.screenshot(),
    contentType: 'image/png',
  });

  await page.getByRole('button', { name: 'Reset sample' }).click();
  await expect(width).toHaveValue('100');
  await expect(height).toHaveValue('100');
});

test('new portrait pieces have clear labels and recolor with the palette', async ({
  page,
}, info) => {
  await page.goto('/exhibition/portraits');
  const art = page.getByRole('img', { name: 'Player portrait preview' });
  const face = page.getByRole('combobox', { name: 'Face', exact: true });
  const eyes = page.getByRole('combobox', { name: 'Eyes', exact: true });
  const hair = page.getByRole('combobox', { name: 'Hairstyle', exact: true });
  const beard = page.getByRole('combobox', { name: 'Facial hair', exact: true });
  await face.selectOption({ label: 'Puffy cheeks' });
  await eyes.selectOption({ label: 'Bushy brows' });
  await hair.selectOption({ label: 'Dreadlocks' });
  await beard.selectOption({ label: 'Lumberjack' });
  await page.getByRole('radio', { name: 'Deep umber' }).check();
  await page.getByRole('radio', { name: 'Blonde' }).check();
  await expect(
    art.locator('[data-asset="faces/7/piece.svg"] [data-fill="skin"]').first(),
  ).toHaveCSS('fill', 'rgb(100, 63, 53)');
  await expect(art.locator('[data-asset="hair/14/back.svg"] [data-fill="hair"]').first()).toHaveCSS(
    'fill',
    'rgb(229, 197, 139)',
  );
  await expect(
    art.locator('[data-asset="facial-hair/8/piece.svg"] [data-fill="hair"]').first(),
  ).toHaveCSS('fill', 'rgb(229, 197, 139)');
  await info.attach('New layered portrait', {
    body: await art.screenshot(),
    contentType: 'image/png',
  });
  await face.selectOption({ label: 'Defined cheekbones' });
  await eyes.selectOption({ label: 'Macho eyes' });
  await hair.selectOption({ label: 'Luscious locks' });
  await beard.selectOption({ label: 'Soul patch' });
  await info.attach('New layered portrait 2', {
    body: await art.screenshot(),
    contentType: 'image/png',
  });
  await face.selectOption({ label: 'Large chin' });
  await eyes.selectOption({ label: 'Browless' });
  await hair.selectOption({ label: 'None (bald)' });
  await beard.selectOption({ label: 'Handlebar' });
  const scalp = art.locator('[data-asset="hair/15/front.svg"]');
  await expect(scalp.locator('[data-fill="skin"]')).toHaveCount(1);
  await expect(scalp.locator('[data-fill="hair"], [data-fill="hairShade"]')).toHaveCount(0);
  await info.attach('New layered portrait 3', {
    body: await art.screenshot(),
    contentType: 'image/png',
  });
  await hair.selectOption({ label: 'Small afro' });
  await expect(
    art.locator('[data-asset="hair/17/front.svg"] [data-fill="hair"]').first(),
  ).toHaveCSS('fill', 'rgb(229, 197, 139)');
});

test('additional portrait pieces can be selected and recolored', async ({ page }, info) => {
  await page.goto('/exhibition/portraits');
  const art = page.getByRole('img', { name: 'Player portrait preview' });
  const choices = [
    ['Face', [['Boxy', '10']]],
    [
      'Eyes',
      [
        ['Puffy', '15'],
        ['Eye bags', '16'],
        ['Boxy', '17'],
        ['Unibrow', '18'],
        ['Joyous', '19'],
        ['Glam', '20'],
        ['Droopy', '21'],
        ['Angular', '22'],
        ['Sleek', '23'],
      ],
    ],
    [
      'Mouth',
      [
        ['Large smile', '14'],
        ['Faint', '15'],
      ],
    ],
    [
      'Hairstyle',
      [
        ['Hair metal', '18'],
        ['Ivy League', '19'],
        ['Mullet', '20'],
        ['Curtains', '21'],
        ['Fade', '22'],
        ['Crew cut', '23'],
      ],
    ],
    [
      'Facial hair',
      [
        ['Mutton chops', '11'],
        ['Garibaldi', '12'],
        ['Horseshoe', '13'],
        ['Imperial', '14'],
      ],
    ],
    [
      'Accessory',
      [
        ['Cheek scar', '11'],
        ['Large eye black', '12'],
      ],
    ],
  ] as const;
  const folders = {
    Face: 'faces',
    Eyes: 'eyes',
    Mouth: 'mouths',
    Hairstyle: 'hair',
    'Facial hair': 'facial-hair',
    Accessory: 'accessories',
  } as const;
  for (const [label, variants] of choices) {
    const select = page.getByRole('combobox', { name: label, exact: true });
    for (const [name, id] of variants) {
      await select.selectOption({ label: name });
      const file = label === 'Hairstyle' ? 'front.svg' : 'piece.svg';
      await expect(
        art.locator(`[data-asset="${folders[label]}/${id}/${file}"] > *`).first(),
      ).toBeAttached();
    }
  }
  await page
    .getByRole('combobox', { name: 'Hairstyle', exact: true })
    .selectOption({ label: 'Hair metal' });
  await page.getByRole('radio', { name: 'Deep umber' }).check();
  await page.getByRole('radio', { name: 'Blonde' }).check();
  await expect(
    art.locator('[data-asset="faces/10/piece.svg"] [data-fill="skin"]').first(),
  ).toHaveCSS('fill', 'rgb(100, 63, 53)');
  await expect(
    art.locator('[data-asset="hair/18/front.svg"] [data-fill="hair"]').first(),
  ).toHaveCSS('fill', 'rgb(229, 197, 139)');
  await art.screenshot({ path: info.outputPath('new-portrait.png') });
});

test('new jersey styles use primary and secondary palette colors', async ({ page }) => {
  await page.goto('/exhibition/portraits');
  await page.getByLabel('Primary').fill('#763842');
  await page.getByLabel('Secondary', { exact: true }).fill('#d5ab51');
  const jersey = page.getByRole('combobox', { name: 'Jersey', exact: true });
  const portrait = page.getByRole('img', { name: 'Player portrait preview' });
  for (const [style, label] of [
    ['4', 'Pinstripes'],
    ['5', 'Center Stripe'],
    ['6', 'Plain Secondary'],
    ['7', 'Collar'],
  ] as const) {
    await jersey.selectOption({ label });
    const piece = portrait.locator(`[data-asset="jerseys/${style}/piece.svg"]`);
    await expect(piece).toBeVisible();
    if (style === '4' || style === '5') {
      await expect(
        piece
          .locator(style === '4' ? '[data-fill="primary"]' : '[data-fill="teamPrimary"]')
          .first(),
      ).toHaveCSS('fill', 'rgb(118, 56, 66)');
      await expect(piece.locator('[data-fill="jerseyBase"]').first()).toBeVisible();
    }
    if (style === '4')
      await expect(piece.locator('[data-stroke="teamPrimary"]').first()).toHaveCSS(
        'stroke',
        'rgb(118, 56, 66)',
      );
    if (style === '6' || style === '7')
      await expect(piece.locator('[data-fill="secondary"]').first()).toHaveCSS(
        'fill',
        'rgb(213, 171, 81)',
      );
    if (style === '7')
      await expect(piece.locator('[data-fill="primary"]').first()).toHaveCSS(
        'fill',
        'rgb(118, 56, 66)',
      );
  }
});

test('renders shared uniforms on F portraits', async ({ page }, info) => {
  await page.goto('/exhibition/portraits');
  await page.getByRole('combobox', { name: 'Portrait pool', exact: true }).selectOption('f');
  await page.getByRole('combobox', { name: 'Hairstyle', exact: true }).selectOption('7');
  const portrait = page.getByRole('img', { name: 'Player portrait preview' });
  const jersey = page.getByRole('combobox', { name: 'Jersey', exact: true });
  const cap = page.getByRole('combobox', { name: 'Cap', exact: true });
  await expect(jersey.locator('option:checked')).toHaveText('V-neck jersey');
  await cap.selectOption({ label: 'Classic cap' });
  await expect(portrait.locator('[data-asset="caps/1/piece.svg"]')).toBeVisible();
  await cap.selectOption({ label: 'Contrast bill' });
  const bill = portrait.locator('[data-asset="caps/2/piece.svg"] [data-fill="secondary"]');
  await page.getByLabel('Secondary', { exact: true }).fill('#d5ab51');
  await expect(bill.first()).toHaveCSS('fill', 'rgb(213, 171, 81)');

  for (const [id, label] of [
    ['2', 'Trim'],
    ['3', 'Contrast sleeves'],
    ['4', 'Pinstripes'],
    ['5', 'Center Stripe'],
    ['6', 'Plain Secondary'],
    ['7', 'Collar'],
  ]) {
    await jersey.selectOption({ label });
    await expect(portrait.locator(`[data-asset="jerseys/${id}/piece.svg"]`)).toBeVisible();
    await portrait.screenshot({ path: info.outputPath(`f-uniform-${id}.png`) });
  }
});

test('fits the new F hairstyles on face 1 and renders the added portrait pieces', async ({
  page,
}, info) => {
  await page.goto('/exhibition/portraits');
  await page.getByRole('combobox', { name: 'Portrait pool', exact: true }).selectOption('f');
  const art = page.getByRole('img', { name: 'Player portrait preview' });
  const face = page.getByRole('combobox', { name: 'Face', exact: true });
  await expect(face).toHaveValue('1');
  const hair = page.getByRole('combobox', { name: 'Hairstyle', exact: true });
  for (const id of [4, 5, 6, 7, 8, 9]) {
    await hair.selectOption(String(id));
    await expect(art.locator('[data-asset="faces/1/piece.svg"]')).toBeVisible();
    await expect(art.locator(`[data-asset="hair/${id}/front.svg"]`)).toBeVisible();
    if (id !== 7) {
      await expect(art.locator('[data-asset]').first()).toHaveAttribute(
        'data-asset',
        `hair/${id}/back.svg`,
      );
    }
    await art.screenshot({ path: info.outputPath(`f-face-1-hair-${id}.png`) });
  }
  await hair.selectOption('7');
  const eyes = page.getByRole('combobox', { name: 'Eyes', exact: true });
  const accessory = page.getByRole('combobox', { name: 'Accessory', exact: true });
  for (const id of [7, 8, 9]) {
    await eyes.selectOption(String(id));
    await accessory.selectOption(String(id));
    await expect(art.locator(`[data-asset="eyes/${id}/piece.svg"]`)).toBeVisible();
    await expect(art.locator(`[data-asset="accessories/${id}/piece.svg"]`)).toBeVisible();
    await art.screenshot({ path: info.outputPath(`f-face-1-embellishments-${id}.png`) });
  }
  const groups = [
    { field: 'Eyes', folder: 'eyes', ids: [3, 4, 5, 6] },
    { field: 'Mouth', folder: 'mouths', ids: [3, 4, 5, 6] },
    { field: 'Nose', folder: 'noses', ids: [4, 5] },
    { field: 'Accessory', folder: 'accessories', ids: [3, 4, 5, 6] },
    { field: 'Face', folder: 'faces', ids: [3, 4] },
  ];
  for (const { field, folder, ids } of groups) {
    const control = page.getByRole('combobox', { name: field, exact: true });
    for (const id of ids) {
      await control.selectOption(String(id));
      await expect(art.locator(`[data-asset="${folder}/${id}/piece.svg"]`)).toBeVisible();
    }
  }
});
