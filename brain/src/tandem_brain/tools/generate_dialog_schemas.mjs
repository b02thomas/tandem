#!/usr/bin/env node
// Generate tool contracts from the running design prototype. The workspace's existing Playwright installation is
// used so the prototype (including fields({}) callbacks) is the source of truth.
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { dirname, resolve } from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const { chromium } = require(resolve(here, '../../../../ui/node_modules/@playwright/test'));
const prototype = resolve(process.argv[2] || resolve(here, '../../../../design/jarvis-app.html'));
const out = resolve(process.argv[3] || resolve(here, 'schemas'));
const excluded = new Set(['mdl-code', 'mdl-custom']);

const browser = await chromium.launch({
  headless: true,
  ...(process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE } : {}),
});
try {
  const page = await browser.newPage();
  await page.goto(pathToFileURL(prototype).href);
  const dialogs = await page.evaluate((skip) => Object.entries(window.J.DLG)
    .filter(([key, dlg]) => !key.startsWith('__') && dlg.tool && !skip.includes(key))
    .map(([key, dlg]) => ({
      key,
      title: typeof dlg.title === 'function' ? dlg.title({}) : dlg.title,
      tool: dlg.tool,
      fields: typeof dlg.fields === 'function' ? dlg.fields({}) : (dlg.fields || []),
    })), [...excluded]);

  await mkdir(out, { recursive: true });
  const seen = new Set();
  for (const dialog of dialogs) {
    const schema = schemaFor(dialog);
    if (seen.has(schema.name)) throw new Error(`Duplicate tool ${schema.name}`);
    seen.add(schema.name);
    await writeFile(resolve(out, `${schema.name}.json`), `${JSON.stringify(schema, null, 2)}\n`);
  }
  if (dialogs.length !== 26) throw new Error(`Expected 26 prototype tools, got ${dialogs.length}`);
} finally {
  await browser.close();
}

function schemaFor(dialog) {
  const match = dialog.tool.match(/^([a-z][a-z0-9_]*)\((.*)\)(?:\s*→.*)?$/s);
  if (!match) throw new Error(`Cannot parse tool declaration for ${dialog.key}: ${dialog.tool}`);
  const [, name, rawArgs] = match;
  const args = splitArgs(rawArgs).filter(Boolean);
  const properties = {};
  const required = [];
  for (const raw of args) {
    const alternatives = raw.split('|').map((part) => part.trim());
    for (const alternative of alternatives) {
      const argMatch = alternative.match(/^([a-z][a-z0-9_]*)(\[\])?(\?)?(?:\s*:\s*(.+))?(?:\s*=.*)?$/);
      if (!argMatch) throw new Error(`Cannot parse argument ${alternative} in ${dialog.tool}`);
      const [, arg, isArray, optional, explicitType] = argMatch;
      const type = isArray ? 'array' : (explicitType || fieldType(arg, dialog.fields));
      properties[arg] = jsonType(type, arg);
      if (alternatives.length === 1 && !optional && !alternative.includes('=')) required.push(arg);
    }
  }
  return {
    name,
    title: dialog.title || name,
    description: `${dialog.title || name}. Prototype dialog: ${dialog.key}. ${dialog.tool}${['import_bank_csv', 'import_health'].includes(name) ? ' Pass file content directly; local paths are never opened.' : ''}`,
    inputSchema: { type: 'object', properties, required, additionalProperties: false },
  };
}

function splitArgs(s) {
  const out = [];
  let start = 0, depth = 0;
  for (let i = 0; i < s.length; i++) {
    if ('[{('.includes(s[i])) depth++;
    if (']})'.includes(s[i])) depth--;
    if (s[i] === ',' && depth === 0) { out.push(s.slice(start, i).trim()); start = i + 1; }
  }
  if (s.slice(start).trim()) out.push(s.slice(start).trim());
  return out;
}

function flatten(fields) {
  return (fields || []).flatMap((field) => field?.type === 'row' ? flatten(field.items) : field ? [field] : []);
}

function fieldType(arg, fields) {
  const direct = flatten(fields).find((field) => field.k === arg);
  if (direct?.type === 'number') return 'number';
  if (arg.endsWith('[]') || arg === 'keywords') return 'array';
  if (arg === 'mapping') return 'object';
  if (/^(tax_deductible|done|repeating|on)$/.test(arg)) return 'boolean';
  if (/^(amount|price|distance_km|kcal|protein|carbs|fat|duration_min|weight_kg|hrv_ms|resting_hr|rpe|volume_kg|active_min|protein_g)$/.test(arg)) return 'number';
  if (/^(day|sessions|quality_1_5|steps|attendees)$/.test(arg)) return 'integer';
  if (/items:\s*\[/.test(arg)) return 'array';
  return 'string';
}

function jsonType(type, arg) {
  if (type === 'object') return { type: 'object', additionalProperties: { type: 'string' } };
  if (type === 'array') return { type: 'array', items: ['keywords', 'scopes'].includes(arg) ? { type: 'string' } : { type: 'object', additionalProperties: true } };
  if (type === 'boolean') return { type: 'boolean' };
  if (type === 'integer') return { type: 'integer' };
  if (type === 'number') return { type: 'number' };
  return { type: 'string' };
}
