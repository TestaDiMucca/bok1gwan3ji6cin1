export interface PublicValue {
  readonly opsPlus: number | null;
  readonly eraPlus: number | null;
  readonly eraPlusProvisional: boolean;
  readonly provisional: boolean;
  readonly incompatibleWarVersions?: readonly string[];
  readonly war: {
    readonly batting: number | null;
    readonly pitching: number | null;
    readonly fielding: number | null;
    readonly position: number | null;
    readonly total: number | null;
    readonly version: string;
  };
}
