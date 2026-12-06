/** Build a tiny preview-only snapshot from the specified, exact Bender Git commit. */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const [repo, commit] = process.argv.slice(2);
if (!repo || !/^[a-f0-9]{40}$/.test(commit ?? '')) {
  throw new Error('Usage: node scripts/stage-bender-walkthrough.mjs /path/to/Bender <40-character Git SHA>');
}
const prefix = '/research-bets/bender-preview';
const source = [
  'index.html', 'markets.html', 'intelligence.html',
  'bender-shell.css', 'platform.css', 'styles.css',
  'home.js', 'market-entry.js', 'app.js', 'polymarket.js', 'read-history.js', 'mobile-ui.js', 'intelligence.js',
  'lib/candle-time.js', 'lib/ema.js', 'lib/market-analysis.js', 'lib/read-journal.js',
  'lib/chart-response.js', 'lib/quote-safety.js', 'lib/settlement-journal.js',
  'lib/evidence-reasoning.js', 'lib/market-brief.js',
];
const banner = '<p class="bender-walkthrough-notice" role="note">Private walkthrough. Live feeds are off. Use Practice for simulated charts and a sample slip for Pulse or Autopsy.</p>';
const assets = {};
const sourceHashes = {};
for (const file of source) {
  const original = execFileSync('git', ['-C', repo, 'show', commit + ':site/' + file], { encoding: 'utf8', maxBuffer: 2 ** 20 });
  sourceHashes[file] = createHash('sha256').update(original).digest('hex');
  let body = original;
  if (file.endsWith('.html')) {
    body = original.replace(/\b(href|src)="(\/[^"]*)"/g, (match, attr, destination) => {
      if (destination === '/research-bets') return match;
      if (destination === '/') return attr + '="' + prefix + '"';
      const asset = destination.slice(1).split(/[?#]/)[0];
      if (!source.includes(asset)) throw new Error('Unpinned route: ' + destination);
      return attr + '="' + prefix + destination + '"';
    });
    body = body.replace('</header>', '</header>' + banner).replace('>BETA<','>WALKTHROUGH<')
      .replace('REAL PRICES','LIVE FEED OFF');
  } else if (file.endsWith('.js')) {
    body = original.replaceAll('"/api/', '"' + prefix + '/data/')
      .replaceAll('"/research-bets/api/sports/slate', '"' + prefix + '/data/sports-slate');
    if (file === 'home.js') body = body.replace('"/markets.html"', '"' + prefix + '/markets.html"');
    if (/"(?:\/research-bets)?\/api\//.test(body)) throw new Error('Unscoped data route: ' + file);
  } else if (file === 'bender-shell.css') {
    body += '\n.bender-walkthrough-notice { box-sizing:border-box; max-width:1040px; margin:0 auto; padding:9px clamp(12px,4vw,40px); color:#d9e6f8; background:#17314e; font:600 13px/1.45 system-ui,sans-serif; }\n';
  }
  assets[file] = body;
}
writeFileSync(fileURLToPath(new URL('../src/preview/bender-walkthrough.json', import.meta.url)), JSON.stringify({ commit, sourceHashes, assets }, null, 2) + '\n');
