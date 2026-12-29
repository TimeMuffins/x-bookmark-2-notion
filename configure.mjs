import { readFileSync, writeFileSync } from 'node:fs';

// Only non-credential deployment settings belong in the generated files. Both are ignored by git.
const { WORKER_ORIGIN, NOTION_SOURCE_ID, D1_DATABASE_ID, PROMO_END } = process.env;
const uuid = /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
if (!/^https:\/\/x-bookmark-inbox\.[a-z0-9-]+\.workers\.dev$/.test(WORKER_ORIGIN || '')) {
  throw new Error('Set WORKER_ORIGIN to the production HTTPS origin without a trailing slash');
}
if (!uuid.test(NOTION_SOURCE_ID || '')) {
  throw new Error('Set NOTION_SOURCE_ID to the hyphenated data source UUID');
}
function fill(text, marker, value) {
  if (text.split(marker).length !== 2) throw new Error('Expected exactly one configuration placeholder for ' + marker);
  return text.replace(marker, () => value);
}
let code = readFileSync('worker.mjs', 'utf8');
code = fill(code, 'https://your-worker.your-subdomain.workers.dev', WORKER_ORIGIN);
code = fill(code, 'YOUR_NOTION_DATA_SOURCE_ID', NOTION_SOURCE_ID);

// Optional. Without it, the promoEnd date in worker.mjs applies.
if (PROMO_END) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(PROMO_END) || !Number.isFinite(Date.parse(PROMO_END))) {
    throw new Error('Set PROMO_END to a UTC time like 2030-01-31T00:00:00Z, or remove it');
  }
  const line = /^const promoEnd=.*$/gm;
  if (code.match(line)?.length !== 1) throw new Error('Expected exactly one promoEnd line');
  code = code.replace(line, () => "const promoEnd=Date.parse('" + PROMO_END + "');");
}

// A database ID committed to wrangler.jsonc is kept as it is.
let config = readFileSync('wrangler.jsonc', 'utf8');
if (config.includes('YOUR_D1_DATABASE_ID')) {
  if (!uuid.test(D1_DATABASE_ID || '')) throw new Error('Set D1_DATABASE_ID to the D1 database UUID');
  config = fill(config, 'YOUR_D1_DATABASE_ID', D1_DATABASE_ID);
}
writeFileSync('worker.local.mjs', code);
writeFileSync('wrangler.local.jsonc', config);
console.log('Prepared the Worker with verified deployment settings.');
console.log('Optional X features: ' + (PROMO_END ? 'on until ' + PROMO_END : 'using the promoEnd date in worker.mjs'));
