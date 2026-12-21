# Calibration command

Use the calibration command to compare profiles with the same seeds and rules. The default runs full seasons with quirks and game modifiers disabled. Full seasons can take several minutes per profile and seed.

## Screen pitch and contact changes

```bash
npm run calibrate -- --mode screen --screen-games 60 --seed 2025 --seed 4117 --rules dh --profile standard-v16 --profile standard-v17
```

Screen mode freezes opening cards with the first profile. Each profile plays the same fixtures without advancing league state. Use this mode to check pitch and contact changes. Use full mode to measure workload, roster changes and other effects that depend on earlier games.

To test a small tuning change, pass one or more numeric fields with `--set`. The command adds an adjusted run for the last profile and compares it with the unchanged profile.

```bash
npm run calibrate -- --mode screen --profile standard-v17 --seed 2025 --rules dh --set batter.zoneContactRate=0.82
```

Use a field that exists in the selected profile. The command accepts numeric fields under `pitching`, `batter`, `contact` and `v3`. It does not change the stored profile. Check the field's tuning guidance before choosing a value.

## Run full seasons

```bash
npm run calibrate -- --mode full --seed 2025 --seed 4117 --rules both --profile standard-v16 --profile standard-v17
```

Use `--short` for a short league schedule. Use `--traditional-extras` to turn off the regular-season automatic runner. Use `--matrix` with a differentiation profile to compare the five differentiation variants. The command also accepts `dev:calibrate` as an npm script name.

Matrix runs with quirks or modifiers are for feature checks. The report omits differences from real-stat targets for these runs.

The command prints progress and a brief result for each run. It writes a JSON report and detailed results under `calibration/<run>`. This directory is ignored by Git. Use `--output DIR` to choose an empty directory. The run directories contain SQLite databases used for recovery. Keep them until the comparison is complete.

## Options

Pass options after `npm run calibrate --`. The same options work with `dev:calibrate`.

| Option                   | Input or choices                     | Default                           | Description                                                                                                               |
| ------------------------ | ------------------------------------ | --------------------------------- | ------------------------------------------------------------------------------------------------------------------------- |
| `--mode`                 | `full` or `screen`                   | `full`                            | Run league progression or screen fixed fixtures.                                                                          |
| `--seed`                 | Decimal integer from 0 to 4294967295 | `2025` and `4117`                 | Set a seed. Repeat the option for more seeds.                                                                             |
| `--profile`              | Profile ID                           | `standard-v16` and `standard-v17` | Select a tuning profile. Repeat the option to compare profiles. With `--matrix`, the default is `differentiation-v1`.     |
| `--set`                  | `PATH=NUMBER`                        | None                              | Adjust a numeric field in the last profile for a paired run. Repeat for distinct fields.                                  |
| `--rules`                | `dh`, `non-dh` or `both`             | `both`                            | Select games with or without the designated hitter.                                                                       |
| `--screen-games`         | Positive integer, up to 100000       | 30                                | Set the number of fixed fixtures in each screen run. The schedule must contain that many games. Use with `--mode screen`. |
| `--short`                | No value                             | Off                               | Use the short league schedule. Use with full mode.                                                                        |
| `--traditional-extras`   | No value                             | Off                               | Disable the regular-season automatic runner.                                                                              |
| `--matrix`               | No value                             | Off                               | Run the off, modifiers, quirks, combined and control variants.                                                            |
| `--no-quirk-ratings`     | No value                             | Off                               | Disable quirk rating changes in every variant. Configured runs already disable them.                                      |
| `--pitch-diagnostics`    | No value                             | On                                | Include pitch groups. This option cannot be combined with `--no-pitch-diagnostics`.                                       |
| `--no-pitch-diagnostics` | No value                             | Off                               | Omit pitch groups to reduce work.                                                                                         |
| `--no-modifiers`         | No value                             | Off                               | Accepted for compatibility. Configured runs already disable modifiers. Matrix variants keep their own settings.           |
| `--no-quirks`            | No value                             | Off                               | Accepted for compatibility. Configured runs already disable quirks. Matrix variants keep their own settings.              |
| `--verify`               | No value                             | Off                               | Replay every game. Without this option, the tool checks the first and last saved games.                                   |
| `--output`               | Directory path                       | `calibration/<run>`               | Write to a new or empty directory.                                                                                        |
| `--resume`               | Saved run directory                  | None                              | Continue a saved run. Use this option alone.                                                                              |
| `--help`                 | No value                             | Off                               | Print the command help and available profile IDs.                                                                         |

Use `--help` to list available profile IDs. Profile names identify saved tuning configurations for comparison.

For `--set`, use an existing numeric field under `pitching`, `batter`, `contact` or `v3`. The tool does not accept changes to version or stage fields. It checks that the value is finite. Check the tuning guidance for a suitable range.

## Resume and verify

```bash
npm run calibrate -- --resume calibration/<run>
```

Use the directory printed by the command. The command skips completed runs and resumes saved games in unfinished runs. Resume requires the same source fingerprint, engine and scorer. Start a new run if the source changes.

The tool collects metrics as games advance. It replays the first and last saved games to check the counts. Use `--verify` to replay every game. Use `--no-pitch-diagnostics` to omit pitch groups and reduce work.

## Read the results

The report includes matched-seed differences, reference targets, raw counts and elapsed times. The detail files include pitch groups and runner events. Setup, simulation, storage, replay and reporting times are separate. Simulation time excludes measured storage waits. On resume, times cover the current invocation.

The first profile is the comparison baseline. The 2025 targets use regular-season MLB data. The 2019 targets provide historical context and include both DH and non-DH games. Pitch diagnostics exclude intentional pitches. Pickoff attempts include holds and errors.

Steal attempt rates use eligible taken pitches, including intentional pitches. The rates exclude trailing runners on double steals. Success rates include all recorded attempts. Loose-pitch rates show wild pitches and passed balls per pitch and per pitch with runners on base. The 2025 combined target comes from the [Inside Edge blocking report](https://inside-edge.com/inside-edge-2025-mlb-catcher-blocking-report/). The report also shows uncaught third strikes per strikeout and the share that end with the batter on base. Older games may lack the physical failure type when no charge applied.

## Fielding reference

Use the fielding command to measure neutral fielding opportunities and fit the
versioned reference. It uses short schedules with quirks and game modifiers
disabled. The default training seeds are 2025 and 4117.

```bash
npm run calibrate:fielding -- --write-reference
npm run calibrate:fielding -- --seed 9321 --output calibration/fielding-reference-v1-fresh.json
```

Use a fresh seed to check the fitted reference. The JSON output includes counts,
actual outs, and expected outs before and after the reference correction.
The `--write-reference` option updates the source reference. Omit it for checks
that must leave the source unchanged.

| Option              | Input                           | Description                                                     |
| ------------------- | ------------------------------- | --------------------------------------------------------------- |
| `--seed`            | Nonnegative integer, repeatable | Select a seed for each short schedule.                          |
| `--games`           | Integer from 1 to 810           | Limit games per seed. A short schedule may contain fewer games. |
| `--output`          | File path                       | Select the JSON output file.                                    |
| `--write-reference` | Flag                            | Write the fitted corrections to the source reference.           |
