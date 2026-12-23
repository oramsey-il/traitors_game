export async function register() {
  if (process.env.NEXT_RUNTIME !== 'nodejs') return;
  const { getDbHandle } = await import('@traitors/db');
  const { startTickWorker, devToolsEnabled } = await import('@traitors/server');
  const db = await getDbHandle();
  console.log(`[db] ready (${db.kind})`);
  await startTickWorker({ bots: devToolsEnabled() });
}
