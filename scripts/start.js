#!/usr/bin/env node
// 以干净的 Electron 环境启动源码版应用。
// 1) WorkBuddy / 部分 IDE 的终端会注入 ELECTRON_RUN_AS_NODE=1 或 NODE_OPTIONS，
//    这会让 electron.exe 变成纯 Node 进程（窗口不弹出），这里统一剔除。
// 2) 在受限终端 / 沙箱环境里 Chromium 自带沙箱会初始化失败，Electron 静默退出码 3；
//    检测到这种快速退出后自动带 --no-sandbox 重试。
const { spawn } = require('child_process');
const path = require('path');

const electron = require('electron'); // node_modules/electron -> electron.exe 路径
const root = path.resolve(__dirname, '..');

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
delete env.NODE_OPTIONS;

function launch(switches, attempt) {
  const args = [root, ...process.argv.slice(2), ...switches];
  const startedAt = Date.now();
  const child = spawn(electron, args, {
    stdio: 'inherit',
    env,
    windowsHide: false,
  });

  child.on('error', err => {
    console.error('启动 Electron 失败：', err.message);
    process.exit(1);
  });

  child.on('exit', (code, signal) => {
    const elapsed = Date.now() - startedAt;
    // 几秒内就非零退出 = Chromium 沙箱初始化失败（不同环境可能是 exit 3 或 0x80000003），
    // 用 --no-sandbox 再试一次
    if (attempt === 1 && elapsed < 4000 && code !== 0) {
      console.warn(`Electron 启动即退出（code ${code}），改用 --no-sandbox 重试…`);
      launch(['--no-sandbox'], 2);
      return;
    }
    if (code === 0 || signal) process.exit(0);
    if (code) console.error(`Electron 退出，代码 ${code}`);
    process.exit(code || 1);
  });
}

launch([], 1);
