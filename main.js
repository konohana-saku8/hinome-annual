const { app, BrowserWindow, ipcMain, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const zlib = require('zlib');
const { Worker } = require('worker_threads');

const DATA_DIR = path.join(__dirname, 'data');
const TEMPLATE = path.join(__dirname, 'template.html');
const ICON = path.join(__dirname, 'icon.png');
let index = null;
let manifest = null;
let quotes = null;
let dataReady = null;
let inputWindow = null;
const reportWindows = new Set();

function whenDataReady() {
  if (index) return Promise.resolve();
  if (!dataReady) {
    dataReady = new Promise((resolve, reject) => {
      dataReadyResolve = resolve;
      dataReadyReject = reject;
    });
  }
  return dataReady;
}
let dataReadyResolve = null;
let dataReadyReject = null;

function readGzJson(file) {
  return new Promise((resolve, reject) => {
    zlib.gunzip(fs.readFileSync(file), (err, buf) => {
      if (err) return reject(err);
      try { resolve(JSON.parse(buf.toString('utf8'))); } catch (e) { reject(e); }
    });
  });
}

function getQuotes() {
  if (quotes === null) {
    try { quotes = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'quotes.json'), 'utf8')); }
    catch (e) { quotes = []; }
  }
  return quotes;
}

function loadManifest() {
  try {
    manifest = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'manifest.json'), 'utf8'));
  } catch (e) {
    manifest = { userCount: 0, sessionCount: 0, totalEvents: 0, years: [] };
  }
}

async function initData() {
  if (!manifest) loadManifest();
  index = await readGzJson(path.join(DATA_DIR, 'index.json.gz'));
}

function createInputWindow() {
  inputWindow = new BrowserWindow({
    width: 1020,
    height: 820,
    minWidth: 760,
    minHeight: 600,
    title: '火羽粉丝年度报告 · 生成器',
    icon: ICON,
    backgroundColor: '#080b18',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  inputWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  inputWindow.on('closed', () => { inputWindow = null; });
}

function runWorker(workerData) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(path.join(__dirname, 'report-worker.js'), { workerData });
    worker.on('message', resolve);
    worker.on('error', reject);
    worker.on('exit', code => { if (code !== 0) reject(new Error('worker exited with ' + code)); });
  });
}

function resolveUsers(payload) {
  const users = index.users;
  const uid = String(payload.uid || '').trim();
  const name = String(payload.name || '').trim().toLowerCase();
  if (uid) {
    const rec = users[uid];
    return rec ? { rec: { uid, ...rec } } : { error: '数据包里没有这个 uid' };
  }
  if (!name) return { error: '请填写 uid 或昵称' };
  let hits = Object.entries(users).filter(([, r]) => Object.keys(r.a || {}).some(n => n.toLowerCase() === name));
  if (!hits.length) hits = Object.entries(users).filter(([, r]) => (r.n || '').toLowerCase() === name);
  if (!hits.length) hits = Object.entries(users).filter(([, r]) => Object.keys(r.a || {}).some(n => n.toLowerCase().includes(name)));
  hits.sort((a, b) => Object.values(b[1].y).reduce((x, y) => x + y, 0) - Object.values(a[1].y).reduce((x, y) => x + y, 0));
  const candidates = hits.slice(0, 20).map(([id, r]) => ({ uid: id, name: r.n, events: Object.values(r.y).reduce((x, y) => x + y, 0) }));
  if (!candidates.length) return { error: '没有找到匹配的用户' };
  if (candidates.length > 1 && !payload.forceFirst) return { candidates };
  const rec = users[candidates[0].uid];
  return { rec: { uid: candidates[0].uid, ...rec } };
}

function openReport(htmlPath) {
  const win = new BrowserWindow({
    width: 1200,
    height: 860,
    title: '火羽粉丝年度报告',
    icon: ICON,
    backgroundColor: '#080b18',
    webPreferences: { contextIsolation: true, nodeIntegration: false },
  });
  reportWindows.add(win);
  win.on('closed', () => reportWindows.delete(win));
  win.loadFile(htmlPath);
}

