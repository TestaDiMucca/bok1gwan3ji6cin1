import { SaveStatus } from '#components/management/forms';
import { useManagementWrite } from '#hooks/use-management';
import { cityEconomyCopy as copy } from '#copy/en/city-economy';

export function useCityBusinessRegeneration(cityId: string, refresh: () => void) {
  const form = useManagementWrite();
  async function regenerate() {
    if (!window.confirm(copy.confirmRegenerate)) return;
    const result = await form.write(
      '/api/manage/world/cities/' + encodeURIComponent(cityId) + '/economy/regenerate',
      'POST',
      {},
    );
    if (result.ok) refresh();
  }
  return {
    action: {
      id: 'regenerate-businesses',
      label: copy.regenerate,
      onSelect: () => void regenerate(),
      disabled: form.pending,
    },
    status: <SaveStatus {...form} />,
  };
}

export function CityBusinessRegenerateButton({
  cityId,
  refresh,
}: {
  cityId: string;
  refresh: () => void;
}) {
  const { action, status } = useCityBusinessRegeneration(cityId, refresh);
  return (
    <div>
      <button type="button" disabled={action.disabled} onClick={action.onSelect}>
        {action.label}
      </button>
      {status}
    </div>
  );
}
