export const generationLocales = [
  'en-US',
  'es-MX',
  'pt-BR',
  'fr',
  'de',
  'it',
  'en-IN',
  'en-NG',
  'ja',
  'ko',
  'vi',
  'zh',
  'ru',
  'fi',
  'yue-HK',
  'yue-MO',
  'es-VE',
  'es-CO',
  'en-US-intl',
] as const;

export type GenerationLocale = (typeof generationLocales)[number];

export const generationLocaleGroups = [
  { id: 'en-US', locales: ['en-US'] },
  { id: 'en-US-intl', locales: ['en-US-intl'] },
  { id: 'es', locales: ['es-MX', 'es-VE', 'es-CO'] },
  { id: 'pt-BR', locales: ['pt-BR'] },
  { id: 'fr', locales: ['fr'] },
  { id: 'de', locales: ['de'] },
  { id: 'it', locales: ['it'] },
  { id: 'en-IN', locales: ['en-IN'] },
  { id: 'en-NG', locales: ['en-NG'] },
  { id: 'ja', locales: ['ja'] },
  { id: 'ko', locales: ['ko'] },
  { id: 'vi', locales: ['vi'] },
  { id: 'zh', locales: ['zh'] },
  { id: 'ru', locales: ['ru'] },
  { id: 'fi', locales: ['fi'] },
  { id: 'yue', locales: ['yue-HK', 'yue-MO'] },
] as const satisfies readonly {
  id: string;
  locales: readonly GenerationLocale[];
}[];

export type GenerationLocaleGroupId = (typeof generationLocaleGroups)[number]['id'];
