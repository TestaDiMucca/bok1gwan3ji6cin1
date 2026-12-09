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
  'fi',
  'yue-HK',
  'yue-MO',
  'es-VE',
  'es-CO',
] as const;

export type GenerationLocale = (typeof generationLocales)[number];
