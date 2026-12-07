import { useState } from 'react';
import { TabBlock } from '#components/tab-block';
import { scoreCopy as copy } from '#copy/en/exhibition';
import type { ExhibitionSnapshot } from '#models/exhibition';
import type { BattingSide } from '#models/game-result';
import { TeamBoxTables } from './game-box-tables.tsx';
import { LineScore } from './line-score.tsx';
import '#styles/game-box-score.css';

interface BoxScoreProps {
  exhibition: Extract<ExhibitionSnapshot, { status: 'playing' | 'final' }>;
}

const sides = ['away', 'home'] as const;

export function BoxScore({ exhibition }: BoxScoreProps) {
  const { position } = exhibition;
  const live = exhibition.status === 'playing';
  const scores = live ? exhibition.boxScore : exhibition.result;
  const half = `${position.inning}-${position.batting}`;
  const [manual, setManual] = useState<{ half: string; side: BattingSide } | null>(null);
  const selected = manual?.half === half ? manual.side : position.batting;

  return (
    <section className="scorecard" aria-labelledby="box-score-title">
      <h2 id="box-score-title">{copy.boxScore}</h2>
      <LineScore teams={exhibition} score={live ? exhibition.lineScore : exhibition.result} position={live ? position : undefined} />
      <TabBlock label={copy.teamBoxScores} selected={selected} onSelect={(side) => setManual({ half, side })}
        tabs={sides.map((id) => ({
          id, label: exhibition[id].name,
          content: <TeamBoxTables team={exhibition[id]} score={scores[id]}
            activeBatter={live && position.batting === id ? position.batterId : undefined} />,
        }))} />
    </section>
  );
}
