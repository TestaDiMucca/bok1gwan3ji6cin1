import { expect, test, type Locator } from '@playwright/test';
import { generationLocales } from '#models/generation-locales';

async function expectCoordinates(container: Locator, x: number, y: number) {
  const label = container.getByText(/^Map coordinates:/);
  await expect(label).toBeVisible();
  const text = await label.textContent();
  const [, actualX, actualY] = text?.match(/Map coordinates: (\d+), (\d+)/) ?? [];
  expect(Math.abs(Number(actualX) - x)).toBeLessThanOrEqual(2);
  expect(Math.abs(Number(actualY) - y)).toBeLessThanOrEqual(2);
}

test('world map page uses the world name as its title', async ({ page, request }) => {
  const world = await (await request.get('/api/world')).json();
  await page.goto('/world');
  await expect(page.getByRole('heading', { name: world.name, exact: true })).toBeVisible();
  await expect(
    page.getByRole('navigation', { name: 'Breadcrumb' }).getByText('World map', { exact: true }),
  ).toHaveAttribute('aria-current', 'page');
});

test('league tabs and browser history keep the document and league header mounted', async ({
  page,
}) => {
  await page.goto('/league');
  const documentRequests: string[] = [];
  page.on('request', (request) => {
    if (request.resourceType() === 'document') documentRequests.push(request.url());
  });
  const header = await page.locator('.league-context-heading').elementHandle();
  const document = await page.locator('html').elementHandle();
  expect(header).toBeTruthy();
  const tabs = page.getByRole('navigation', { name: 'League', exact: true });
  const standings = tabs.getByRole('link', { name: 'Standings' });
  await standings.focus();
  await page.keyboard.press('Enter');
  await expect(standings).toHaveAttribute('aria-current', 'page');
  await expect(standings).toBeFocused();
  await tabs.getByRole('link', { name: 'Leaders' }).click();
  await expect(tabs.getByRole('link', { name: 'Leaders' })).toHaveAttribute('aria-current', 'page');
  await page.goBack();
  await expect(page).toHaveURL('/league/standings');
  await expect(tabs.getByRole('link', { name: 'Standings' })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await page.goForward();
  await expect(page).toHaveURL('/league/leaders');
  await expect(tabs.getByRole('link', { name: 'Leaders' })).toHaveAttribute('aria-current', 'page');
  expect(documentRequests).toEqual([]);
  expect(await header?.evaluate((element) => element.isConnected)).toBe(true);
  expect(await document?.evaluate((element) => element.isConnected)).toBe(true);
});

test('admin, editor, and spectator sessions have separate access and disabling revokes editor access', async ({
  page,
  browser,
}) => {
  await page.goto('/manage/world');
  await expect(page).toHaveURL('/sign-in');
  await expect(page.getByRole('navigation', { name: 'Manage', exact: true })).toHaveCount(0);
  await page.getByLabel('Username').fill('admin');
  await page.getByLabel('Password', { exact: true }).fill('beisbol');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('heading', { name: 'Change your password', level: 1 })).toBeVisible();
  await page.getByLabel('New password').fill('local browser admin password');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page).toHaveURL('/manage/world');
  const worldBreadcrumb = page.getByRole('navigation', { name: 'Breadcrumb' });
  await expect(worldBreadcrumb.locator('a')).toHaveCount(0);
  await expect(worldBreadcrumb.getByText('World', { exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await page.goto('/manage');
  const manageBreadcrumb = page.getByRole('navigation', { name: 'Breadcrumb' });
  await expect(manageBreadcrumb.locator('a')).toHaveCount(0);
  await expect(manageBreadcrumb.getByText('Manage', { exact: true })).toHaveAttribute(
    'aria-current',
    'page',
  );
  await page.goto('/manage/world');
  const map = page.getByRole('group', { name: 'World map' });
  const point = async (x: number, y: number) => {
    await map.scrollIntoViewIfNeeded();
    const location = await map.evaluate(
      (node, coordinates) => {
        const { x, y } = new DOMPoint(...coordinates).matrixTransform(
          (node as SVGSVGElement).getScreenCTM()!,
        );
        return { x, y };
      },
      [x, y] as const,
    );
    await page.mouse.click(location.x, location.y);
  };
  await point(28, 30);
  await expect(page.getByText('Choose a point on land.', { exact: true })).toBeVisible();
  await point(200, 180);
  const mapActions = page.getByRole('group', { name: 'Map location actions' });
  await expect(mapActions.getByRole('button', { name: 'Cancel', exact: true })).toBeVisible();
  await mapActions.getByRole('button', { name: 'Full setup' }).click();
  const cityForm = page
    .locator('section')
    .filter({ has: page.getByLabel('Population', { exact: true }) });
  await cityForm.getByLabel('Name', { exact: true }).fill('Browser Harbor');
  await expectCoordinates(cityForm, 200, 180);
  await expect(cityForm.getByLabel('Map X')).toHaveCount(0);
  await expect(cityForm.getByLabel('Map Y')).toHaveCount(0);
  await cityForm.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByRole('heading', { name: 'Browser Harbor' })).toBeVisible();
  const city = page
    .locator('section')
    .filter({ has: page.getByLabel('Population', { exact: true }) });
  await page
    .getByRole('navigation', { name: 'Breadcrumb' })
    .getByRole('link', { name: 'World', exact: true })
    .click();
  await map.scrollIntoViewIfNeeded();
  const relocation = await map.evaluate((node) => {
    for (let y = 140; y <= 260; y += 20)
      for (let x = 140; x <= 400; x += 20) {
        const screen = new DOMPoint(x, y).matrixTransform((node as SVGSVGElement).getScreenCTM()!);
        if (document.elementFromPoint(screen.x, screen.y)?.classList.contains('world-map-land'))
          return { x, y };
      }
    throw new Error('No clear land point was available.');
  });
  await point(relocation.x, relocation.y);
  const moveActions = page.getByRole('group', { name: 'Map location actions' });
  await moveActions.getByRole('button', { name: 'Move city here…' }).click();
  await moveActions.getByLabel('Move city here…').selectOption({ label: 'Browser Harbor' });
  await expectCoordinates(city, relocation.x, relocation.y);
  const cityActions = city.locator('.management-actions');
  await expect(cityActions.getByRole('button', { name: 'Delete city' })).toBeVisible();
  await expect(cityActions.getByRole('button', { name: 'Save changes' })).toBeVisible();
  await city.getByRole('button', { name: 'Save changes' }).click();
  await page.waitForLoadState('networkidle');
  await city.getByLabel('Name', { exact: true }).fill('Unsaved City');
  await page
    .getByRole('navigation', { name: 'Manage', exact: true })
    .getByRole('link', { name: 'Leagues' })
    .click();
  await expect(page.getByRole('dialog', { name: 'Leave without saving?' })).toBeVisible();
  await page.getByRole('button', { name: 'Stay here' }).click();
  await expect(city.getByLabel('Name', { exact: true })).toHaveValue('Unsaved City');

  const spectator = await browser.newPage();
  await spectator.goto('/world');
  const world = await (await spectator.request.get('/api/world')).json();
  await expect(spectator.getByRole('heading', { name: world.name, exact: true })).toBeVisible();
  await expect(spectator.getByRole('link', { name: 'Browser Harbor', exact: true })).toBeVisible();
  await spectator.goto('/admin/accounts');
  await expect(spectator).toHaveURL('/sign-in');
  await spectator.close();

  await page.getByRole('button', { name: 'More' }).click();
  await page.getByRole('menuitem', { name: 'Manage' }).click();
  await page.getByRole('button', { name: 'Discard changes' }).click();
  await page.getByRole('link', { name: 'Accounts', exact: true }).click();
  const create = page
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: 'Create account', exact: true }) });
  await create.getByLabel('Username').fill('browser-editor');
  await create.getByLabel('Temporary password').fill('temporary browser editor password');
  await create.getByRole('button', { name: 'Create account' }).click();
  const account = page
    .locator('section')
    .filter({ has: page.getByRole('heading', { name: 'browser-editor', exact: true }) });
  await expect(account).toBeVisible();

  const editor = await browser.newPage();
  await editor.goto('/manage/leagues');
  await editor.getByLabel('Username').fill('browser-editor');
  await editor.getByLabel('Password', { exact: true }).fill('temporary browser editor password');
  await editor.getByRole('button', { name: 'Sign in' }).click();
  await editor.getByLabel('New password').fill('permanent browser editor password');
  await editor.getByRole('button', { name: 'Save changes' }).click();
  await expect(editor.getByRole('heading', { name: 'Leagues', exact: true })).toBeVisible();
  await expect(editor.getByRole('heading', { name: 'Existing leagues' })).toBeVisible();
  await editor.getByRole('button', { name: 'Create league', exact: true }).click();
  const createLeague = editor.getByRole('dialog');
  const locale = createLeague.getByLabel('Locale');
  await expect(locale).toHaveValue('en-US');
  await expect(locale.locator('option')).toHaveCount(generationLocales.length);
  await locale.selectOption('ja');
  await createLeague
    .getByRole('textbox', { name: 'Name', exact: true })
    .fill('Browser Locale League');
  await createLeague.getByRole('button', { name: 'Generate setup preview' }).click();
  for (const [previous, next] of [
    ['North', 'Eastern'],
    ['South', 'Western'],
  ]) {
    await createLeague.getByRole('button', { name: `Edit ${previous}`, exact: true }).click();
    await createLeague
      .locator('.editor-screen:not([hidden])')
      .getByLabel('Name', { exact: true })
      .fill(next);
    await createLeague.getByRole('button', { name: 'Done', exact: true }).click();
  }

  await editor.route(
    '**/api/manage/league-creations/*/complete',
    async (route) => {
      if (route.request().method() === 'POST')
        return route.fulfill({ status: 409, json: { error: 'Retry creating this league.' } });
      await route.continue();
    },
    { times: 1 },
  );
  await createLeague.getByRole('button', { name: 'Complete setup' }).click();
  await expect(createLeague.getByRole('alert')).toHaveText('Retry creating this league.');
  await expect(createLeague.getByRole('textbox', { name: 'Name', exact: true })).toHaveValue(
    'Browser Locale League',
  );
  await expect(locale).toHaveValue('ja');

  const creations: unknown[] = [];
  editor.on('request', (request) => {
    if (request.method() === 'POST' && request.url().endsWith('/complete'))
      creations.push(request.postDataJSON());
  });
  await createLeague
    .locator('form')
    .first()
    .evaluate((form: HTMLFormElement) => {
      form.requestSubmit();
      form.requestSubmit();
    });
  await expect(
    editor.getByRole('heading', { name: 'Browser Locale League', exact: true }),
  ).toBeVisible();
  expect(creations).toEqual([
    expect.objectContaining({
      configuration: expect.objectContaining({
        locale: 'ja',
        divisions: [
          expect.objectContaining({ name: 'Eastern' }),
          expect.objectContaining({ name: 'Western' }),
        ],
      }),
    }),
  ]);
  await expect(createLeague).toHaveCount(0);
  await expect(editor.getByRole('heading', { name: 'Season draft', exact: true })).toHaveCount(1);
  await expect(editor.getByRole('heading', { name: 'League identity', exact: true })).toHaveCount(
    1,
  );

  await editor.getByRole('button', { name: 'Edit Season draft' }).click();
  const draft = editor.getByRole('dialog', { name: 'Season draft', exact: true });
  const mode = draft.getByLabel('Scheduling mode');
  await mode.selectOption('real-time');
  await draft.getByLabel('Opening date').fill('2031-04-05');
  await mode.selectOption('monthly');
  await expect(draft.getByLabel('Season month')).toHaveCount(0);
  await expect(draft.getByLabel('Opening date')).toHaveCount(0);
  await mode.selectOption('real-time');
  await expect(draft.getByLabel('Opening date')).toHaveValue('2031-04-05');
  await expect(draft.getByRole('button', { name: 'Add club' })).toBeDisabled();
  await draft.getByRole('button', { name: 'Save changes' }).click();
  await expect(draft).toHaveCount(0);
  await editor.getByRole('button', { name: 'Edit Season draft' }).click();

  await draft.getByRole('button', { name: 'Add club' }).click();
  const addClub = editor.getByRole('dialog', { name: 'Add club', exact: true });
  await expect(mode).toBeHidden();
  await addClub.getByLabel('Name', { exact: true }).fill('Browser Club');
  const breadcrumb = editor.getByRole('navigation', { name: 'Breadcrumb' });
  editor.once('dialog', (prompt) => prompt.dismiss());
  await editor.keyboard.press('Escape');
  await expect(addClub.getByLabel('Name', { exact: true })).toHaveValue('Browser Club');
  await addClub.getByLabel('Abbreviation').fill('BRC');
  await addClub.getByLabel('Ballpark').fill('Browser Park');
  await addClub.getByLabel('City', { exact: true }).selectOption({ index: 1 });
  await expect(addClub.getByLabel('Abbreviation')).toHaveValue('BRC');
  await expect(addClub.getByLabel('Ballpark')).toHaveValue('Browser Park');
  await addClub.getByRole('button', { name: 'Add club', exact: true }).click();

  await expect(addClub).toHaveCount(0);
  await editor.getByRole('button', { name: 'Edit Season draft' }).click();
  const row = editor
    .locator('.management-club-assignment')
    .filter({ has: editor.getByRole('link', { name: 'Browser Club', exact: true }) });
  await expect(row).toHaveCount(1);
  await expect(editor.getByRole('link', { name: 'Browser Club', exact: true })).toHaveCount(1);
  await expect(draft.getByLabel('Opening date')).toHaveValue('2031-04-05');
  const division = row.getByLabel('Division');
  const west = await division.getByRole('option', { name: 'Western' }).getAttribute('value');
  await division.selectOption(west!);
  await draft.getByRole('button', { name: 'Edit Division 2' }).click();
  await editor.getByRole('dialog').getByLabel('Name', { exact: true }).fill('West');
  await editor.getByRole('button', { name: 'Back', exact: true }).click();
  await expect(division.getByRole('option', { name: 'West', exact: true })).toHaveCount(1);
  await draft.getByRole('button', { name: 'Save changes' }).click();
  await expect(draft).toHaveCount(0);
  await editor.getByRole('button', { name: 'Edit Season draft' }).click();
  await expect(division).toBeEnabled();
  await expect(division).toHaveValue(west!);
  await expect(editor.getByRole('heading', { name: 'Season draft', exact: true })).toHaveCount(1);

  await draft.getByRole('button', { name: 'Edit Division 2' }).click();
  await editor
    .getByRole('dialog')
    .getByLabel('Name', { exact: true })
    .fill('Discarded division name');
  editor.once('dialog', (prompt) => prompt.accept());
  await editor.keyboard.press('Escape');
  await breadcrumb.getByRole('link', { name: 'Leagues' }).click();
  await editor.getByRole('link', { name: 'Browser Locale League', exact: true }).click();
  await editor.getByRole('button', { name: 'Edit Season draft' }).click();
  await draft.getByRole('button', { name: 'Edit Division 2' }).click();
  await expect(editor.getByRole('dialog').getByLabel('Name', { exact: true })).toHaveValue('West');
  await editor.keyboard.press('Escape');
  const site = editor.getByRole('navigation', { name: 'Site' });
  await editor.getByRole('button', { name: 'More' }).click();
  await expect(editor.getByRole('menuitem', { name: 'Manage' })).toHaveAttribute(
    'aria-current',
    'location',
  );
  await expect(editor.getByRole('menuitem', { name: 'Sign out' })).toBeVisible();
  await editor.keyboard.press('Escape');
  await expect(site.getByRole('link', { name: 'Leagues' })).not.toHaveAttribute('aria-current');
  await editor
    .getByRole('navigation', { name: 'Manage', exact: true })
    .getByRole('link', { name: 'Players' })
    .click();
  const pagination = editor.getByRole('navigation', { name: 'Player directory pages' });
  const nextPlayers = pagination.getByRole('link', { name: 'Next page' });
  await expect(nextPlayers).toBeVisible();
  const firstPage = (await pagination.boundingBox())!;
  const nextFirst = (await nextPlayers.boundingBox())!;
  expect(nextFirst.x + nextFirst.width).toBeCloseTo(firstPage.x + firstPage.width, 0);
  await nextPlayers.click();
  const previousPlayers = pagination.getByRole('link', { name: 'Previous page' });
  await expect(previousPlayers).toBeVisible();
  expect((await previousPlayers.boundingBox())!.x).toBeCloseTo(
    (await pagination.boundingBox())!.x,
    0,
  );
  await previousPlayers.click();
  const positionFilter = editor.getByRole('button', { name: 'Filter by position' });
  const playerSearch = editor.getByLabel('Player name', { exact: true });
  const applyFilters = editor.getByRole('button', { name: 'Apply filters' });
  await positionFilter.scrollIntoViewIfNeeded();
  const initialBounds = await playerSearch.boundingBox();
  expect(initialBounds?.height).toBe((await applyFilters.boundingBox())?.height);
  expect(initialBounds?.height).toBe((await positionFilter.boundingBox())?.height);
  const frameBefore = await editor.locator('main').boundingBox();
  await positionFilter.click();
  await expect(editor.getByRole('menu')).toBeVisible();
  expect(await editor.locator('main').boundingBox()).toEqual(frameBefore);
  expect(await playerSearch.boundingBox()).toEqual(initialBounds);
  await editor.getByRole('menuitemcheckbox', { name: 'P', exact: true }).click();
  await editor.getByRole('menuitemcheckbox', { name: 'C', exact: true }).click();
  await editor.keyboard.press('Escape');
  expect(await playerSearch.boundingBox()).toEqual(initialBounds);
  await applyFilters.click();
  await expect(editor).toHaveURL(/position=P&position=C/);
  const directory = editor
    .locator('section')
    .filter({ has: editor.getByRole('heading', { name: 'World player directory' }) });
  await expect(directory.getByText(/^[PC] · /).first()).toBeVisible();
  await editor.getByRole('spinbutton', { name: 'Number of players' }).fill('1');
  await editor.getByRole('button', { name: 'Draft bulk', exact: true }).click();
  await editor.getByLabel('First name', { exact: true }).fill('River');
  await editor.getByLabel('Surname', { exact: true }).fill('Testplayer');
  await editor.getByRole('dialog').getByRole('button', { name: 'Add batch to world pool' }).click();
  await editor.getByRole('status').getByRole('link', { name: 'View world player pool' }).click();
  await editor.getByRole('link', { name: 'River Testplayer' }).click();
  await expect(editor.getByRole('heading', { name: 'River Testplayer' })).toBeVisible();
  await expect(
    editor.getByRole('navigation', { name: 'Breadcrumb' }).getByRole('link', { name: 'Players' }),
  ).toBeVisible();
  await editor.getByRole('button', { name: 'Edit Player details' }).click();
  await editor.getByRole('button', { name: 'Skills and traits', exact: true }).click();
  await editor.getByText('Risk appetite', { exact: true }).hover();
  await expect(editor.getByRole('tooltip')).toHaveText(
    'Makes runners more likely to attempt a steal or extra base.',
  );
  await expect(
    editor.getByRole('group', { name: 'General', exact: true }).getByLabel('Nickname'),
  ).toBeVisible();
  await expect(
    editor.locator('.management-dropdown-field').getByText('Interests', { exact: true }),
  ).toBeVisible();
  await expect(editor.getByRole('button', { name: 'Interests' })).toBeVisible();
  await expect(editor.getByText(/A 5 is average/)).toBeVisible();
  await editor.getByLabel('Primary position').selectOption('CF');
  const secondary = editor.getByRole('button', { name: 'Secondary positions' });
  const general = editor.getByRole('group', { name: 'General', exact: true });
  await secondary.scrollIntoViewIfNeeded();
  const generalBounds = await general.boundingBox();
  await secondary.click();
  await expect(editor.getByRole('menuitemcheckbox', { name: 'CF', exact: true })).toHaveCount(0);
  const selectedPositions = editor.getByRole('menuitemcheckbox', { checked: true });
  while (await selectedPositions.count()) await selectedPositions.first().click();
  const ss = editor.getByRole('menuitemcheckbox', { name: 'SS', exact: true });
  await ss.click();
  expect(await general.boundingBox()).toEqual(generalBounds);
  await editor.keyboard.press('Escape');
  await editor.getByRole('spinbutton', { name: 'Strength', exact: true }).fill('10');
  await editor.getByRole('spinbutton', { name: 'Speed', exact: true }).fill('1');
  await editor.getByRole('spinbutton', { name: 'Reads', exact: true }).fill('5');
  await editor.getByLabel('Nickname').fill('Riv');
  await editor.getByRole('button', { name: 'Save changes' }).click();
  await expect
    .poll(async () =>
      (await editor.request.get(`/api${new URL(editor.url()).pathname}`))
        .json()
        .then(({ player }) => player.profile),
    )
    .toMatchObject({
      nickname: 'Riv',
      secondaryPositions: ['SS'],
      traits: { strength: 1, speed: -1, reads: 0 },
    });
  await editor.reload();
  await editor.getByRole('button', { name: 'Edit Player details' }).click();
  await editor.getByRole('button', { name: 'Skills and traits', exact: true }).click();
  await expect(editor.getByLabel('Nickname')).toHaveValue('Riv');
  await expect(editor.getByRole('spinbutton', { name: 'Strength', exact: true })).toHaveValue('10');
  await expect(editor.getByRole('spinbutton', { name: 'Speed', exact: true })).toHaveValue('1');
  await expect(editor.getByRole('spinbutton', { name: 'Reads', exact: true })).toHaveValue('5');
  await editor.keyboard.press('Escape');
  await editor
    .getByRole('navigation', { name: 'Breadcrumb' })
    .getByRole('link', { name: 'Players' })
    .click();
  await editor.getByRole('spinbutton', { name: 'Number of players' }).fill('2');
  await editor.getByRole('button', { name: 'Draft bulk' }).click();
  await expect(editor).toHaveURL(/\/manage\/players/);
  const first = editor.getByRole('group', { name: 'Player 1 · Position player', exact: true });
  await first.getByLabel('First name').fill('Batch');
  await first.getByLabel('Surname').fill('Prospect');
  await expect(editor.getByLabel('Reserve league')).toHaveCount(0);
  await editor.route(
    '**/api/manage/players/bulk',
    (route) => route.fulfill({ status: 409, json: { error: 'Please retry the batch.' } }),
    { times: 1 },
  );
  await editor.getByRole('button', { name: 'Add batch to world pool' }).click();
  await expect(editor.getByRole('alert')).toHaveText('Please retry the batch.');
  await expect(first.getByLabel('First name')).toHaveValue('Batch');
  await editor.getByRole('button', { name: 'Add batch to world pool' }).click();
  await expect(editor.getByRole('status')).toHaveText(/Added 2 players/);
  await editor.getByRole('link', { name: 'View world player pool' }).click();
  await expect(editor).toHaveURL('/manage/players?unsigned=1');
  await expect(editor.getByRole('link', { name: 'Batch Prospect' })).toBeVisible();
  await editor.goto('/admin/accounts');
  await expect(editor.getByRole('alert')).toHaveText('This page requires admin access.');
  await account.getByLabel('Disabled').check();
  await account.getByRole('button', { name: 'Save changes' }).click();
  await expect(account.getByRole('alert')).toHaveText(
    'This record has changed. Reload it before saving again.',
  );
  await expect(account.getByLabel('Disabled')).toBeChecked();
  await page
    .getByRole('navigation', { name: 'Manage', exact: true })
    .getByRole('link', { name: 'Manage', exact: true })
    .click();
  await page.getByRole('button', { name: 'Discard changes' }).click();
  await page.getByRole('link', { name: 'Accounts', exact: true }).click();
  await account.getByLabel('Disabled').check();
  await account.getByRole('button', { name: 'Save changes' }).click();
  await expect
    .poll(async () => (await editor.request.get('/api/manage/leagues')).status())
    .toBe(401);
  await editor.close();
});
