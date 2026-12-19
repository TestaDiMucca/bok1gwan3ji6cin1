import { generationLocales, type GenerationLocale } from '#models/generation-locales';
import { clubNicknames } from './name-pools.ts';

const spanishClubNames = [
  'Aviadores',
  'Llamas',
  'Cometas',
  'Halcones',
  'Zorros',
  'Gaviotas',
  'Garzas',
  'Linces',
  'Mineros',
  'Nutrias',
  'Pioneros',
  'Cuervos',
  'Ciervos',
  'Mareas',
  'Lobos',
  'Gigantes',
  'Esquivos',
  'Panteras',
  'Jinetes',
  'Saqueadores',
  'Osos',
  'Trotamundos',
  'Letales',
  'Monarcas',
  'Emperadores',
  'Águilas',
  'Titanes',
  'Aristócratas',
  'Perfeccionistas',
  'Ejecutores',
  'Guardianes',
  'Defensores',
  'Grandotes',
  'Mosqueteros',
  'Espadachines',
  'Corsarios',
  'Filibusteros',
  'Bucaneros',
  'Marineros',
  'Marinos',
  'Navegantes',
  'Exploradores',
  'Aventureros',
  'Demonios',
];

const cantoneseClubNames = [
  // fei1 hang4 jyun4
  '飛行員',
  // lit6 jim6
  '烈焰',
  // wai6 sing1
  '彗星',
  // jing1
  '鷹',
  // wu4 lei4
  '狐狸',
  // hoi2 au1
  '海鷗',
  // cong1 lou6
  '蒼鷺',
  // saan1 maau1
  '山貓',
  // kwong3 gung1
  '礦工',
  // seoi2 taat3
  '水獺',
  // sin1 fung1
  '先鋒',
  // dou6 aa1
  '渡鴉',
  // hung4 luk6
  '雄鹿',
  // ciu4 zik6
  '潮汐',
  // long4
  '狼',
  // geoi6 jan4
  '巨人',
  // sim2 bei6 ze2
  '閃避者',
  // hak1 paau3
  '黑豹',
  // kei4 si6
  '騎士',
  // loek6 dyut6 ze2
  '掠奪者',
  // hung4
  '熊',
  // waan4 kau4 leoi5 jan4
  '環球旅人',
  // maang5 si6
  '猛士',
  // gwan1 zyu2
  '君主',
  // wong4 dai3
  '皇帝',
  // diu1
  '鵰',
  // taai3 taan2
  '泰坦',
  // gwai3 zuk6
  '貴族',
  // jyun4 mei5 zyu2 ji6 ze2
  '完美主義者',
  // zap1 hang4 ze2
  '執行者',
  // sau2 wu6 ze2
  '守護者',
  // fong4 wai6 ze2
  '防衛者',
  // cung4 loeng6 kap1
  '重量級',
  // fo2 coeng1 sau2
  '火槍手',
  // gim3 haak3
  '劍客',
  // hoi2 dou6
  '海盜',
  // si1 loek6 ze2
  '私掠者',
  // loek6 bou2 ze2
  '掠寶者',
  // seoi2 sau2
  '水手',
  // hoi2 jyun4
  '海員',
  // hong4 hoi2 gaa1
  '航海家',
  // taam3 him2 gaa1
  '探險家',
  // mou6 him2 gaa1
  '冒險家',
  // ok3 mo1
  '惡魔',
];

