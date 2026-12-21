import { lapsingTuning } from '#data/differentiation/lapsing-tuning';
import { doldrumsTuning } from '#data/differentiation/doldrums-tuning';
import { standardV23 } from './standard-v23.ts';
import type { SimulationTuning } from '#simulation/models/tuning';

export const standardV24 = {
  ...standardV23,
  v3: {
    ...standardV23.v3,
    doldrums: doldrumsTuning,
    lapsing: lapsingTuning,
    incidents: { ...standardV23.v3.incidents, lapsingReturnChance: lapsingTuning.pickoffReturn },
    wallPhysics: true,
    boundary: {
      // Rare wall deflections that leave the field or lodge in the fence.
      bouncedOut: 0.001,
      lodged: 0.0005,
      // A spectator rarely reaches a catchable ball from the stands.
      spectatorReachChance: 0.002,
      spectatorReachFeet: 2,
    },
    homePlateTiming: true,
    homePlateBlock: {
      // Illegal blocks are rare even on close plays at home.
      chance: 0.001,
      // Limit a modeled block to the last part of the throw.
      windowMs: 180,
    },
    // Catcher interference is rare even among swings.
    catcherInterferenceChance: 0.0003,
    obstruction: {
      // Blocking a runner without a play is rare.
      chance: 0.0008,
      // Maximum distance from the base for a modeled block.
      radius: 0.16,
    },
    runnerInterference: {
      // Intentional hindrance on a close force throw is rare.
      chance: 0.0005,
      // Restrict the modeled action to a close race at second.
      windowMs: 400,
    },
    defensiveAlignment: true,
    coordinatedTactics: {
      // Hit-and-run is uncommon with a lone runner on first.
      hitAndRunChance: 0.012,
      // Safety squeezes are uncommon even in close games.
      safetySqueezeChance: 0.025,
      // The defense often takes the sure out at first.
      squeezeHomeChallenge: 0.45,
      // The runner breaks on delivery, ahead of an ordinary contact read.
      runnerLeadMs: 180,
      homeSteal: {
        // Straight steals of home are exceptionally rare with the bases otherwise empty.
        attempt: 0.001,
        // Neutral time remaining at pitch reception and catcher tag time, in seconds.
        runnerSeconds: 0.32,
        tagSeconds: 0.17,
        // A suicide squeeze commits the runner before contact.
        suicideChance: 0.003,
      },
    },
    buntStrategy: {
      // A visible show is uncommon and can still end in a bunt.
      showChance: 0.025,
      // Fast, low-power hitters can bunt for a hit even with the bases empty.
      buntHitChance: 0.035,
      // Recognition can turn a show into a take or a swing.
      pullbackChance: 0.65,
      // A late show gives the corners little time to move.
      showLeadMs: 650,
      showReactionMs: 250,
    },
    fieldingEvidence: true,
    foulRules: {
      // Start with a small share of non-bunt foul contacts caught directly by the catcher.
      tipChance: 0.015,
      // Two-strike bunts are much less common and carry a strikeout risk.
      twoStrikeBuntScale: 0.08,
    },
  },
} satisfies SimulationTuning;
