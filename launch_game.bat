@echo off
setlocal
cd /d "%~dp0"

cargo build --release --offline --bin viewer_bridge --target-dir target\g1
if errorlevel 1 (
  echo Genesis bridge build failed. Check that Rust and Cargo are installed.
  pause
  exit /b 1
)

set "GENESIS_VIEWER_BRIDGE=%CD%\target\g1\release\viewer_bridge.exe"
if "%GENESIS_VIEWER_PORT%"=="" set "GENESIS_VIEWER_PORT=18767"
echo Genesis game server starting on http://127.0.0.1:%GENESIS_VIEWER_PORT%/game
node viewer\server.mjs
if errorlevel 1 pause