export const localizedClubNames: Record<GenerationLocale, readonly string[]> = {
  'en-US': clubNicknames,
  'en-US-intl': clubNicknames,
  'en-IN': clubNicknames,
  'en-NG': clubNicknames,
  ru: [
    'Авиаторы',
    'Пламенные',
    'Кометы',
    'Соколы',
    'Лисы',
    'Чайки',
    'Цапли',
    'Рыси',
    'Шахтёры',
    'Выдры',
    'Первопроходцы',
    'Вороны',
    'Олени',
    'Приливы',
    'Волки',
    'Великаны',
    'Увёртливые',
    'Пантеры',
    'Всадники',
    'Налётчики',
    'Медведи',
    'Странники',
    'Сокрушители',
    'Монархи',
    'Императоры',
    'Орлы',
    'Титаны',
    'Аристократы',
    'Перфекционисты',
    'Исполнители',
    'Хранители',
    'Защитники',
    'Тяжеловесы',
    'Мушкетёры',
    'Фехтовальщики',
    'Корсары',
    'Каперы',
    'Букканьеры',
    'Моряки',
    'Мореходы',
    'Навигаторы',
    'Исследователи',
    'Авантюристы',
    'Демоны',
  ],
  'es-MX': [
    ...spanishClubNames,
    'Tigres',
    'Leones',
    'Toros',
    'Pumas',
    'Jaguares',
    'Coyotes',
    'Cóndores',
  ],
  'es-VE': [...spanishClubNames, 'Cardenales', 'Leones', 'Tiburones', 'Tigres', 'Bravos'],
  'es-CO': [...spanishClubNames, 'Caimanes', 'Tigres', 'Leones', 'Toros', 'Cóndores', 'Jaguares'],
  'pt-BR': [
    'Aviadores',
    'Chamas',
    'Cometas',
    'Falcões',
    'Raposas',
    'Gaivotas',
    'Garças',
    'Linces',
    'Mineiros',
    'Lontras',
    'Pioneiros',
    'Corvos',
    'Cervos',
    'Marés',
    'Lobos',
    'Gigantes',
    'Fugitivos',
    'Panteras',
    'Cavaleiros',
    'Invasores',
    'Ursos',
    'Andarilhos',
    'Implacáveis',
    'Monarcas',
    'Imperadores',
    'Águias',
    'Titãs',
    'Aristocratas',
    'Perfeccionistas',
    'Executores',
    'Guardiões',
    'Defensores',
    'Fortões',
    'Mosqueteiros',
    'Espadachins',
    'Corsários',
    'Flibusteiros',
    'Bucaneiros',
    'Marinheiros',
    'Navegantes',
    'Navegadores',
    'Exploradores',
    'Aventureiros',
    'Demônios',
    'Tigres',
    'Touros',
    'Pumas',
    'Jaguares',
    'Leões',
  ],
  fr: [
    'Aviateurs',
    'Flammes',
    'Comètes',
    'Faucons',
    'Renards',
    'Mouettes',
    'Hérons',
    'Chats sauvages',
    'Mineurs',
    'Loutres',
    'Pionniers',
    'Corbeaux',
    'Cerfs',
    'Marées',
    'Loups',
    'Géants',
    'Fonceurs',
    'Panthères',
    'Cavaliers',
    'Pilleurs',
    'Ours',
    'Globe-trotteurs',
    'Foudroyeurs',
    'Monarques',
    'Empereurs',
    'Aigles',
    'Colosses',
    'Aristocrates',
    'Perfectionnistes',
    'Exécuteurs',
    'Gardiens',
    'Défenseurs',
    'Poids lourds',
    'Mousquetaires',
    'Bretteurs',
    'Corsaires',
    'Flibustiers',
    'Boucaniers',
    'Marins',
    'Navigants',
    'Navigateurs',
    'Explorateurs',
    'Aventuriers',
    'Démons',
    'Pumas',
    'Lions',
    'Tigres',
    'Taureaux',
    'Jaguars',
  ],
  de: [
    'Flieger',
    'Flammen',
    'Kometen',
    'Falken',
    'Füchse',
    'Möwen',
    'Reiher',
    'Luchse',
    'Bergleute',
    'Otter',
    'Pioniere',
    'Raben',
    'Hirsche',
    'Gezeiten',
    'Wölfe',
    'Riesen',
    'Ausweicher',
    'Panther',
    'Reiter',
    'Plünderer',
    'Bären',
    'Weltenbummler',
    'Schmetterer',
    'Monarchen',
    'Kaiser',
    'Adler',
    'Titanen',
    'Adlige',
    'Perfektionisten',
    'Vollstrecker',
    'Wächter',
    'Verteidiger',
    'Schwergewichte',
    'Musketiere',
    'Haudegen',
    'Korsaren',
    'Kaperfahrer',
    'Bukaniere',
    'Seeleute',
    'Seefahrer',
    'Navigatoren',
    'Entdecker',
    'Abenteurer',
    'Dämonen',
    'Tiger',
    'Löwen',
    'Stiere',
    'Pumas',
  ],
  it: [
    'Aviatori',
    'Fiamme',
    'Comete',
    'Falchi',
    'Volpi',
    'Gabbiani',
    'Aironi',
    'Linci',
    'Minatori',
    'Lontre',
    'Pionieri',
    'Corvi',
    'Cervi',
    'Maree',
    'Lupi',
    'Giganti',
    'Sfuggenti',
    'Pantere',
    'Cavalieri',
    'Predoni',
    'Orsi',
    'Giramondo',
    'Implacabili',
    'Sovrani',
    'Imperatori',
    'Aquile',
    'Titani',
    'Aristocratici',
    'Perfezionisti',
    'Giustizieri',
    'Guardiani',
    'Difensori',
    'Pesi massimi',
    'Moschettieri',
    'Spadaccini',
    'Corsari',
    'Filibustieri',
    'Bucanieri',
    'Marinai',
    'Gente di mare',
    'Navigatori',
    'Esploratori',
    'Avventurieri',
    'Demoni',
    'Tigri',
    'Leoni',
    'Tori',
    'Puma',
  ],
  fi: [
    'Lentäjät',
    'Roihut',
    'Komeetat',
    'Haukat',
    'Ketut',
    'Lokit',
    'Haikarat',
    'Ilvekset',
    'Kaivajat',
    'Saukot',
    'Pioneerit',
    'Korpit',
    'Hirvet',
    'Vuorovedet',
    'Sudet',
    'Jättiläiset',
    'Väistäjät',
    'Pantterit',
    'Ratsastajat',
    'Ryöstäjät',
    'Karhut',
    'Maailmankiertäjät',
    'Murskaajat',
    'Hallitsijat',
    'Keisarit',
    'Kotkat',
    'Titaanit',
    'Aateliset',
    'Täydelliset',
    'Toimeenpanijat',
    'Vartijat',
    'Puolustajat',
    'Raskassarjalaiset',
    'Muskettisoturit',
    'Miekkailijat',
    'Korsaarit',
    'Kaapparit',
    'Merirosvot',
    'Merenkävijät',
    'Merimiehet',
    'Navigaattorit',
    'Tutkimusmatkailijat',
    'Seikkailijat',
    'Demonit',
    'Pöllöt',
  ],
  'yue-HK': [...cantoneseClubNames, '飛虎', '海豚', '龍'],
  'yue-MO': [...cantoneseClubNames, '飛虎', '海豚', '龍'],
  ja: [
    '飛行士',
    '炎',
    '彗星',
    '隼',
    '狐',
    'カモメ',
    'サギ',
    '山猫',
    '鉱夫',
    'カワウソ',
    '開拓者',
    'ワタリガラス',
    '牡鹿',
    '潮流',
    '狼',
    '巨人',
    'かわし上手',
    '豹',
    '騎手',
    '侵略者',
    '熊',
    '世界旅行者',
    '猛者',
    '君主',
    '皇帝',
    '鷲',
    '巨神',
    '貴族',
    '完璧主義者',
    '執行者',
    '守護者',
    '防衛者',
    '重量級',
    '三銃士',
    '剣客',
    '海賊',
    '私掠船',
    '海賊団',
    '船乗り',
    '航海者',
    '航海士',
    '探検家',
    '冒険家',
    '悪魔',
    'Taka',
    'Washi',
    'Okami',
    'Tora',
    'Shishi',
    'Ushi',
    'Hayabusa',
    'Tsuru',
    'Kitsune',
    'Tanuki',
    'Karasu',
    'Kuma',
  ],
  ko: [
    // pihayngsa
    '비행사',
    // pulkkot
    '불꽃',
    // hyeyseng
    '혜성',
    // may
    '매',
    // yewu
    '여우',
    // kalmayki
    '갈매기',
    // waykali
    '왜가리',
    // salkwayngi
    '살쾡이',
    // kwangpu
    '광부',
    // swutal
    '수달',
    // kaychekca
    '개척자',
    // khunkkamakwi
    '큰까마귀',
    // swusasum
    '수사슴',
    // milmul
    '밀물',
    // nuktey
    '늑대',
    // kein
    '거인',
    // hoyphikkwun
    '회피꾼',
    // phyepem
    '표범',
    // kiswu
    '기수',
    // yakthalca
    '약탈자',
    // kom
    '곰',
    // seykeyyuhayngca
    '세계여행자',
    // mayngswu
    '맹수',
    // kwuncwu
    '군주',
    // hwangcey
    '황제',
    // tokswuli
    '독수리',
    // kesin
    '거신',
    // kwizok
    '귀족',
    // wanpyekcwuuyca
    '완벽주의자',
    // ciphaengca
    '집행자',
    // swuhoca
    '수호자',
    // swupiswu
    '수비수',
    // kepho
    '거포',
    // chongsa
    '총사',
    // kemkayk
    '검객',
    // haycek
    '해적',
    // salyaksey
    '사략선',
    // haycektan
    '해적단',
    // senwen
    '선원',
    // payssalam
    '뱃사람',
    // hanghaysa
    '항해사',
    // thamhemka
    '탐험가',
    // mohemka
    '모험가',
    // akma
    '악마',
    'Mae',
    'Doksuri',
    'Neukdae',
    'Horangi',
    'Saja',
    'Hwangso',
    'Cheongsolmo',
    'Hak',
    'Yeou',
    'Gom',
    'Kkachi',
    'Suri',
  ],
  vi: [
    'Phi công',
    'Ngọn lửa',
    'Sao chổi',
    'Chim ưng',
    'Cáo',
    'Mòng biển',
    'Diệc',
    'Linh miêu',
    'Thợ mỏ',
    'Rái cá',
    'Tiên phong',
    'Quạ',
    'Nai đực',
    'Thủy triều',
    'Sói',
    'Khổng lồ',
    'Lắt léo',
    'Báo đen',
    'Kỵ sĩ',
    'Kẻ cướp',
    'Gấu',
    'Lữ khách',
    'Mãnh thú',
    'Quân vương',
    'Hoàng đế',
    'Đại bàng',
    'Titan',
    'Quý tộc',
    'Cầu toàn',
    'Chấp pháp',
    'Hộ vệ',
    'Phòng thủ',
    'Hạng nặng',
    'Ngự lâm',
    'Kiếm khách',
    'Hải tặc',
    'Thủy quái',
    'Cướp biển',
    'Thủy thủ',
    'Dân biển',
    'Hoa tiêu',
    'Thám hiểm',
    'Phiêu lưu',
    'Ác quỷ',
  ],
  zh: [
    // fēi xíng yuán
    '飞行员',
    // liè yàn
    '烈焰',
    // huì xīng
    '彗星',
    // liè yīng
    '猎鹰',
    // hú lí
    '狐狸',
    // hǎi ōu
    '海鸥',
    // cāng lù
    '苍鹭',
    // shān māo
    '山猫',
    // kuàng gōng
    '矿工',
    // shuǐ tǎ
    '水獭',
    // xiān fēng
    '先锋',
    // dù yā
    '渡鸦',
    // xióng lù
    '雄鹿',
    // cháo xī
    '潮汐',
    // láng
    '狼',
    // jù rén
    '巨人',
    // shǎn bì zhě
    '闪避者',
    // hēi bào
    '黑豹',
    // qí shì
    '骑士',
    // lüè duó zhě
    '掠夺者',
    // xióng
    '熊',
    // huán qiú lǚ rén
    '环球旅人',
    // měng shì
    '猛士',
    // jūn zhǔ
    '君主',
    // huáng dì
    '皇帝',
    // xióng yīng
    '雄鹰',
    // tài tǎn
    '泰坦',
    // guì zú
    '贵族',
    // wán měi zhǔ yì zhě
    '完美主义者',
    // zhí xíng zhě
    '执行者',
    // shǒu hù zhě
    '守护者',
    // fáng wèi zhě
    '防卫者',
    // zhòng liàng jí
    '重量级',
    // huǒ qiāng shǒu
    '火枪手',
    // jiàn kè
    '剑客',
    // hǎi dào
    '海盗',
    // sī lüè zhě
    '私掠者',
    // lüè bǎo zhě
    '掠宝者',
    // shuǐ shǒu
    '水手',
    // hǎi yuán
    '海员',
    // háng hǎi jiā
    '航海家',
    // tàn xiǎn jiā
    '探险家',
    // mào xiǎn jiā
    '冒险家',
    // è mó
    '恶魔',
    'Ying',
    'Sun',
    'Lang',
    'Hu',
    'Shi',
    'Niu',
    'Bao',
    'He',
    'Hu Li',
    'Xiong',
    'Yan',
    'Long',
  ],
};

export function localizedClubNamesFor(locale: string): readonly string[] {
  const supportedLocale = generationLocales.find((candidate) => candidate === locale);
  return localizedClubNames[supportedLocale ?? 'en-US'];
}
