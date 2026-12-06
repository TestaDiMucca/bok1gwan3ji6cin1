# Changelog

## 2026-12-06 · 0.1.0

- Set up the TypeScript, Fastify, React, and Vite application with lint, complexity, and test checks.
- Added the fixed test exhibition with preset lineups and a spectator-controlled start held in server memory.
- Added a seeded pitch-by-pitch game, final box score, and expandable play and pitch log.
- Made dev API logs human-readable and set the default log level to warnings and errors.
- Grouped source files by responsibility and added shared import aliases for development, testing, and the built server.
- Paced exhibitions on the server and added cursor-based reconnects, a live score, and an animated SVG field with a reduced-motion setting.
- Added launch-angle-based contact types and ground-ball percentage, an angled field with fielding cues, and a numbered strike-zone view. Dev startup prints the exhibition URL and uses colored process labels.
- Lowered and tapered the strike-zone pitch traces, mirrored pitch movement by throwing hand, and aligned the field ball using SVG coordinates.
- Added catcher receptions, defensive throws and forces at second, outfield returns, and animated runners with name tooltips. Styled the dev help and linked the exhibition URL in supported terminals.
- Increased the pacing contrast between pitches, batters, and half innings.
- Stabilized the live field and strike-zone layout, added a persistent batted-ball result card and a compact scorebug, and added standard R/H/E line scores.
- Added live team box-score tabs that follow the batting side, consistent TOP/BOT play labels, and a centered reconnect overlay.
- Aligned the scorebug diamonds and field runners, and centralized English UI copy and style tokens. Separated the simulation’s ground-ball decision from rule resolution and scoring credits.
- Added batter contact and power and pitcher whiff and ground-ball ratings. Cleared stranded runners at the third out and named fielders in recent outs.
