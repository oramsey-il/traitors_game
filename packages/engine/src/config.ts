import { z } from 'zod';

export const STEP_KINDS = [
  'INTRO',
  'RULES',
  'ROLE_REVEAL',
  'MORNING',
  'MINIGAME',
  'ROUNDTABLE',
  'NIGHT',
  'ENDGAME_DECISION',
  'FINALE',
] as const;
export const StepKindSchema = z.enum(STEP_KINDS);

export const StepSpecSchema = z.object({
  kind: StepKindSchema,
  day: z.number().int().min(1),
  round: z.number().int().min(1).optional(),
  config: z.record(z.string(), z.unknown()).optional(),
  window: z.object({ opensAt: z.string().optional(), closesAt: z.string().optional() }).optional(),
});
export type StepSpec = z.infer<typeof StepSpecSchema>;

const hhmm = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'HH:MM');

const ScheduleTemplate = z.object({
  morning: hhmm.default('09:00'),
  gameOpens: hhmm.default('10:00'),
  gameCloses: hhmm.default('18:00'),
  roundtableOpens: hhmm.default('20:00'),
  roundtableCloses: hhmm.default('21:30'),
  nightOpens: hhmm.default('21:30'),
  nightCloses: hhmm.default('08:30'),
  endgameCloses: hhmm.default('22:30'),
});

export const RELATIVE_DEFAULTS = {
  INTRO: 3,
  RULES: 3,
  ROLE_REVEAL: 5,
  MINIGAME: 15,
  ROUNDTABLE: 15,
  NIGHT: 8,
  MORNING: 3,
  ENDGAME_DECISION: 5,
} as const;

export const ScheduleConfig = z.object({
  timezone: z.string().default('Europe/London'),
  /**
   * player_paced: the players set the pace. Briefings, discussion, voting and the step after
   * each result wait until everyone is ready; only missions and the night run on a clock.
   */
  mode: z.enum(['host_driven', 'scheduled', 'relative', 'player_paced']).default('host_driven'),
  startDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
  template: ScheduleTemplate.prefault({}),
  perDay: z.record(z.string(), ScheduleTemplate.partial()).default({}),
  relative: z
    .object({
      durations: z
        .object({
          INTRO: z.number().positive().default(RELATIVE_DEFAULTS.INTRO),
          RULES: z.number().positive().default(RELATIVE_DEFAULTS.RULES),
          ROLE_REVEAL: z.number().positive().default(RELATIVE_DEFAULTS.ROLE_REVEAL),
          MINIGAME: z.number().positive().default(RELATIVE_DEFAULTS.MINIGAME),
          ROUNDTABLE: z.number().positive().default(RELATIVE_DEFAULTS.ROUNDTABLE),
          NIGHT: z.number().positive().default(RELATIVE_DEFAULTS.NIGHT),
          MORNING: z.number().positive().default(RELATIVE_DEFAULTS.MORNING),
          ENDGAME_DECISION: z.number().positive().default(RELATIVE_DEFAULTS.ENDGAME_DECISION),
        })
        .prefault({}),
    })
    .prefault({}),
  revoteMinutes: z.number().positive().default(10),
});
export type ScheduleConfigT = z.infer<typeof ScheduleConfig>;

export const ChatConfig = z.object({
  dmsEnabled: z.literal(false).default(false),
  lockPublicDuring: z.array(StepKindSchema).default(['NIGHT']),
});

