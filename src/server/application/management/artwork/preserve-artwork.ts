import { captureReseededBranding } from '#server/baseball/league/history/season-branding';
import type { DatabaseSync, SQLOutputValue } from 'node:sqlite';
import { inTransaction } from '#server/infrastructure/storage/database';

type Row = Record<string, SQLOutputValue>;

interface WorldBranding {
  readonly leagues: Row[];
  readonly clubs: Row[];
  readonly players: Row[];
}

export function captureBranding(
  db: DatabaseSync,
  schema: 'main' | 'previous_world' = 'main',
): WorldBranding {
  const columns = db.prepare(`PRAGMA ${schema}.table_info(teams)`).all();
  const uniformStyles = columns.some(({ name }) => name === 'cap_style')
    ? ',cap_style,jersey_style'
    : '';
  const leagueColumns = db.prepare(`PRAGMA ${schema}.table_info(leagues)`).all();
  const leagueColor = leagueColumns.some(({ name }) => name === 'color') ? ',color' : '';
  const playerTable = db
    .prepare(`SELECT 1 FROM ${schema}.sqlite_schema WHERE type='table' AND name='players'`)
    .get()
    ? 'players'
    : 'roster_players';
  return {
    leagues: db
      .prepare(`SELECT id,logo_id,portrait_caps,accent${leagueColor} FROM ${schema}.leagues`)
      .all(),
    clubs: db
      .prepare(
        `SELECT id,logo_id,primary_color,secondary_color${uniformStyles} FROM ${schema}.teams`,
      )
      .all(),
    players: db
      .prepare(
        `SELECT id,player -> '$.portrait' AS portrait FROM ${schema}.${playerTable} WHERE json_type(player,'$.portrait')='object'`,
      )
      .all(),
  };
}

export function restoreBranding(db: DatabaseSync, previous: WorldBranding) {
  const league = db.prepare(
    'UPDATE leagues SET logo_id=?,portrait_caps=?,accent=?,color=? WHERE id=?',
  );
  for (const row of previous.leagues)
    league.run(
      row.logo_id,
      row.portrait_caps,
      row.accent,
      row.color ?? (row.accent === 'coast' ? '#285d83' : '#295444'),
      row.id,
    );
  const team = db.prepare(
    'UPDATE teams SET logo_id=?,primary_color=?,secondary_color=?,cap_style=?,jersey_style=? WHERE id=?',
  );
  for (const row of previous.clubs)
    team.run(
      row.logo_id,
      row.primary_color,
      row.secondary_color,
      row.cap_style ?? '1',
      row.jersey_style ?? '1',
      row.id,
    );
  const player = db.prepare(
    "UPDATE players SET player=json_set(player,'$.portrait',json(?)) WHERE id=?",
  );
  for (const row of previous.players) player.run(row.portrait, row.id);
}

export function importBranding(db: DatabaseSync, previous: string) {
  db.prepare('ATTACH DATABASE ? AS previous_world').run(previous);
  try {
    if (
      !db
        .prepare("SELECT 1 FROM previous_world.sqlite_schema WHERE type='table' AND name='artwork'")
        .get()
    )
      return;
    inTransaction(db, () => {
      db.exec(`
        INSERT INTO artwork(id,kind,svg,name,colors,bytes,flagged_at)
          SELECT id,kind,svg,name,colors,bytes,flagged_at FROM previous_world.artwork;
        UPDATE upload_settings SET (quota_bytes,cleanup_enabled,last_cleanup)=(
          SELECT quota_bytes,cleanup_enabled,last_cleanup FROM previous_world.upload_settings WHERE id=1
        ) WHERE id=1;
      `);
      restoreBranding(db, captureBranding(db, 'previous_world'));
      captureReseededBranding(db);
    });
  } finally {
    db.exec('DETACH DATABASE previous_world');
  }
}
