import anyAscii from 'any-ascii';
import type { ExhibitionSnapshot, ExhibitionTeam, Player } from '#models/exhibition';

const romanizable =
  /[\p{Script=Han}\p{Script=Hangul}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Cyrillic}]/u;
const romanizableRuns =
  /[\p{Script=Han}\p{Script=Hangul}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Cyrillic}]+/gu;
const conventionalSurnames = new Map(
  Object.entries({
    김: 'Kim',
    이: 'Lee',
    박: 'Park',
    최: 'Choi',
    정: 'Jung',
    강: 'Kang',
    조: 'Cho',
    윤: 'Yoon',
    임: 'Lim',
    신: 'Shin',
    佐藤: 'Sato',
    鈴木: 'Suzuki',
    高橋: 'Takahashi',
    田中: 'Tanaka',
    伊藤: 'Ito',
    渡辺: 'Watanabe',
    山本: 'Yamamoto',
    中村: 'Nakamura',
    小林: 'Kobayashi',
    加藤: 'Kato',
    山田: 'Yamada',
    吉田: 'Yoshida',
    佐々木: 'Sasaki',
  }),
);

function latinScript(name: string): string {
  return name.replace(romanizableRuns, (part) => {
    const spelling = anyAscii(part);
    return spelling.charAt(0).toUpperCase() + spelling.slice(1).toLowerCase();
  });
}

// Keep the original saved spelling and use this projection only for spectator reads.
export function displayPlayerName<T extends Pick<Player, 'name' | 'firstName' | 'lastName'>>(
  player: T,
): T {
  if (
    !romanizable.test(player.name) &&
    !romanizable.test(player.firstName ?? '') &&
    !romanizable.test(player.lastName ?? '')
  )
    return player;
  const firstName = player.firstName ? latinScript(player.firstName) : player.firstName;
  const lastName = player.lastName
    ? (conventionalSurnames.get(player.lastName) ?? latinScript(player.lastName))
    : player.lastName;
  const familyFirst = player.name === `${player.lastName} ${player.firstName}`;
  const name =
    firstName && lastName
      ? familyFirst
        ? `${lastName} ${firstName}`
        : `${firstName} ${lastName}`
      : latinScript(player.name);
  return { ...player, name, firstName, lastName };
}

export function displaySnapshotNames(snapshot: ExhibitionSnapshot): ExhibitionSnapshot {
  return {
    ...snapshot,
    away: displayTeamNames(snapshot.away),
    home: displayTeamNames(snapshot.home),
  };
}

function displayTeamNames(team: ExhibitionTeam): ExhibitionTeam {
  return {
    ...team,
    startingPitcher: displayPlayerName(team.startingPitcher),
    lineup: team.lineup.map(displayPlayerName),
    ...(team.available && {
      available: {
        bench: team.available.bench.map(displayPlayerName),
        relief: team.available.relief.map(displayPlayerName),
      },
    }),
  };
}
