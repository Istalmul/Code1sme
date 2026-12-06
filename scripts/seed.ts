/**
 * Inserts (or refreshes) the example shop bot.
 *   npm run seed           -> local D1 used by `npm run dev`
 *   npm run seed:remote    -> your deployed D1 database
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseFlow } from '../src/flow/schema.js';

const NAME = 'Sunny Corner Shop';
const remote = process.argv.includes('--remote');
const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const flowJson = fs.readFileSync(path.join(root, 'examples', 'shop-bot.json'), 'utf8');

const res = parseFlow(flowJson);
if (!res.ok) {
  console.error('Example flow is invalid:\n' + res.errors.join('\n'));
  process.exit(1);
}

const q = (s: string) => `'${s.replace(/'/g, "''")}'`;
const ts = q(new Date().toISOString());
const sql = `
UPDATE bots SET flow_json = ${q(flowJson)}, updated_at = ${ts} WHERE name = ${q(NAME)};
INSERT INTO bots (name, flow_json, is_active, phone_number_id, access_token, created_at, updated_at)
  SELECT ${q(NAME)}, ${q(flowJson)}, 1, NULL, NULL, ${ts}, ${ts}
  WHERE NOT EXISTS (SELECT 1 FROM bots WHERE name = ${q(NAME)});
`;

const tmp = path.join(root, '.wrangler', 'seed.sql');
fs.mkdirSync(path.dirname(tmp), { recursive: true });
fs.writeFileSync(tmp, sql);

const target = remote ? '--remote' : '--local';
const wrangler = (args: string[]) =>
  execFileSync('npx', ['wrangler', ...args], { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' });

wrangler(['d1', 'migrations', 'apply', 'DB', target]);
wrangler(['d1', 'execute', 'DB', target, `--file=${tmp}`]);
fs.rmSync(tmp);
console.log(`Seeded "${NAME}" into the ${remote ? 'remote' : 'local'} database.`);
