import { resetCurrentSeasons } from '#server/application/management/world/world-maintenance';
import { initializeLeague, readSeason } from '#server/baseball/league/repository';
import {
  freezeSeasonBranding,
  readSeasonClubBranding,
} from '#server/baseball/league/history/season-branding';
import { expect, it } from 'vitest';
import { openLeagueDatabase } from '#server/infrastructure/storage/database';
import { cleanupArtwork, saveUploadSettings, stageArtwork, uploadSettings } from './artwork.ts';
import { parseArtwork } from './svg-artwork.ts';
import {
  backfillPlayerDefaults,
  unsignedPlayer,
} from '#server/application/management/players/player-directory';
import { generationLocales } from '#models/generation-locales';
import { defaultLetterLogo } from './letter-logo.ts';
import { managedLeague } from '#server/application/management/leagues/drafts';
import {
  managedTeam,
  saveManagedLeague,
  saveManagedTeam,
} from '#server/application/management/leagues/clubs';

it('uses the first custom logo in the active season without changing later edits or completed seasons', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 81, preset: 'short' });
  const season = 'continental-1';
  const teamId = 'north-1';
  const letter = defaultLetterLogo(db, 'North');
  db.prepare('UPDATE teams SET logo_id=? WHERE id=?').run(letter, teamId);
  db.prepare('UPDATE season_club_branding SET logo_id=? WHERE season_id=? AND team_id=?').run(
    letter,
    season,
    teamId,
  );
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><rect width="8" height="8" fill="#369"/></svg>';
  const first = stageArtwork(db, { kind: 'logo', svg }).id;
  const second = stageArtwork(db, { kind: 'logo', svg }).id;
  const leagueSnapshot = () =>
    db.prepare('SELECT logo_id FROM season_league_branding WHERE season_id=?').get(season)?.logo_id;
  const teamSnapshot = () =>
    db
      .prepare('SELECT logo_id FROM season_club_branding WHERE season_id=? AND team_id=?')
      .get(season, teamId)?.logo_id;

  let league = managedLeague(db, 'continental');
  let team = managedTeam(db, teamId);
  league = saveManagedLeague(db, league.id, { ...league, logoId: first });
  team = saveManagedTeam(db, teamId, { ...team, logoId: first });
  expect([leagueSnapshot(), teamSnapshot()]).toEqual([first, first]);

  saveManagedLeague(db, league.id, { ...league, logoId: second });
  saveManagedTeam(db, teamId, { ...team, logoId: second });
  expect([leagueSnapshot(), teamSnapshot()]).toEqual([first, first]);

  db.prepare('UPDATE leagues SET logo_id=NULL WHERE id=?').run(league.id);
  db.prepare('UPDATE teams SET logo_id=NULL WHERE id=?').run(teamId);
  db.prepare('UPDATE season_league_branding SET logo_id=NULL WHERE season_id=?').run(season);
  db.prepare('UPDATE season_club_branding SET logo_id=NULL WHERE season_id=? AND team_id=?').run(
    season,
    teamId,
  );
  db.prepare("INSERT INTO season_playoffs(season_id,seeds,champion_team_id) VALUES(?,'[]',?)").run(
    season,
    teamId,
  );
  league = managedLeague(db, league.id);
  team = managedTeam(db, teamId);
  saveManagedLeague(db, league.id, { ...league, logoId: first });
  saveManagedTeam(db, teamId, { ...team, logoId: first });
  expect([leagueSnapshot(), teamSnapshot()]).toEqual([null, null]);
});

const logo =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8"><rect width="8" height="8" fill="#369"/></svg>';
const portrait =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 112 128">' +
  '<circle cx="56" cy="42" r="35" fill="#fcb" data-fill="primary"/>' +
  '<g data-uniform="cap"><path fill="#352" data-fill="secondary" d="M30 28h56"/>' +
  '<path fill="#352" data-fill="bill" d="M30 29h56"/></g>' +
  '<g data-uniform="jersey"><path style="fill:#789;stroke:#456;stroke-width:2" data-fill="primary" d="M10 128h92"/></g></svg>';

