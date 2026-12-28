@echo off
chcp 65001 >nul
cd /d "%~dp0"
echo 正在启动 TickFlow 本地待办工具...
start "" http://127.0.0.1:3456
node --no-warnings server.js
