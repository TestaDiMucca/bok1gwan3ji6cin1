export interface WorldSummary {
  readonly id: string;
  readonly name: string;
  readonly seed: number;
  readonly status: 'running' | 'pausing' | 'paused' | 'resuming' | 'deleting';
  readonly isDefault: boolean;
}

export interface WorldDraftCity {
  readonly name: string;
  readonly x: number;
  readonly y: number;
  readonly tier: import('./world-enrichment.ts').CityTier;
}
