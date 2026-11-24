// Checks the built site in dist/. Run through `npm run build`, which builds first.
import { createHash } from 'node:crypto';
import { access, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const fail = (message) => { throw new Error(message); };

export const runChecks = async (dir = 'dist') => {
  const required = ['index.html','404.html','thank-you.html','robots.txt','sitemap.xml','site.webmanifest','assets/styles.css','assets/noscript.css','assets/site.js','assets/og-mothomeng.jpg','assets/favicon-32.png','assets/apple-touch-icon.png','assets/icon-192.png','assets/icon-512.png','assets/chief-mapolokwane-aubrey-mahasha.jpeg'];
  const missing = [];
  for (const file of required) { try { await access(join(dir, file)); } catch { missing.push(file); } }
  if (missing.length) fail(`Missing required files in ${dir}/:\n- ${missing.join('\n- ')}`);

  const html = await readFile(join(dir, 'index.html'), 'utf8');
  const checks = ['https://mothomeng.co.za/','data-netlify="true"','id="lineage"','id="leadership"','id="notices"','data-notices-list','data-notices-empty','id="contact"','https://maps.app.goo.gl/37qjnxW5KotMJM6Q8','-23.640432, 30.377490'];
  const absent = checks.filter((value) => !html.includes(value));
  if (absent.length) fail(`Required markup not found:\n- ${absent.join('\n- ')}`);

  if (html.includes('notices:start') || html.includes('notices:end')) fail('Notice placeholders were not replaced by the build.');
  if (html.includes('−')) fail('index.html contains a Unicode minus sign (U+2212). Use an ASCII hyphen so coordinates can be pasted into map apps.');

  const ids = new Set([...html.matchAll(/\sid="([^"]+)"/g)].map((match) => match[1]));
  const hashLinks = [...html.matchAll(/href="#([^"]+)"/g)].map((match) => match[1]);
  const brokenHashLinks = [...new Set(hashLinks.filter((target) => !ids.has(target)))];
  if (brokenHashLinks.length) fail(`Navigation targets not found:\n- ${brokenHashLinks.join('\n- ')}`);

  const expectedMenuTargets = ['village','heritage','lineage','leadership','today','notices','living','location','contact'];
  const missingMenuTargets = expectedMenuTargets.filter((target) => !hashLinks.includes(target) || !ids.has(target));
  if (missingMenuTargets.length) fail(`Required menu routes are missing:\n- ${missingMenuTargets.join('\n- ')}`);

  if (!html.includes('Mr. Mapolokwane Aubrey Mahasha') || !html.includes('Current Headman') || !html.includes('assets/chief-mapolokwane-aubrey-mahasha.jpeg')) {
    fail('The current Headman’s full name, title or portrait is missing from the page.');
  }

  if (!html.includes('mailto:info@mothomeng.co.za') || html.includes('molozwi@gmail.com')) {
    fail('The official village email address is missing or the former address is still present.');
  }

  // Every root-relative file referenced from any page must exist in the build.
  const pages = ['index.html', '404.html', 'thank-you.html'];
  const brokenRefs = [];
  const inlineScripts = [];
  for (const page of pages) {
    const pageHtml = page === 'index.html' ? html : await readFile(join(dir, page), 'utf8');
    for (const [, ref] of pageHtml.matchAll(/(?:href|src)="(\/[^"#?]+\.[a-z0-9]+)(?:[?#][^"]*)?"/gi)) {
      try { await access(join(dir, ref)); } catch { brokenRefs.push(`${page}: ${ref}`); }
    }
    for (const [, body] of pageHtml.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)) {
      inlineScripts.push({ page, hash: `sha256-${createHash('sha256').update(body).digest('base64')}` });
    }
  }
  if (brokenRefs.length) fail(`Referenced files not found in ${dir}/:\n- ${[...new Set(brokenRefs)].join('\n- ')}`);

  // Inline scripts (such as the JSON-LD block) are only allowed by their hash in the
  // Content-Security-Policy, so editing one without updating netlify.toml breaks it.
  let netlifyConfig = '';
  try { netlifyConfig = await readFile('netlify.toml', 'utf8'); } catch { /* not running from the project root */ }
  if (netlifyConfig) {
    const unlisted = inlineScripts.filter(({ hash }) => !netlifyConfig.includes(`'${hash}'`));
    if (unlisted.length) {
      fail(`Inline script hashes missing from the Content-Security-Policy in netlify.toml:\n- ${unlisted.map(({ page, hash }) => `${page}: '${hash}'`).join('\n- ')}`);
    }
  }

  console.log(`Verified ${hashLinks.length} in-page links against ${ids.size} section and page targets.`);
  console.log('Site check passed.');
};

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runChecks(process.argv[2]).catch((error) => { console.error(error.message); process.exit(1); });
}