it('recolors only the tagged uniform and can hide a tagged cap', () => {
  const input = parseArtwork(portrait, 'portrait').svg;
  const { svg } = parseArtwork(input, 'portrait', {
    primary: '#043321',
    secondary: '#31a7fa',
    hideCap: true,
  });
  expect(svg).toContain('fill="#ffccbb"');
  expect(svg).toContain('fill="#043321"');
  expect(svg).toContain('stroke="#445566"');
  expect(svg).not.toContain('data-uniform="cap"');
  expect(parseArtwork(input, 'portrait', { secondary: '#31a7fa' }).svg).toContain('fill="#31a7fa"');
  const colors = { primary: '#043321', secondary: '#31a7fa' };
  expect(parseArtwork(input, 'portrait', colors).svg).toMatch(
    /fill="#043321"[^>]*data-fill="bill"/,
  );
  expect(parseArtwork(input, 'portrait', { ...colors, contrastBill: true }).svg).toMatch(
    /fill="#31a7fa"[^>]*data-fill="bill"/,
  );
  expect(() => parseArtwork(logo, 'portrait')).toThrow('viewBox');
});

it('captures club uniform choices when publishing and keeps them fixed for that season', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 81, preset: 'short' });
  const season = 'continental-1';
  const team = 'north-1';
  const originalBranding = readSeasonClubBranding(db, season, team);
  db.prepare('UPDATE teams SET cap_style=?,jersey_style=? WHERE id=?').run('2', '3', team);
  expect(readSeasonClubBranding(db, season, team)).toEqual(originalBranding);
  db.prepare('DELETE FROM season_club_branding WHERE season_id=? AND team_id=?').run(season, team);
  freezeSeasonBranding(db, season);
  db.prepare('UPDATE teams SET cap_style=?,jersey_style=? WHERE id=?').run('1', '2', team);
  freezeSeasonBranding(db, season);
  expect(readSeasonClubBranding(db, season, team)).toMatchObject({
    capStyle: '2',
    jerseyStyle: '3',
  });
});

it('enforces SVG validation, quota, and two opt-in cleanup rounds', () => {
  using db = openLeagueDatabase();
  const { id } = stageArtwork(db, { kind: 'logo', svg: logo });
  expect(uploadSettings(db)).toMatchObject({
    cleanupEnabled: false,
    bytesUsed: expect.any(Number),
  });
  expect(() =>
    stageArtwork(db, {
      kind: 'logo',
      svg: logo.replace('<rect', '<image href="https://example.com/image"'),
    }),
  ).toThrow('self-contained SVG');
  expect(() =>
    stageArtwork(db, { kind: 'logo', svg: logo.replace('<rect', '<rect onload="foo()"') }),
  ).toThrow('self-contained SVG');
  expect(() => stageArtwork(db, { kind: 'logo', svg: ' '.repeat(1_000_001) })).toThrow('1 MB');

  saveUploadSettings(db, { quotaBytes: 1_000_000, cleanupEnabled: true });
  const padded = logo.replace('</svg>', `<!--${'x'.repeat(500_000)}--></svg>`);
  stageArtwork(db, { kind: 'logo', svg: padded });
  expect(() => stageArtwork(db, { kind: 'logo', svg: padded })).toThrow('quota');

  db.prepare('INSERT INTO leagues(id,name,logo_id) VALUES(?,?,?)').run('art', 'Art League', id);
  cleanupArtwork(db, 0);
  expect(db.prepare('SELECT count(*) AS count FROM artwork').get()?.count).toBe(2);
  cleanupArtwork(db, 86_400_000);
  expect(db.prepare('SELECT id FROM artwork').all()).toEqual([{ id }]);
});

