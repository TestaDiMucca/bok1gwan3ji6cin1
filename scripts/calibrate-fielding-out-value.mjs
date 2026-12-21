import { DatabaseSync } from 'node:sqlite';
import { readdirSync } from 'node:fs';
import process from 'node:process';
import console from 'node:console';
// Reads completed v24 calibration games without changing their databases.
// Compare remaining inning runs after a batter out or safe hit within each
// outs, base occupancy and contact-type group. Incomplete halves and runner
// incidents are excluded. Groups need at least ten outcomes of each kind.
const dir = process.argv[2];
if (!dir) throw new Error('Provide the calibration runs directory, followed by an optional seed.');
const seed = process.argv[3]?.startsWith('--') ? undefined : process.argv[3];
const includeErrors = process.argv.includes('--include-errors');
const groups = new Map();
let halves = 0,
  skipped = 0;
for (const name of readdirSync(dir).filter(
  (n) => n.includes('v24') && (!seed || n.startsWith(seed)),
)) {
  const db = new DatabaseSync(dir + '/' + name + '/world.sqlite', { readOnly: true });
  let key = '',
    outs = 0,
    bases = [null, null, null],
    plays = [],
    invalid = false;
  function finish() {
    if (!key) return;
    if (invalid || outs !== 3) {
      skipped++;
      return;
    }
    halves++;
    let remaining = 0;
    for (const p of plays.toReversed()) {
      remaining += p.runs;
      if (!p.eligible) continue;
      const g = groups.get(p.group) ?? { out: [], safe: [] };
      g[p.out ? 'out' : 'safe'].push(remaining);
      groups.set(p.group, g);
    }
  }
  for (const row of db
    .prepare('select game_id,event from league_game_events order by game_id,sequence')
    .iterate()) {
    const e = JSON.parse(row.event),
      next = row.game_id + ':' + e.inning + ':' + e.batting;
    if (next !== key) {
      finish();
      key = next;
      outs = 0;
      bases = [null, null, null];
      plays = [];
      invalid = false;
    }
    if (e.runnerPlay || e.incident) {
      invalid = true;
      continue;
    }
    if (!e.play) continue;
    const p = e.play,
      mask = bases.reduce((v, b, i) => v + (b ? 1 << i : 0), 0);
    const isOut = ['flyout', 'groundout', 'lineout', 'popout'].includes(p.outcome);
    const isSafe =
      ['single', 'double', 'triple'].includes(p.outcome) ||
      (includeErrors && p.outcome === 'reachedOnError');
    const eligible =
      p.contact && ((isOut && p.outsRecorded === 1) || (isSafe && p.outsRecorded === 0));
    plays.push({
      group: outs + ':' + mask + ':' + p.contact?.kind,
      eligible,
      out: isOut,
      runs: p.scoredPlayerIds.length,
    });
    for (const m of p.runners) {
      if (m.from && bases[m.from - 1] !== m.playerId) invalid = true;
    }
    for (const m of p.runners) if (m.from) bases[m.from - 1] = null;
    for (const m of p.runners)
      if (m.result === 'safe') {
        if (bases[m.to - 1]) invalid = true;
        bases[m.to - 1] = m.playerId;
      }
    outs += p.outsRecorded;
    if (outs > 3) invalid = true;
  }
  finish();
  db.close();
}
let weight = 0,
  value = 0,
  count = 0;
for (const g of groups.values()) {
  if (g.out.length < 10 || g.safe.length < 10) continue;
  const mean = (a) => a.reduce((x, y) => x + y, 0) / a.length;
  const w = g.out.length + g.safe.length;
  weight += w;
  value += w * (mean(g.safe) - mean(g.out));
  count++;
}
if (!weight) throw new Error('No groups have enough comparable outcomes.');
console.log(
  JSON.stringify(
    { halves, skipped, groups: count, opportunities: weight, estimatedRunsPerOut: value / weight },
    null,
    2,
  ),
);
