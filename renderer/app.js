const $ = id => document.getElementById(id);
let manifest = null;
let lastFile = '';

function showCandidates(list) {
  $('status').innerHTML = '<div>找到多个同名用户，选择你要查的那一位：</div>' +
    list.map(u => `<button data-uid="${u.uid}">${u.name} · uid ${u.uid} · ${u.events} 条记录</button>`).join('');
  $('status').querySelectorAll('button').forEach(b => {
    b.onclick = () => { $('uid').value = b.dataset.uid; $('name').value = ''; $('year').innerHTML = '<option value="">自动（数据最多的年份）</option>'; generate(); };
  });
}

async function generate() {
  const uid = $('uid').value.trim();
  const name = $('name').value.trim();
  if (!uid && !name) { $('status').textContent = '请先填写 uid 或昵称。'; return; }
  if (!uid && name) {
    const found = await window.api.resolve({ uid: '', name });
    if (found.candidates) { showCandidates(found.candidates); return; }
    if (found.error) { $('status').textContent = found.error; return; }
  }
  $('status').textContent = '正在从本地档案里整理你的这一年，请稍候…';
  $('go').disabled = true;
  try {
    const r = await window.api.generate({ uid, name, year: $('year').value.trim(), mask: $('mask').checked });
    if (r.candidates) { showCandidates(r.candidates); return; }
    if (r.error) { $('status').textContent = r.error; return; }
    lastFile = r.file;
    $('status').innerHTML = `已生成 <b>${r.name}</b> · ${r.year} 年的年度报告（读取 ${r.events} 条记录）。<br>` +
      `<span class="ok">报告窗口已打开 ↗</span><br><button id="again">再打开一次</button><button id="dir">打开所在文件夹</button>`;
    $('status').querySelector('#again').onclick = () => window.api.openFile(lastFile);
    $('status').querySelector('#dir').onclick = () => window.api.openFile(dirOf(lastFile));
  } catch (e) {
    $('status').textContent = '出错了：' + e;
  } finally {
    $('go').disabled = false;
  }
}
function dirOf(file) {
  const i = Math.max(file.lastIndexOf('\\'), file.lastIndexOf('/'));
  return i > 0 ? file.slice(0, i) : file;
}

$('uid').addEventListener('input', () => { if ($('uid').value) $('name').value = ''; });
$('name').addEventListener('input', async () => {
  const q = $('name').value.trim();
  if (q.length < 2) { $('suggest').innerHTML = ''; return; }
  const d = await window.api.suggest({ q });
  $('suggest').innerHTML = (d.users || []).map(u => `<span data-uid="${u.uid}">${u.name} · ${u.uid}</span>`).join('');
  $('suggest').querySelectorAll('span').forEach(s => {
    s.onclick = () => { $('uid').value = s.dataset.uid; $('name').value = ''; $('suggest').innerHTML = ''; fillYears(); };
  });
});

async function fillYears() {
  const uid = $('uid').value.trim();
  if (!uid) return;
  const r = await window.api.resolve({ uid });
  if (!r.rec) return;
  const years = Object.keys(r.rec.y).sort((a, b) => r.rec.y[b] - r.rec.y[a]);
  $('year').innerHTML = '<option value="">自动（数据最多的年份）</option>' +
    years.map(y => `<option value="${y}">${y} 年（${r.rec.y[y]} 条记录）</option>`).join('');
}
$('uid').addEventListener('change', fillYears);
$('go').onclick = generate;
$('openDir').onclick = () => {
  if (lastFile) window.api.openFile(dirOf(lastFile));
  else $('status').textContent = '先生成一份报告，就能在这里打开报告文件夹。';
};
$('openPreview').onclick = () => window.api.openPreview();

function applyManifest(d) {
  manifest = d;
  $('archiveInfo').textContent = `${d.userCount.toLocaleString()} 位观众 · ${d.sessionCount} 场直播 · ${d.totalEvents.toLocaleString()} 条记录`;
  $('footer').innerHTML = `档案年份：${d.years.join(' / ')}（并非逐月连续）<br>` +
    '发过弹幕的直播按整场计入出勤与在场时长；同传内容非官方翻译。';
}

let ready = false;
window.api.onDataReady(d => {
  ready = true;
  applyManifest(d);
  $('go').disabled = false;
  $('uid').disabled = false;
  $('name').disabled = false;
  $('year').disabled = false;
  if ($('status').dataset.loading) $('status').textContent = '';
  delete $('status').dataset.loading;
});
window.api.onDataError(msg => {
  $('archiveInfo').textContent = '档案加载失败：' + msg;
  if ($('status').dataset.loading) $('status').textContent = '档案加载失败：' + msg;
});

(async function init() {
  // 窗口先显示，输入先锁定；档案在后台加载
  $('go').disabled = true;
  $('uid').disabled = true;
  $('name').disabled = true;
  $('year').disabled = true;
  $('archiveInfo').textContent = '正在加载本地档案…';
  $('status').textContent = '正在加载本地档案，稍等片刻即可输入。';
  $('status').dataset.loading = '1';
  const m = await window.api.getManifest();
  if (m) {
    $('footer').innerHTML = `档案年份：${m.years.join(' / ')}（并非逐月连续）<br>` +
      '发过弹幕的直播按整场计入出勤与在场时长；同传内容非官方翻译。';
  }
})();
