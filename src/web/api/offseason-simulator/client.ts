import type { OffseasonSimulatorConfig, OffseasonSimulatorRun } from '#models/offseason-simulator';
import { managementRequest } from '#api/management';

const path = '/api/manage/offseason-simulator';

export const readSimulatorRuns = (signal?: AbortSignal) =>
  managementRequest<{ runs: OffseasonSimulatorRun[] }>(path, { signal });

export const readSimulatorRun = (id: string, signal?: AbortSignal) =>
  managementRequest<{ run: OffseasonSimulatorRun }>(`${path}/${id}`, { signal });

export const replaySimulator = (id: string, signal?: AbortSignal) =>
  managementRequest<{ run: OffseasonSimulatorRun }>(`${path}/${id}/replay`, { signal });

export const createSimulator = (config: OffseasonSimulatorConfig, csrf: string) =>
  managementRequest<{ run: OffseasonSimulatorRun }>(path, { method: 'POST', body: config, csrf });

export const stepSimulator = (id: string, csrf: string) =>
  managementRequest<{ run: OffseasonSimulatorRun }>(`${path}/${id}/step`, {
    method: 'POST',
    body: {},
    csrf,
  });

export const completeSimulator = (id: string, csrf: string) =>
  managementRequest<{ run: OffseasonSimulatorRun }>(`${path}/${id}/complete`, {
    method: 'POST',
    body: {},
    csrf,
  });

export const pauseSimulator = (id: string, csrf: string) =>
  managementRequest<{ run: OffseasonSimulatorRun }>(`${path}/${id}/pause`, {
    method: 'POST',
    body: {},
    csrf,
  });

export const rerunSimulator = (id: string, config: OffseasonSimulatorConfig, csrf: string) =>
  managementRequest<{ run: OffseasonSimulatorRun }>(`${path}/${id}/rerun`, {
    method: 'POST',
    body: config,
    csrf,
  });

export const removeSimulator = (id: string, csrf: string) =>
  managementRequest<void>(`${path}/${id}`, { method: 'DELETE', csrf });
