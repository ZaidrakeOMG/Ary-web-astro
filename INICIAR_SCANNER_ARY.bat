@echo off
cd /d "%~dp0"
if not exist "dist\scanner\index.html" (
  echo Compila primero con npm ci y npm run build.
  pause
  exit /b 1
)
if not defined ARY_SCANNER_ROOT set "ARY_SCANNER_ROOT=%LOCALAPPDATA%\ARY\Scanner"
if not defined ARY_SCANNER_KEY (
  echo Configura ARY_SCANNER_KEY como variable de usuario de Windows, minimo 16 caracteres.
  echo Abre una nueva consola despues de configurarla.
  pause
  exit /b 1
)
echo Abre http://127.0.0.1:8787/scanner/ en el navegador.
node server\ary-scanner.mjs
pause
