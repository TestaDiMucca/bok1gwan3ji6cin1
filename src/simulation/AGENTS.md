# Simulation guidance

- Give game flow, pitching, batter decisions/contact, play resolution and scoring distinct responsibilities. Flow sequences steps; pitching produces a pitch; the batter responds; play resolution determines field outcomes; scoring derives statistics from recorded events.
- Use small typed inputs and outputs. Pass game context, traits, tuning and seeded randomness explicitly. Keep calculations independent of storage, wall-clock time and mutable global state.
- Keep probabilities, coefficients and thresholds in named, typed profiles by simulation stage, separate from rules and player ratings. Tests and calibration can override profiles without changing module code. Record each started game's profile so recovery uses the same values.
- Express club style through lineup and rotation composition/order. Once those player ratings reflect style, keep team tendency out of pitch formulas. Pin playing rules on the season and record a baseline profile. Development and roster changes evolve the club over time.
- Apply compatible changes at game freeze. Freeze selected values and behavior IDs; omitted fields retain legacy behavior. Give new random decisions separate draw keys. Reserve engine revisions for incompatible flow or replay changes. See [simulation compatibility](../../docs/simulation.md#simulation-compatibility).
- When a change needs a new policy version, extend the latest version if it was created within the past six hours; treat that recent development as unreleased with committed data.
- Use the same simulation modules, active profile and rules for equivalent live, accelerated and calibration games. Cover scoring, scheduling and restart behavior as the system grows.
- Tune factors and weights to the 2025 MLB regular season. Check runs per game, strikeout and walk rates, home runs and hit mix. Use 2019 as a separate reference for play before the universal designated hitter, especially when pitchers bat.
- Keep player timing multipliers in playback pacing. Multiply the configured base delay without consuming simulation randomness. Omitted fields use 1× for older rosters and frozen games. Cap ordinary pitch delays at 2×, including occupied-base adjustments.

For calibration work, use [simulation-calibration](../../.agents/skills/simulation-calibration/SKILL.md). The root instructions define when expert review and broader checks are required.
