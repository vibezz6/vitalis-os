#!/usr/bin/env node

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIGRATIONS_DIR = path.join(ROOT, 'supabase', 'migrations');
const WAVE8_PREFIX = '20261230000010';
const PREFIX_RE = /^(\d{14})_/;
const CREATE_TABLE_RE =
  /create\s+table\s+(?:if\s+not\s+exists\s+)?(?:public\.)?("?[a-zA-Z_][a-zA-Z0-9_]*"?)/gi;
const DESTRUCTIVE_RE = /\b(drop\s+table|drop\s+column|delete\s+from)\b/gi;

function stripSqlComments(sql) {
  let out = '';
  let i = 0;
  let inSingle = false;
  let inDouble = false;
  let inLineComment = false;
  let inBlockComment = false;

  while (i < sql.length) {
    const char = sql[i];
    const next = sql[i + 1];

    if (inLineComment) {
      if (char === '\n') {
        inLineComment = false;
        out += char;
      }
      i += 1;
      continue;
    }

    if (inBlockComment) {
      if (char === '*' && next === '/') {
        inBlockComment = false;
        i += 2;
        continue;
      }
      if (char === '\n') out += char;
      i += 1;
      continue;
    }

    if (!inSingle && !inDouble && char === '-' && next === '-') {
      inLineComment = true;
      i += 2;
      continue;
    }

    if (!inSingle && !inDouble && char === '/' && next === '*') {
      inBlockComment = true;
      i += 2;
      continue;
    }

    if (!inDouble && char === "'" && sql[i - 1] !== '\\') {
      inSingle = !inSingle;
      out += char;
      i += 1;
      continue;
    }

    if (!inSingle && char === '"') {
      inDouble = !inDouble;
      out += char;
      i += 1;
      continue;
    }

    out += char;
    i += 1;
  }

  return out;
}

function unquoteIdent(name) {
  return name.replaceAll('"', '').toLowerCase();
}

function fail(errors) {
  for (const error of errors) {
    console.error(`✖ ${error}`);
  }
  process.exit(1);
}

function main() {
  if (!fs.existsSync(MIGRATIONS_DIR)) {
    fail([`Missing migrations directory: ${MIGRATIONS_DIR}`]);
  }

  const files = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((name) => name.endsWith('.sql'))
    .sort((a, b) => a.localeCompare(b));

  const errors = [];
  if (files.length === 0) {
    fail(['No SQL migrations found in supabase/migrations']);
  }

  const prefixes = new Map();
  let previousPrefix = '';

  for (const file of files) {
    const match = PREFIX_RE.exec(file);
    if (!match) {
      errors.push(`${file} is missing a 14-digit chronological prefix`);
      continue;
    }

    const prefix = match[1];
    if (prefixes.has(prefix)) {
      errors.push(`Duplicate migration prefix ${prefix} in ${prefixes.get(prefix)} and ${file}`);
    } else {
      prefixes.set(prefix, file);
    }

    if (previousPrefix && prefix <= previousPrefix) {
      errors.push(
        `${file} is not in chronological order after prefix ${previousPrefix}`,
      );
    }
    previousPrefix = prefix;

    const raw = fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8');
    const sql = stripSqlComments(raw);

    if (prefix >= WAVE8_PREFIX) {
      const destructive = [...sql.matchAll(DESTRUCTIVE_RE)].map((item) => item[1]);
      if (destructive.length > 0) {
        errors.push(
          `${file} contains destructive statement(s) after Wave 8: ${destructive.join(', ')}`,
        );
      }
    }

    const createdTables = new Set();
    for (const tableMatch of sql.matchAll(CREATE_TABLE_RE)) {
      const tableSql = tableMatch[0].toLowerCase();
      if (!tableSql.includes('public.') && !tableMatch[0].includes('public.')) {
        const schemaHint = sql.slice(Math.max(0, tableMatch.index - 24), tableMatch.index).toLowerCase();
        if (schemaHint.includes('.')) continue;
      }
      createdTables.add(unquoteIdent(tableMatch[1]));
    }

    for (const table of createdTables) {
      const rlsRe = new RegExp(
        String.raw`alter\s+table\s+(?:only\s+)?(?:public\.)?${table}\s+enable\s+row\s+level\s+security`,
        'i',
      );
      if (!rlsRe.test(sql)) {
        errors.push(`${file} creates public.${table} without enabling row level security`);
      }
    }
  }

  if (errors.length > 0) {
    fail(errors);
  }

  console.log(`Checked ${files.length} migrations in supabase/migrations`);
  console.log('✓ chronological prefixes are unique and sorted');
  console.log('✓ Wave 8+ migrations contain no DROP TABLE, DROP COLUMN, or DELETE FROM');
  console.log('✓ every public CREATE TABLE enables row level security in the same file');
}

main();
