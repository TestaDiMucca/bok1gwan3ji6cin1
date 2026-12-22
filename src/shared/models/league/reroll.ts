export type LeagueRerollStage =
  'stopping' | 'backup' | 'profiles' | 'resetting' | 'replaying' | 'finishing';

export interface LeagueRerollProgress {
  stage: 'profiles' | 'resetting' | 'replaying';
  id?: string;
  completed: number;
}

export interface LeagueRerollStatus {
  state: 'idle' | 'running' | 'complete' | 'failed' | 'interrupted';
  stage?: LeagueRerollStage;
  completed?: number;
  resumeId?: string;
  backup?: string;
  error?: string;
}
