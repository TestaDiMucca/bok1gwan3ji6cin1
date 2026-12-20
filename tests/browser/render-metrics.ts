import type { Page } from '@playwright/test';

interface RenderMetrics {
  commits: number;
  longTasks: number[];
}

declare global {
  interface Window {
    renderMetrics: RenderMetrics;
  }
}

export async function trackRenderMetrics(page: Page) {
  await page.addInitScript(() => {
    const metrics: RenderMetrics = { commits: 0, longTasks: [] };
    window.renderMetrics = metrics;
    Object.assign(window, {
      __REACT_DEVTOOLS_GLOBAL_HOOK__: {
        supportsFiber: true,
        inject: () => 1,
        onCommitFiberRoot: () => metrics.commits++,
        onCommitFiberUnmount: () => {},
      },
    });
    if (PerformanceObserver.supportedEntryTypes.includes('longtask')) {
      new PerformanceObserver((list) => {
        metrics.longTasks.push(...list.getEntries().map((entry) => entry.duration));
      }).observe({ type: 'longtask', buffered: true });
    }
  });
}

export function readRenderMetrics(page: Page) {
  return page.evaluate(() => {
    const { commits, longTasks } = window.renderMetrics;
    return { commits, longTasks: [...longTasks] };
  });
}
