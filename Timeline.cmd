@echo off
rem Opens the Timeline app in Microsoft Edge in its own app window.
rem Falls back to the default browser if Edge cannot be started.
start "" msedge --app="file:///%~dp0index.html" 2>nul || start "" "%~dp0index.html"