export const GameConfig = z.object({
  name: z.string().trim().min(1).max(60),
  theme: z.enum(['castle', 'noir', 'neon']).default('castle'),

  players: z
    .object({
      min: z.number().int().min(5).default(5),
      max: z.number().int().max(20).default(20),
      target: z.number().int().min(5).max(20).default(9),
    })
    .prefault({}),

  days: z.number().int().min(1).max(14).default(4),
  nightOnDay1: z.boolean().default(false),

  singleDay: z
    .object({
      rounds: z.union([z.literal('auto'), z.number().int().min(1).max(4)]).default('auto'),
      openingMiniGames: z.number().int().min(1).max(2).default(1),
      /** Before each mission the host runs an in-person trial; its winner is told the mission and picks their own team. */
      captains: z.boolean().default(false),
      /** This night (1 = the first) runs through dinner: no clock, the host resumes the game when dinner is over. */
      dinnerNight: z.number().int().min(1).max(4).nullable().default(null),
      /**
       * A knock at the door: as the dinner night opens, eliminated players come back (at most two) so that
       * four can reach the endgame. Their roles are dealt again in secret.
       */
      returns: z.boolean().default(false),
    })
    .prefault({}),

  traitors: z
    .object({ count: z.union([z.literal('auto'), z.number().int().min(1)]).default('auto') })
    .prefault({}),

  voting: z
    .object({
      revealRoleOnBanish: z.boolean().default(true),
      revealRoleOnMurder: z.boolean().default(false),
      allowAbstain: z.boolean().default(false),
      autoCloseWhenAllVoted: z.boolean().default(true),
      tieBreak: z
        .object({
          revotes: z.number().int().min(0).max(3).default(1),
          final: z.literal('random').default('random'),
        })
        .prefault({}),
      revealPacingMs: z.number().int().min(0).max(20_000).default(2500),
    })
    .prefault({}),

  night: z
    .object({
      murderConsensus: z.literal('unanimous').default('unanimous'),
      noConsensusOutcome: z.literal('no_murder').default('no_murder'),
    })
    .prefault({}),

  recruitment: z
    .object({
      /**
       * last_traitor: when a banishment before the endgame leaves one traitor, that night they must
       * recruit instead of murdering (an ultimatum: join or be murdered). The older scheduled modes
       * are kept only so games created before this change still run.
       */
      mode: z.enum(['off', 'last_traitor', 'after_murder', 'instead_of_murder']).default('last_traitor'),
      nightDays: z.union([z.literal('auto'), z.array(z.number().int())]).default('auto'),
      onDecline: z.enum(['none', 'murder_target']).default('none'),
      offerTimeoutMinutes: z.number().int().min(1).default(600),
    })
    .prefault({}),

  endgame: z
    .object({
      maxExtraLoops: z.number().int().min(0).default(3),
      onAllTraitorsEliminated: z.enum(['end', 'continue_games_only']).default('end'),
      parityWin: z.boolean().default(false),
    })
    .prefault({}),

  ghosts: z
    .object({
      canVote: z.literal(false).default(false),
      traitorGhostsSabotage: z.boolean().default(false),
    })
    .prefault({}),

  /** What winning matters for (replaces the old coin pot). */
  advantages: z
    .object({
      /** The winning team of each mission: one random living member gets a secret shield against the next murder. */
      shields: z.boolean().default(true),
      /** Everyone gets 1–2 secret missions the game checks; success earns a clue (faithful) or shield intel (traitors). */
      secretMissions: z.boolean().default(true),
      /** After the 3rd mission the winning team names three players; that night only they can be murdered, and no shields count. */
      shortlist: z.boolean().default(true),
    })
    .prefault({}),

  /** Launch pages before every mission and round table: rules and scene, and everyone taps Ready. */
  briefings: z.boolean().default(true),
  /** Staged flow: discussion before voting, banished players reveal their own role, mornings arrive one by one. */
  theatre: z.boolean().default(true),

  chat: ChatConfig.prefault({}),
  schedule: ScheduleConfig.prefault({}),
  miniGames: z
    .object({
      pool: z.array(z.string()).default(['vault', 'quiz_relay', 'atlas_relay', 'history_relay', 'rare_finds', 'timeline', 'year_guess']),
      /** Draw missions at random from the pool when the game starts, for replayability. */
      shuffle: z.boolean().default(true),
      teamSize: z
        .object({ target: z.number().int().min(1).default(3), min: z.number().int().min(1).default(2) })
        .prefault({}),
      traitorPlacement: z.enum(['spread', 'random', 'together']).default('spread'),
    })
    .prefault({}),

  planOverrides: z.record(z.string(), z.array(StepSpecSchema)).optional(),
  rehearsal: z
    .object({ enabled: z.boolean().default(false), speed: z.number().min(1).max(600).default(1) })
    .prefault({}),
});
export type GameConfigT = z.infer<typeof GameConfig>;
export type GameConfigInput = z.input<typeof GameConfig>;

type Loose = Record<string, unknown>;
const isObj = (v: unknown): v is Loose => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * Parse raw config, applying the format-dependent defaults the schema cannot
 * express (1-day games default to relative scheduling and 10 minute offers).
 */
export function parseConfig(raw: unknown): GameConfigT {
  const input: Loose = isObj(raw) ? structuredClone(raw) : {};
  if (input.days === 1) {
    const schedule: Loose = isObj(input.schedule) ? input.schedule : {};
    if (schedule.mode === undefined) schedule.mode = 'relative';
    if (schedule.revoteMinutes === undefined) schedule.revoteMinutes = 5;
    input.schedule = schedule;
    const recruitment: Loose = isObj(input.recruitment) ? input.recruitment : {};
    if (recruitment.offerTimeoutMinutes === undefined) recruitment.offerTimeoutMinutes = 10;
    input.recruitment = recruitment;
  }
  return GameConfig.parse(input);
}

export function deriveTraitorCount(n: number): number {
  return Math.max(1, Math.round(n / 4.5));
}

export function maxTraitors(n: number): number {
  return Math.floor((n - 1) / 2);
}

export function traitorCountFor(config: GameConfigT, n: number): number {
  return config.traitors.count === 'auto' ? deriveTraitorCount(n) : config.traitors.count;
}

// ---------------------------------------------------------------------------
// Presets (section 4.7)
// ---------------------------------------------------------------------------

export const PRESETS: Record<string, { label: string; description: string; config: GameConfigInput }> = {
  quick_evening: {
    label: 'Quick evening',
    description: '9 players, 1 day, about 2 hours. Best for rehearsals and casual nights.',
    config: { name: 'Quick evening', days: 1, players: { target: 9 }, schedule: { mode: 'relative' } },
  },
  weekend: {
    label: 'Weekend',
    description: '9 players, 3 days, remote, one round per day.',
    config: { name: 'Weekend', days: 3, players: { target: 9 }, schedule: { mode: 'host_driven' } },
  },
  nye: {
    label: 'NYE',
    description: 'One evening in person: a captain trial before each of 3 missions, 3 round tables, and night 2 runs through dinner.',
    config: {
      name: 'NYE Traitors',
      days: 1,
      players: { target: 9 },
      singleDay: { rounds: 2, openingMiniGames: 1, captains: true, dinnerNight: 2, returns: true },
      schedule: { mode: 'relative' },
    },
  },
  long_haul: {
    label: 'Long haul',
    description: '14 players, 7 days, scheduled. Consider plan overrides to avoid too few survivors.',
    config: { name: 'Long haul', days: 7, players: { target: 14 }, schedule: { mode: 'scheduled' } },
  },
};
