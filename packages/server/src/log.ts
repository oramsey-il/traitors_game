/**
 * Structured logging (section 16, observability). One JSON object per line in
 * production, so Railway's log search can filter by level, game or event; plain
 * text locally. Never pass secret payloads (roles, votes, picks) as fields.
 */
type Fields = Record<string, string | number | boolean | null | undefined>;

const json = process.env.NODE_ENV === 'production' && process.env.LOG_FORMAT !== 'text';

function write(level: 'info' | 'warn' | 'error', msg: string, fields?: Fields) {
  const out = level === 'error' ? console.error : level === 'warn' ? console.warn : console.log;
  if (json) out(JSON.stringify({ time: new Date().toISOString(), level, msg, ...fields }));
  else out(`[${level}] ${msg}${fields ? ' ' + Object.entries(fields).map(([k, v]) => `${k}=${v}`).join(' ') : ''}`);
}

export const log = {
  info: (msg: string, fields?: Fields) => write('info', msg, fields),
  warn: (msg: string, fields?: Fields) => write('warn', msg, fields),
  error: (msg: string, fields?: Fields) => write('error', msg, fields),
};

export const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Liveness of the tick worker, for /healthz. */
const g = globalThis as unknown as { __traitorsLastTick?: number };
export const markTick = () => {
  g.__traitorsLastTick = Date.now();
};
export const lastTickAt = () => g.__traitorsLastTick ?? null;
