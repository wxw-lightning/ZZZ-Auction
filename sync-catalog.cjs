'use strict';

const { readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');

const source = readFileSync(join(__dirname, 'catalog.json'), 'utf8').trim();
const catalog = JSON.parse(source);
if (!Array.isArray(catalog) || catalog.length === 0) {
  throw new Error('catalog.json must contain a nonempty array of items.');
}

// A classic script loads in the browser when index.html is opened from disk.
writeFileSync(join(__dirname, 'catalog-data.js'),
  `// Generated from catalog.json by sync-catalog.cjs.\nglobalThis.AUCTION_CATALOG = ${source};\n`,
  'utf8');
