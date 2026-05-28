// Starts a local embedded Postgres (no Docker/brew needed) and keeps it running.
// Data persists in backend/.pgdata. Stop with Ctrl-C.
const path = require('path');
const fs = require('fs');
const Mod = require('embedded-postgres');
const EmbeddedPostgres = Mod.default || Mod;

const DATA_DIR = path.join(__dirname, '..', '.pgdata');
const PORT = Number(process.env.PGPORT || 5432);
const READY = path.join(__dirname, '..', '.pg-ready');

async function main() {
  const pg = new EmbeddedPostgres({
    databaseDir: DATA_DIR,
    user: 'postgres',
    password: 'postgres',
    port: PORT,
    persistent: true,
  });

  if (!fs.existsSync(DATA_DIR)) {
    console.log('[pg] initialising data dir...');
    await pg.initialise();
  }
  console.log('[pg] starting on port', PORT);
  await pg.start();
  try {
    await pg.createDatabase('osrev');
    console.log('[pg] created database "osrev"');
  } catch (e) {
    console.log('[pg] database "osrev" already exists');
  }
  fs.writeFileSync(READY, String(Date.now()));
  console.log('[pg] READY postgresql://postgres:postgres@localhost:' + PORT + '/osrev');

  const shutdown = async () => {
    console.log('\n[pg] stopping...');
    try { fs.unlinkSync(READY); } catch {}
    try { await pg.stop(); } catch {}
    process.exit(0);
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
  // keep alive
  setInterval(() => {}, 1 << 30);
}

main().catch((e) => { console.error('[pg] failed', e); process.exit(1); });
