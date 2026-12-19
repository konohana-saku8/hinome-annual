const { Worker } = require('worker_threads');
const path = require('path');
const fs = require('fs');
const zlib = require('zlib');

const BASE = path.resolve(__dirname, '..');
const DATA = path.join(BASE, 'data');
const ix = JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(DATA, 'index.json.gz'))).toString());
const quotes = JSON.parse(fs.readFileSync(path.join(DATA, 'quotes.json'), 'utf8'));
const user = ix.users['0'];

const w = new Worker(path.join(BASE, 'report-worker.js'), {
  workerData: { dataDir: DATA, uid: '0', year: 2026, user },
});
w.on('message', m => {
  if (!m.ok) { console.log('FAIL', m.error); return; }
  const r = m.report;
  r.quote = quotes[Math.floor(Math.random() * quotes.length)];
  for (const b of r.fun.buddies.list) {
    b.name = (ix.users[b.uid] || {}).n || '某位观众';
    delete b.uid;
  }
  const tu = r.fun.global.topUser;
  if (tu) { tu.name = (ix.users[tu.uid] || {}).n || '某位观众'; delete tu.uid; }
  const tpl = fs.readFileSync(path.join(BASE, 'template.html'), 'utf8');
  const data = JSON.stringify(r).replace(/</g, '\\u003c').replace(/>/g, '\\u003e');
  const html = tpl.replace('__REPORT_DATA__', data);
  fs.writeFileSync(path.join(BASE, 'preview.html'), html, 'utf8');
  const dir = path.join(process.env.USERPROFILE || process.env.HOME || BASE, 'Documents', 'HinomeAnnualReport');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, '2026_preview.html'), html, 'utf8');
  console.log('written preview.html + 2026_preview.html');
  console.log('quote', r.quote.tag, r.quote.date, r.quote.lines.length, 'lines |', r.quote.lines[0].zh);
  console.log('stats', JSON.stringify(r.stats));
});