it('accepts Inkscape logo styles while preserving safe paint order and rejecting unsafe content', () => {
  using db = openLeagueDatabase();
  const input = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:sodipodi="http://sodipodi.sourceforge.net/DTD/sodipodi-0.dtd" viewBox="0 0 112 128">
    <defs/><sodipodi:namedview/>
    <path d="M10 10h50v50z" style="font-size:66.6667px;font-family:Silom;-inkscape-font-specification:'Silom, Normal';fill:#e4ab56;stroke:#000000;stroke-width:7;stroke-linejoin:bevel;stroke-dasharray:none;paint-order:stroke markers fill"/>
  </svg>`;
  const { id, colors } = stageArtwork(db, { kind: 'logo', svg: input });
  const saved = String(db.prepare('SELECT svg FROM artwork WHERE id=?').get(id)?.svg);
  expect(colors).toContain('#e4ab56');
  expect(saved).toContain('paint-order="stroke markers fill"');
  expect(saved).toContain('stroke-dasharray="none"');
  expect(saved).not.toContain('font-family');
  expect(parseArtwork(saved, 'logo').svg).toBe(saved);
  expect(() =>
    stageArtwork(db, { kind: 'logo', svg: input.replace('Silom;', 'url(https://example.com);') }),
  ).toThrow('self-contained SVG');
  expect(() =>
    stageArtwork(db, { kind: 'logo', svg: input.replace('<path', '<path onclick="alert(1)"') }),
  ).toThrow('self-contained SVG');
});

it('backfills a missing portrait and a supported locale without replacing an existing height', () => {
  using db = openLeagueDatabase();
  db.prepare('INSERT INTO players(id,role,player) VALUES(?,?,?)').run(
    'legacy',
    'batter',
    JSON.stringify({ height: 194 }),
  );
  expect(backfillPlayerDefaults(db)).toBe(1);
  const { profile } = unsignedPlayer(db, 'legacy');
  expect(generationLocales).toContain(profile.locale);
  expect(profile).toMatchObject({
    height: 194,
    weight: expect.any(Number),
    portrait: { recipe: { cap: '1' } },
  });
  expect(backfillPlayerDefaults(db)).toBe(0);
});

it('retains logos referenced only by published seasons across cleanup and an in-place reset', () => {
  using db = openLeagueDatabase();
  initializeLeague(db, { seed: 81, preset: 'short' });
  const leagueLogo = stageArtwork(db, { kind: 'logo', svg: logo }).id;
  const clubLogo = stageArtwork(db, { kind: 'logo', svg: logo }).id;
  const unused = stageArtwork(db, { kind: 'logo', svg: logo }).id;
  db.prepare('UPDATE season_league_branding SET logo_id=? WHERE season_id=?').run(
    leagueLogo,
    'continental-1',
  );
  db.prepare('UPDATE season_club_branding SET logo_id=? WHERE team_id=?').run(clubLogo, 'north-1');
  saveUploadSettings(db, { quotaBytes: 2_000_000, cleanupEnabled: true });
  cleanupArtwork(db, 0);
  resetCurrentSeasons(db, 50);
  cleanupArtwork(db, 86_400_000);
  const assets = new Set(
    db
      .prepare('SELECT id FROM artwork')
      .all()
      .map(({ id }) => id),
  );
  expect(assets).toEqual(new Set([leagueLogo, clubLogo]));
  expect(assets.has(unused)).toBe(false);
  expect(readSeason(db)?.logoId).toBe(leagueLogo);
  expect(readSeasonClubBranding(db, 'continental-1', 'north-1')?.logoId).toBe(clubLogo);
});

it('overrides only the jersey primary palette on a custom portrait', () => {
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 112 128">' +
    '<g data-uniform="cap"><path fill="#123456" data-fill="primary" d="M1 1h10v10z"/></g>' +
    '<g data-uniform="jersey"><path fill="#123456" data-fill="primary" d="M1 20h10v10z"/><path fill="#abcdef" data-fill="secondary" d="M1 30h10v10z"/></g></svg>';
  const rendered = parseArtwork(svg, 'portrait', {
    primary: '#123456',
    secondary: '#abcdef',
    jerseyPrimary: '#e4eeed',
  }).svg;
  expect(rendered).toMatch(/fill="#123456"[^>]*data-fill="primary"/);
  expect(rendered).toMatch(/fill="#e4eeed"[^>]*data-fill="primary"/);
  expect(rendered).toMatch(/fill="#abcdef"[^>]*data-fill="secondary"/);
});
