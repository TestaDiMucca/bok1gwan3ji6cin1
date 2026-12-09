export type Birthplace =
  | { readonly kind: 'city'; readonly cityId: string }
  | { readonly kind: 'abroad'; readonly placeName: string; readonly locale: string };
export interface PlayerOrigin {
  readonly locale: string;
  readonly birthplace: Birthplace;
  readonly hometown?: string;
}
