export const awardCopy = {
  title: 'Awards',
  empty: 'No awards recorded.',
  failed: 'Awards could not be loaded.',
  retry: 'Retry',
  history: 'Full history',
  preview: 'Recent awards',
  page: (page: number, total: number) => `Page ${page} of ${total}`,
  count: (count: number) => `${count} awards`,
} as const;
