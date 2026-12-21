import { TraitChart } from './trait-chart.tsx';
import { managerTraitKeys, neutralManagerTraits, type ManagerTraits } from '#models/league/manager';
import { managerCopy } from '#copy/en/manager';

export function ManagerTraitChart({ traits, label }: { traits?: ManagerTraits; label: string }) {
  return (
    <div className="scouting-report manager-traits-report">
      <TraitChart
        axes={managerTraitKeys.map((key) => ({
          key,
          label: managerCopy.traitLabels[key],
          rating: (traits ?? neutralManagerTraits)[key],
        }))}
        label={label}
      />
    </div>
  );
}
