'use strict';

// Adds the application tables (login accounts and file attachments) to a database that already
// has the golf tables, WITHOUT touching or reloading any of your data. Safe to run repeatedly.
//
//   npm run migrate

const fs = require('fs');
const path = require('path');
const { Client } = require('pg');
const config = require('../server/config');

const sql = (name) => fs.readFileSync(path.join(__dirname, '..', 'db', name), 'utf8');

async function main() {
  const client = new Client(config.db);
  await client.connect();
  try {
    const existing = await client.query("SELECT to_regclass('public.round') AS t");
    if (!existing.rows[0].t) {
      console.error('The golf tables do not exist yet. Run  npm run setup-db  first.');
      process.exitCode = 1;
      return;
    }
    for (const file of ['auth.sql', 'files.sql']) {
      await client.query(sql(file));
      console.log(`Applied db/${file}`);
    }
    console.log('Done. Your existing data was not changed.');
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error('Migration failed:', err.message);
  process.exit(1);
});
