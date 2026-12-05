'use strict';

// Creates the golf tables, loads the sample data, and creates the three demo login accounts.
//
//   npm run setup-db              first-time setup (stops if the tables already exist)
//   npm run setup-db -- --reset   DROP everything and start over with the sample data
//   npm run setup-db -- --empty   create the tables but skip the sample data
//   npm run setup-db -- --if-missing   do nothing (and succeed) if the tables already exist; used by
//                                      the hosted deployment so every restart is safe

const fs = require('fs');
const path = require('path');
const { Client } = require('pg');
const config = require('../server/config');
const { hashPassword, passwordProblem } = require('../server/security');

const args = new Set(process.argv.slice(2));
const sql = (name) => fs.readFileSync(path.join(__dirname, '..', 'db', name), 'utf8');

const ACCOUNTS = [
  { username: 'admin', role: 'admin', password: process.env.ADMIN_PASSWORD || 'Admin#Golf2026' },
  { username: 'staff', role: 'staff', password: process.env.STAFF_PASSWORD || 'Staff#Golf2026' },
  { username: 'viewer', role: 'viewer', password: process.env.VIEWER_PASSWORD || 'Viewer#Golf2026' },
];

async function main() {
  for (const a of ACCOUNTS) {
    const problem = passwordProblem(a.password);
    if (problem) throw new Error(`The ${a.username} password is not acceptable: ${problem}`);
  }

  const client = new Client(config.db);
  await client.connect();
  try {
    const existing = await client.query("SELECT to_regclass('public.player') AS t");
    if (existing.rows[0].t && !args.has('--reset') && args.has('--if-missing')) {
      console.log('The golf tables already exist; nothing to do.');
      return;
    }
    if (existing.rows[0].t && !args.has('--reset')) {
      console.error('The golf tables already exist in this database. Nothing was changed.');
      console.error('To wipe them and start over, run:  npm run setup-db -- --reset');
      process.exitCode = 1;
      return;
    }

    console.log('Creating tables (db/schema.sql)...');
    await client.query(sql('schema.sql'));

    if (args.has('--empty')) {
      console.log('Skipping sample data (--empty).');
    } else {
      console.log('Loading sample data (db/populate.sql)...');
      await client.query(sql('populate.sql'));
    }

    console.log('Creating login accounts (db/auth.sql)...');
    await client.query(sql('auth.sql'));
    console.log('Creating file attachments table (db/files.sql)...');
    await client.query(sql('files.sql'));
    for (const a of ACCOUNTS) {
      const hash = await hashPassword(a.password);
      await client.query(
        `INSERT INTO appuser (username, passwordhash, role) VALUES ($1, $2, $3)
         ON CONFLICT (username) DO UPDATE SET passwordhash = EXCLUDED.passwordhash, role = EXCLUDED.role,
                                              failedlogins = 0, lockeduntil = NULL`,
        [a.username, hash, a.role],
      );
    }

    console.log('\nDone. You can log in with:');
    for (const a of ACCOUNTS) {
      // A password you chose yourself is never printed (logs can be shared); the built-in demo ones are.
      const chosen = Boolean(process.env[`${a.username.toUpperCase()}_PASSWORD`]);
      console.log(`  ${a.username.padEnd(7)} / ${chosen ? '(the password you set in .env)' : a.password}   (${a.role})`);
    }
    console.log('\nThese are demo accounts. Change the passwords before putting the app anywhere public.');
  } finally {
    await client.end();
  }
}

main().catch((err) => {
  console.error('Setup failed:', err.message);
  process.exit(1);
});
