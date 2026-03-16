#!/usr/bin/env node

/**
 * Translation Validation Script
 *
 * Compares all locale files against en.json (source of truth) and reports:
 * - Missing keys in each locale
 * - Extra/stale keys in each locale
 * - Keys with untranslated values (still matching English)
 * - Keys with broken interpolation variables (e.g. missing {{count}})
 *
 * Usage:
 *   node scripts/check-translations.js          # check all locales
 *   node scripts/check-translations.js es fr     # check specific locales
 *   node scripts/check-translations.js --fix     # output missing keys as English stubs
 */

const fs = require('fs');
const path = require('path');

const LOCALES_DIR = path.join(__dirname, '..', 'locales');
const EN_PATH = path.join(LOCALES_DIR, 'en.json');

// --- Helpers ---

function getAllKeys(obj, prefix = '') {
  const keys = [];
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (typeof v === 'object' && v !== null && !Array.isArray(v)) {
      keys.push(...getAllKeys(v, key));
    } else {
      keys.push(key);
    }
  }
  return keys;
}

function getNestedValue(obj, dotPath) {
  return dotPath.split('.').reduce((o, k) => (o && o[k] !== undefined ? o[k] : undefined), obj);
}

function extractInterpolations(str) {
  const matches = String(str).match(/\{\{[^}]+\}\}/g);
  return matches ? matches.sort() : [];
}

// --- Main ---

const args = process.argv.slice(2);
const fixMode = args.includes('--fix');
const requestedLocales = args.filter(a => a !== '--fix');

let en;
try {
  en = JSON.parse(fs.readFileSync(EN_PATH, 'utf-8'));
} catch (e) {
  console.error(`Failed to read ${EN_PATH}: ${e.message}`);
  process.exit(2);
}

const enKeys = getAllKeys(en);

// Determine which locale files to check
let localeFiles = fs.readdirSync(LOCALES_DIR)
  .filter(f => f.endsWith('.json') && f !== 'en.json');

if (requestedLocales.length > 0) {
  localeFiles = localeFiles.filter(f => requestedLocales.includes(f.replace('.json', '')));
}

if (localeFiles.length === 0) {
  console.log('No locale files to check.');
  process.exit(0);
}

let totalErrors = 0;
let totalWarnings = 0;

for (const file of localeFiles.sort()) {
  const lang = file.replace('.json', '');
  const filePath = path.join(LOCALES_DIR, file);

  let locale;
  try {
    locale = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
  } catch (e) {
    console.error(`  ✗ ${file}: Invalid JSON — ${e.message}`);
    totalErrors++;
    continue;
  }

  const localeKeys = getAllKeys(locale);
  const missing = enKeys.filter(k => !localeKeys.includes(k));
  const extra = localeKeys.filter(k => !enKeys.includes(k));

  // Check for untranslated values (still English)
  const untranslated = [];
  for (const key of enKeys) {
    const enVal = getNestedValue(en, key);
    const localeVal = getNestedValue(locale, key);
    if (localeVal !== undefined && localeVal === enVal && typeof enVal === 'string') {
      // Skip the "languages" section — those are intentionally in native script
      if (!key.startsWith('languages.')) {
        untranslated.push(key);
      }
    }
  }

  // Check for broken interpolation variables
  const brokenInterpolations = [];
  for (const key of enKeys) {
    const enVal = getNestedValue(en, key);
    const localeVal = getNestedValue(locale, key);
    if (localeVal !== undefined && typeof enVal === 'string' && typeof localeVal === 'string') {
      const enVars = extractInterpolations(enVal);
      const localeVars = extractInterpolations(localeVal);
      if (enVars.length > 0 && JSON.stringify(enVars) !== JSON.stringify(localeVars)) {
        brokenInterpolations.push({ key, expected: enVars, got: localeVars });
      }
    }
  }

  // Report
  const hasIssues = missing.length || extra.length || brokenInterpolations.length;
  const hasWarnings = untranslated.length > 0;

  if (!hasIssues && !hasWarnings) {
    console.log(`  ✓ ${lang}: OK (${localeKeys.length} keys)`);
    continue;
  }

  console.log(`\n  ${lang}.json:`);

  if (missing.length) {
    totalErrors += missing.length;
    console.log(`    ✗ ${missing.length} missing key(s):`);
    missing.forEach(k => console.log(`      - ${k}`));
  }

  if (extra.length) {
    totalWarnings += extra.length;
    console.log(`    ⚠ ${extra.length} extra key(s) (not in en.json):`);
    extra.forEach(k => console.log(`      - ${k}`));
  }

  if (brokenInterpolations.length) {
    totalErrors += brokenInterpolations.length;
    console.log(`    ✗ ${brokenInterpolations.length} broken interpolation(s):`);
    brokenInterpolations.forEach(({ key, expected, got }) =>
      console.log(`      - ${key}: expected ${expected.join(', ')}, got ${got.join(', ') || '(none)'}`)
    );
  }

  if (untranslated.length) {
    totalWarnings += untranslated.length;
    console.log(`    ⚠ ${untranslated.length} potentially untranslated value(s) (matching English)`);
  }

  // --fix mode: output missing keys as English stubs
  if (fixMode && missing.length) {
    console.log(`\n    Stub values for missing keys in ${lang}:`);
    console.log('    {');
    for (const key of missing) {
      const val = getNestedValue(en, key);
      console.log(`      "${key}": ${JSON.stringify(val)},`);
    }
    console.log('    }');
  }
}

console.log('\n---');
console.log(`Total: ${totalErrors} error(s), ${totalWarnings} warning(s)`);

if (totalErrors > 0) {
  console.log('\nTranslation check FAILED. Fix missing keys and broken interpolations before shipping.');
  process.exit(1);
}

console.log('\nTranslation check passed.');
process.exit(0);
