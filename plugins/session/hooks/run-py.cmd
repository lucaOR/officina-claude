: << 'CMDBLOCK'
@echo off
REM Runs one of the plugin's Python scripts with the Python this machine has.
REM Usage: run-py.cmd <script path relative to the plugin root> [args...]
REM
REM This file is a sh/cmd polyglot. cmd.exe reads the first line as a label and
REM runs this batch half. sh reads it as a here-document fed to the no-op ":",
REM which skips the batch half and runs the sh half below CMDBLOCK.
REM The canonical copy is tools/run-py.cmd in officina-claude; each plugin
REM ships an identical copy in hooks/run-py.cmd.
REM
REM The file has LF line endings, so the batch half uses no labels and no goto:
REM cmd.exe finds labels unreliably in an LF-only file.
REM
REM PYTHONUTF8=1 makes Python read and write files and pipes as UTF-8 on Windows,
REM where the default would be the ANSI code page.
REM
REM Python is found by full path through where.exe with $PATH:, so that neither
REM py.exe nor python.exe can come from the current directory. The py launcher
REM comes first because python.exe on PATH may be the Microsoft Store alias,
REM which only prints an install hint.
setlocal
set "PYTHONUTF8=1"
set "PY="
set "PYARG="
if defined SystemRoot for /f "delims=" %%P in ('"%SystemRoot%\System32\where.exe" $PATH:py.exe 2^>nul') do if not defined PY set "PY=%%P"
if defined PY set "PYARG=-3"
if not defined PY if defined SystemRoot for /f "delims=" %%P in ('"%SystemRoot%\System32\where.exe" $PATH:python.exe 2^>nul') do if not defined PY set "PY=%%P"
if not defined PY echo run-py.cmd: no Python found on PATH; install Python 3 from python.org 1>&2
if not defined PY exit /b 1
REM Run Python outside any parenthesized block: cmd expands %ERRORLEVEL% inside a
REM block when it parses the block, which would lose the script's exit code.
"%PY%" %PYARG% "%~dp0..\%~1" %2 %3 %4 %5 %6 %7 %8 %9
exit /b %ERRORLEVEL%
CMDBLOCK

# sh half: macOS, Linux, and Git Bash or MSYS2 on Windows.
# $0 is split on its last / or \ instead of calling dirname, which saves a fork.
case "$0" in
  */*|*\\*) dir="${0%[/\\]*}" ;;
  *) dir="." ;;
esac
script="$dir/../$1"
shift
export PYTHONUTF8=1
case "${OSTYPE:-}" in
  msys*|cygwin*)
    # Under Git Bash, python3 on PATH is often the Microsoft Store alias.
    if command -v py >/dev/null 2>&1; then exec py -3 "$script" "$@"; fi
    exec python "$script" "$@" ;;
esac
exec python3 "$script" "$@"
