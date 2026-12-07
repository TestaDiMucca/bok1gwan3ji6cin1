import { clubNicknames } from './name-pools.ts';

export const localizedClubNames: Record<string, readonly string[]> = {
  'en-US': clubNicknames, 'en-IN': clubNicknames, 'en-NG': clubNicknames,
  'es-MX': ['Águilas', 'Halcones', 'Lobos', 'Tigres', 'Leones', 'Toros', 'Pumas', 'Jaguares', 'Venados', 'Coyotes', 'Cóndores', 'Zorros'],
  'pt-BR': ['Águias', 'Falcões', 'Lobos', 'Tigres', 'Leões', 'Touros', 'Pumas', 'Jaguares', 'Cervos', 'Raposas', 'Corvos', 'Lontras'],
  fr: ['Aigles', 'Faucons', 'Loups', 'Tigres', 'Lions', 'Taureaux', 'Pumas', 'Jaguars', 'Cerfs', 'Renards', 'Corbeaux', 'Loutres'],
  de: ['Adler', 'Falken', 'Wölfe', 'Tiger', 'Löwen', 'Stiere', 'Pumas', 'Jaguare', 'Hirsche', 'Füchse', 'Raben', 'Otter'],
  it: ['Aquile', 'Falchi', 'Lupi', 'Tigri', 'Leoni', 'Tori', 'Puma', 'Giaguari', 'Cervi', 'Volpi', 'Corvi', 'Lontre'],
  ja: ['Taka', 'Washi', 'Okami', 'Tora', 'Shishi', 'Ushi', 'Hayabusa', 'Tsuru', 'Kitsune', 'Tanuki', 'Karasu', 'Kuma'],
  ko: ['Mae', 'Doksuri', 'Neukdae', 'Horangi', 'Saja', 'Hwangso', 'Cheongsolmo', 'Hak', 'Yeou', 'Gom', 'Kkachi', 'Suri'],
  vi: ['Đại Bàng', 'Chim Ưng', 'Sói', 'Hổ', 'Sư Tử', 'Bò Tót', 'Báo', 'Hạc', 'Cáo', 'Gấu', 'Quạ', 'Rái Cá'],
  zh: ['Ying', 'Sun', 'Lang', 'Hu', 'Shi', 'Niu', 'Bao', 'He', 'Hu Li', 'Xiong', 'Yan', 'Long'],
};
