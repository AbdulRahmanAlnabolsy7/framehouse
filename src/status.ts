import { openStore } from './db.ts';
import { trackingCode } from './server.ts';
const [next, raw] = process.argv.slice(2);
if ((next !== 'shipped' && next !== 'delivered') || !raw || !trackingCode.test(raw)) {
  console.error('Usage: npm run ship -- <tracking-code> (or npm run deliver)');
  process.exit(1);
}
const store = openStore(process.env.FRAMEHOUSE_DB ?? 'data/framehouse.sqlite');
try { console.log(JSON.stringify(store.advance(raw.toLowerCase(), next), null, 2)); }
catch (error) { console.error(error instanceof Error ? error.message : error); process.exitCode = 1; }
finally { store.close(); }
