/**
 * scripts/save-tidb-url.js
 *
 * Asks for the TiDB Cloud password (hidden), checks that it works, creates the
 * app database, and saves DATABASE_URL to an env file. Never prints the password.
 *
 * Usage: node scripts/save-tidb-url.js <host> <user> <database> <path to .env.local>
 */
const fs = require('fs');
const mysql = require('mysql2/promise');
const askHidden = require('./ask-hidden');

const [host, user, database, envFile] = process.argv.slice(2);
if (!envFile || !/^\w+$/.test(database)) {
  console.error('Usage: node scripts/save-tidb-url.js <host> <user> <database> <env file>');
  process.exit(1);
}

(async () => {
  const password = await askHidden('Paste the TiDB password, then press Enter (it stays hidden): ');
  if (!password) throw new Error('no password was entered');
  const ssl = { minVersion: 'TLSv1.2', rejectUnauthorized: true, verifyIdentity: true };

  const connection = await mysql.createConnection({ host, port: 4000, user, password, ssl });
  await connection.query(`CREATE DATABASE IF NOT EXISTS \`${database}\``);
  await connection.end();

  const url =
    `mysql://${encodeURIComponent(user)}:${encodeURIComponent(password)}@${host}:4000/${database}` +
    `?ssl=${encodeURIComponent(JSON.stringify(ssl))}`;

  // Keep the previous URL as a comment so it can still be looked up.
  const lines = fs.readFileSync(envFile, 'utf-8').split('\n')
    .map((line) => (line.startsWith('DATABASE_URL=') ? `# previous ${line}` : line));
  fs.writeFileSync(envFile, `${lines.join('\n').trimEnd()}\nDATABASE_URL="${url}"\n`);

  console.log(`✅ Connected. Database "${database}" is ready and DATABASE_URL is saved.`);
})().catch((error) => {
  console.error('❌ Not saved:', error.message);
  process.exit(1);
});
