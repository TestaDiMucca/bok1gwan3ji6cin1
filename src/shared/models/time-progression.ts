export interface TimeSkillRow {
  key: string;
  base: number;
  computed: number;
  ageModifier: number;
  override: number | null;
}

export interface PlayerTimeView {
  age: number;
  potential: number;
  readiness: number;
  peak: number;
  skills: TimeSkillRow[];
  years: { year: number; scheduled: number; missed: number }[];
  burden: number | null;
  burdenOverride: number | null;
  durationFactor: number;
  pending: string | null;
  retired: boolean;
  revision: { player: number; readiness: number; time: number };
}
