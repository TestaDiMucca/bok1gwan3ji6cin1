import { clubNicknameAdjectives } from '#data/generation/name-pools';
import type { Random } from '#helpers/random';
import { pick } from '#helpers/generation/selection';

export function clubNicknameWithAdjective(nickname: string, random: Random): string {
  if (random() >= 0.1) return nickname;
  return `${pick(clubNicknameAdjectives, random)} ${nickname}`;
}
