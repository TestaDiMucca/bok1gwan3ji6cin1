export interface WorldSummary {
  readonly id: string;
  readonly name: string;
  readonly seed: number;
  readonly status: 'running' | 'pausing' | 'paused' | 'resuming' | 'deleting';
  readonly isDefault: boolean;
}
