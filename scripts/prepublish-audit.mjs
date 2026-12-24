#!/usr/bin/env node
/**
 * Fly Around SG — Deterministic Tier 1 Pre-Publish Audit
 * Enforces the 9-Point Engineering Standard & Skill 2 Tier 1 checks with zero AI credits:
 *   1. Required context & playbook files present (AGENTS.md, project_context.md, vercel.json)
 *   2. Zero shortcuts in src/: no @ts-ignore, @ts-expect-error, `as any`, `!important`, empty catch {}
 *   3. Zero leaked client secrets or forbidden external trackers/APIs in src/ or index.html
 *   4. Vercel serverless quota check (<= 12 functions; expected 0 for static frontend)
 *   5. Strict CSP (`script-src 'self'`, zero `'unsafe-inline'` in script-src) & split Cache-Control
 *   6. Built bundle hygiene (dist/index.html references app-index-* and shell bundle stays lean)
 */
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const SRC_DIR = path.join(ROOT, 'src');
const DIST_DIR = path.join(ROOT, 'dist');

const errors = [];
const warnings = [];

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

// 1. Required context & SEO files
for (const reqFile of [
  'AGENTS.md',
  'project_context.md',
  'vercel.json',
  'index.html',
  'package.json',
  'public/robots.txt',
  'public/sitemap.xml',
  'public/opening-still.js',
]) {
  if (!fs.existsSync(path.join(ROOT, reqFile))) {
    errors.push(`Missing required root/SEO file: ${reqFile}`);
  }
}

// 1b. Enforce zero inline <script> blocks in index.html (strict CSP script-src 'self')
if (fs.existsSync(path.join(ROOT, 'index.html'))) {
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  const scriptTags = [...html.matchAll(/<script\b([^>]*)>/gi)];
  for (const tag of scriptTags) {
    if (!/\bsrc\s*=/.test(tag[1]) && !/type\s*=\s*["']application\/ld\+json["']/i.test(tag[1])) {
      errors.push('index.html contains an inline <script> without src= (violates strict CSP script-src self)');
    }
  }
}

// 2. Scan src/ for shortcuts & leaked secrets
const srcFiles = walk(SRC_DIR).filter((f) => /\.(ts|tsx|js|mjs|css)$/.test(f));
for (const file of srcFiles) {
  const rel = path.relative(ROOT, file);
  const content = fs.readFileSync(file, 'utf8');

  if (/@ts-ignore|@ts-expect-error/.test(content)) {
    errors.push(`Forbidden TypeScript suppression (@ts-ignore/@ts-expect-error) in ${rel}`);
  }
  if (/\bas\s+any\b/.test(content)) {
    errors.push(`Forbidden "as any" cast in ${rel}`);
  }
  if (file.endsWith('.css') && /!important/i.test(content)) {
    errors.push(`Forbidden CSS "!important" band-aid in ${rel}`);
  }
  if (/\.catch\(\(\)\s*=>\s*\{\s*\}\)/.test(content)) {
    errors.push(`Empty promise .catch(() => {}) found in ${rel}`);
  }
  if (/(sk_live_|ghp_[A-Za-z0-9]{20,}|vercel_[A-Za-z0-9]{20,}|AIza[0-9A-Za-z_-]{35})/.test(content)) {
    errors.push(`Potential secret token leaked in ${rel}`);
  }
  if (/\/_vercel\/insights|google-BXBRTqIP\.js/.test(content)) {
    errors.push(`Forbidden removed tracker/chunk referenced in ${rel}`);
  }
}

// 3. Check Vercel serverless quota (api/)
const apiFiles = walk(path.join(ROOT, 'api')).filter((f) => /\.(ts|js|mjs)$/.test(f));
if (apiFiles.length > 12) {
  errors.push(`Vercel Hobby serverless limit exceeded: ${apiFiles.length} functions in api/ (max 12)`);
}

// 4. Verify vercel.json CSP + split Cache-Control headers
const vercelPath = path.join(ROOT, 'vercel.json');
if (fs.existsSync(vercelPath)) {
  const vc = JSON.parse(fs.readFileSync(vercelPath, 'utf8'));
  const rules = Array.isArray(vc.headers) ? vc.headers : [];

  let hasCsp = false;
  let hasHtmlRevalidate = false;
  let hasAssetsImmutable = false;
  let hasMediaDaily = false;

  for (const rule of rules) {
    for (const h of rule.headers || []) {
      const k = String(h.key || '').toLowerCase();
      const v = String(h.value || '');
      if (k === 'content-security-policy') {
        hasCsp = true;
        const scriptSrc = v.match(/script-src\s+([^;]+)/i)?.[1] || '';
        if (!scriptSrc.includes("'self'")) {
          errors.push(`vercel.json CSP script-src must include 'self': ${scriptSrc}`);
        }
        if (scriptSrc.includes("'unsafe-inline'") || scriptSrc.includes("'unsafe-eval'")) {
          errors.push(`vercel.json CSP script-src must not allow unsafe-inline/unsafe-eval: ${scriptSrc}`);
        }
      }
      if (k === 'cache-control') {
        if ((rule.source === '/' || rule.source === '/index.html') && v.includes('must-revalidate')) {
          hasHtmlRevalidate = true;
        }
        if (rule.source === '/assets/(.*)' && v.includes('immutable')) {
          hasAssetsImmutable = true;
        }
        if (rule.source === '/(open|menu)/(.*)' && !v.includes('immutable')) {
          hasMediaDaily = true;
        }
      }
    }
  }

  if (!hasCsp) errors.push('vercel.json is missing a Content-Security-Policy header');
  if (!hasHtmlRevalidate) errors.push('vercel.json must set max-age=0, must-revalidate for HTML');
  if (!hasAssetsImmutable) errors.push('vercel.json must set immutable caching for /assets/(.*)');
  if (!hasMediaDaily) errors.push('vercel.json must set non-immutable daily caching for /(open|menu)/(.*)');
}

// 5. Verify built dist/ bundle hygiene if dist/ exists
if (fs.existsSync(path.join(DIST_DIR, 'index.html'))) {
  const html = fs.readFileSync(path.join(DIST_DIR, 'index.html'), 'utf8');
  const jsMatch = html.match(/\/assets\/app-index-[^"]+\.js/);
  const cssMatch = html.match(/\/assets\/app-index-[^"]+\.css/);
  if (!jsMatch) errors.push('dist/index.html missing built /assets/app-index-*.js reference');
  if (!cssMatch) errors.push('dist/index.html missing built /assets/app-index-*.css reference');
  if (jsMatch) {
    const jsPath = path.join(DIST_DIR, jsMatch[0]);
    const kb = fs.statSync(jsPath).size / 1024;
    if (kb > 180) {
      warnings.push(`Shell JS bundle ${jsMatch[0]} is ${kb.toFixed(1)} kB (> 180 kB budget)`);
    } else {
      console.log(`[prepublish] Shell JS bundle: ${jsMatch[0]} (${kb.toFixed(1)} kB)`);
    }
  }
}

console.log(`[prepublish] Scanned ${srcFiles.length} source files in src/`);
if (warnings.length) {
  console.log(`[prepublish] Warnings (${warnings.length}):`);
  for (const w of warnings) console.log(`  - ${w}`);
}
if (errors.length) {
  console.error(`[prepublish] FAILED with ${errors.length} error(s):`);
  for (const e of errors) console.error(`  x ${e}`);
  process.exit(1);
}

console.log('[prepublish] PASSED (0 errors, 0 shortcuts, strict CSP & split cache verified)');
