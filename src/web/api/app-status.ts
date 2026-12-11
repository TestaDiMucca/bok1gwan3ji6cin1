import type { AppStatus } from '#models/app-status';

export async function readAppStatus(signal: AbortSignal): Promise<AppStatus> {
  const response = await fetch('/api/status', { signal });
  if (!response.ok) throw new Error('Application status could not be loaded.');
  const value: unknown = await response.json();
  if (
    typeof value !== 'object' ||
    value === null ||
    !('maintenanceMode' in value) ||
    typeof value.maintenanceMode !== 'boolean'
  )
    throw new Error('Application status is invalid.');
  return { maintenanceMode: value.maintenanceMode };
}
