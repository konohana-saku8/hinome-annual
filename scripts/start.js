#!/usr/bin/env node
// 以干净的 Electron 环境启动源码版应用。
// WorkBuddy / 部分 IDE 的终端会注入 ELECTRON_RUN_AS_NODE=1 或 NODE_OPTIONS，
// 这会让 electron.exe 变成纯 Node 进程（窗口不弹出），这里统一剔除后再启动。
const { spawn } = require('child_process');
const path = require('path');

const electron = require('electron'); // node_modules/electron -> electron.exe 路径
const root = path.resolve(__dirname, '..');

const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
delete env.NODE_OPTIONS;

const child = spawn(electron, [root, ...process.argv.slice(2)], {
  stdio: 'inherit',
  env,
  windowsHide: false,
});

child.on('error', err => {
  console.error('启动 Electron 失败：', err.message);
  process.exit(1);
});
child.on('close', code => process.exit(code === null ? 1 : code));
