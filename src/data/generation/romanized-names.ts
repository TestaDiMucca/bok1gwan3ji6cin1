import type { PersonalNamePools } from '#helpers/generation/names';

export const romanizedNames = {
  chinese: {
    firstNames: ['Bo', 'Cheng', 'Haoyu', 'Hao', 'Jian', 'Jun', 'Lei', 'Liang', 'Ming', 'Peng', 'Shuo', 'Wei',
      'Wenbo', 'Xiaoyu', 'Yang', 'Yifan', 'Yu', 'Yuchen', 'Yun', 'Zhihao'],
    lastNames: ['Cai', 'Chen', 'Deng', 'Gao', 'Guo', 'He', 'Huang', 'Jiang', 'Li', 'Lin',
      'Liu', 'Luo', 'Ma', 'Wang', 'Wu', 'Xu', 'Yang', 'Zhang', 'Zhao', 'Zhou'],
  },
  japanese: {
    firstNames: ['Akira', 'Daichi', 'Haruto', 'Hayato', 'Hikaru', 'Hiroshi', 'Itsuki', 'Kaito', 'Kenji', 'Kenta',
      'Naoki', 'Ren', 'Ryota', 'Shota', 'Sota', 'Takahiro', 'Taro', 'Yuki', 'Yuma', 'Yusuke'],
    lastNames: ['Abe', 'Aoki', 'Endo', 'Fujita', 'Hayashi', 'Ito', 'Kato', 'Kobayashi', 'Mori', 'Nakamura',
      'Sasaki', 'Sato', 'Shimizu', 'Suzuki', 'Takahashi', 'Tanaka', 'Watanabe', 'Yamada', 'Yamamoto', 'Yoshida'],
  },
  korean: {
    firstNames: ['Daehyun', 'Dohyun', 'Hyunwoo', 'Jaehyun', 'Jae-min', 'Ji-ho', 'Ji-hun', 'Jinwoo', 'Jun-ho', 'Jun-seo',
      'Min-jun', 'Min-seok', 'Seung-ho', 'Seunghyun', 'Siwoo', 'Sung-min', 'Tae-hyun', 'Woojin', 'Ye-jun', 'Young-ho'],
    lastNames: ['Ahn', 'Baek', 'Cho', 'Choi', 'Han', 'Hong', 'Hwang', 'Jang', 'Jeon', 'Jung',
      'Kang', 'Kim', 'Kwon', 'Lee', 'Lim', 'Oh', 'Park', 'Seo', 'Shin', 'Yoon'],
  },
} satisfies Record<string, PersonalNamePools>;
