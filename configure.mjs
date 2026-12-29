import { readFileSync, writeFileSync } from 'node:fs';

// Only non-credential deployment identifiers belong in the bundle.
const { WORKER_ORIGIN, NOTION_SOURCE_ID } = process.env;
if (!/^https:\/\/x-bookmark-inbox\.[a-z0-9-]+\.workers\.dev$/.test(WORKER_ORIGIN || '')) {
  throw new Error('Set WORKER_ORIGIN to the production HTTPS origin without a trailing slash');
}
if (!/^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(NOTION_SOURCE_ID || '')) {
  throw new Error('Set NOTION_SOURCE_ID to the hyphenated data source UUID');
}
let code = readFileSync('worker.mjs', 'utf8');
for (const [marker, value] of [
  ['https://your-worker.your-subdomain.workers.dev', WORKER_ORIGIN],
  ['YOUR_NOTION_DATA_SOURCE_ID', NOTION_SOURCE_ID],
]) {
  if (code.split(marker).length !== 2) throw new Error('Expected exactly one configuration placeholder for ' + marker);
  code = code.replace(marker, value);
}
writeFileSync('worker.local.mjs', code);
console.log('Prepared the Worker with verified deployment identifiers.');