app.whenReady().then(() => {
  // 先建窗口，让用户立刻看到界面；数据在后台异步加载
  createInputWindow();
  initData()
    .then(() => {
      if (dataReadyResolve) dataReadyResolve();
      if (inputWindow && !inputWindow.isDestroyed()) {
        inputWindow.webContents.send('data-ready', {
          userCount: manifest.userCount,
          sessionCount: manifest.sessionCount,
          totalEvents: manifest.totalEvents,
          years: manifest.years,
        });
      }
    })
    .catch(err => {
      console.error(err);
      if (dataReadyReject) dataReadyReject(err);
      if (inputWindow && !inputWindow.isDestroyed()) {
        inputWindow.webContents.send('data-error', String(err && err.message || err));
      }
    });
  app.on('activate', () => { if (!inputWindow) createInputWindow(); });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

ipcMain.handle('get-manifest', () => {
  if (!manifest) loadManifest();
  return manifest;
});

ipcMain.handle('suggest', async (_, payload) => {
  await whenDataReady();
  const q = String(payload.q || '').trim().toLowerCase();
  if (q.length < 2) return { users: [] };
  const hits = Object.entries(index.users)
    .filter(([, r]) => (r.n || '').toLowerCase().includes(q) || Object.keys(r.a || {}).some(n => n.toLowerCase().includes(q)))
    .sort((a, b) => Object.values(b[1].y).reduce((x, y) => x + y, 0) - Object.values(a[1].y).reduce((x, y) => x + y, 0))
    .slice(0, 12)
    .map(([uid, r]) => ({ uid, name: r.n, events: Object.values(r.y).reduce((x, y) => x + y, 0) }));
  return { users: hits };
});

ipcMain.handle('resolve', async (_, payload) => {
  await whenDataReady();
  return resolveUsers(payload);
});

ipcMain.handle('generate', async (_, payload) => {
  await whenDataReady();
  const resolved = resolveUsers({ uid: payload.uid, name: payload.name, forceFirst: true });
  if (!resolved.rec) return { error: resolved.error || '用户不存在' };
  const rec = resolved.rec;
  const years = Object.keys(rec.y);
  const chosenYear = Number(payload.year) || Number(years.sort((a, b) => rec.y[b] - rec.y[a])[0]);

  const result = await runWorker({ dataDir: DATA_DIR, uid: rec.uid, year: chosenYear, user: rec });
  if (!result.ok) return { error: '生成失败：' + result.error };

  // 趣味模块里的其他观众名字，从用户索引补上；内嵌数据不保留多余 uid 标识
  const rpt = result.report;

  // 从直播档案的摘录里随机抽一句大小姐原话，每次生成都不同
  const quotePool = getQuotes();
  if (quotePool.length) rpt.quote = quotePool[Math.floor(Math.random() * quotePool.length)];
  if (rpt.fun) {
    for (const b of rpt.fun.buddies.list) {
      b.name = (index.users[b.uid] || {}).n || '某位观众';
      delete b.uid;
    }
    const tu = rpt.fun.global.topUser;
    if (tu) { tu.name = (index.users[tu.uid] || {}).n || '某位观众'; delete tu.uid; }
  }

  // 匿名分享：名称与 uid 打码，文件名也不带身份信息
  const mask = !!payload.mask;
  const maskUid = u => {
    const s = String(u || '');
    return s.length > 4 ? s.slice(0, 2) + '****' + s.slice(-2) : '********';
  };
  const maskName = n => {
    const s = Array.from(String(n || ''));
    return s.length ? s[0] + '***' : '某位观众';
  };
  if (mask) {
    rpt.meta.uid = maskUid(rpt.meta.uid);
    rpt.meta.name = maskName(rpt.meta.name);
    rpt.meta.names = (rpt.meta.names || []).map(maskName);
  }

  const template = fs.readFileSync(TEMPLATE, 'utf8');
  const data = JSON.stringify(rpt).replace(/</g, '\\u003c').replace(/>/g, '\\u003e');
  const html = template.replace('__REPORT_DATA__', data);
  // 报告输出到软件所在目录（便携版在 exe 同级，源码运行在项目根目录），不写入 C 盘用户目录
  const appDir = app.isPackaged ? path.dirname(process.execPath) : __dirname;
  const reportsDir = path.join(appDir, 'reports');
  try {
    fs.mkdirSync(reportsDir, { recursive: true });
  } catch (e) {
    return { error: `无法创建报告目录：${reportsDir}（${e.message}）` };
  }
  const safe = String(rec.n || rec.uid).replace(/[^\w\u3040-\u30ff\u4e00-\u9fff\-]/g, '_');
  const out = path.join(reportsDir,
    mask ? `${chosenYear}_anonymous.html` : `${chosenYear}_${rec.uid}_${safe}.html`);
  fs.writeFileSync(out, html, 'utf8');
  openReport(out);
  return {
    ok: true,
    file: out,
    name: mask ? rpt.meta.name : rec.n,
    year: chosenYear,
    events: rec.y[String(chosenYear)] || 0,
  };
});

ipcMain.handle('open-file', (_, file) => shell.openPath(file));
ipcMain.handle('open-preview', () => shell.openPath(path.join(__dirname, 'preview.html')));
