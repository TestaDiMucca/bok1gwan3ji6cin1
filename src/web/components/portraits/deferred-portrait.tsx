import { lazy, Suspense, type ComponentProps } from 'react';

const Portrait = lazy(() =>
  import('./player-portrait.tsx').then(({ PlayerPortrait }) => ({ default: PlayerPortrait })),
);

export function DeferredPortrait(
  props: ComponentProps<typeof import('./player-portrait.tsx').PlayerPortrait>,
) {
  return (
    <Suspense
      fallback={<svg className="player-portrait" width="112" height="128" aria-hidden="true" />}
    >
      <Portrait {...props} />
    </Suspense>
  );
}
