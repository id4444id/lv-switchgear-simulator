#!/usr/bin/python3
"""Install the current checkout's launcher for the current Linux desktop user."""
import os
from pathlib import Path
import shutil
import subprocess
import time

ROOT = Path(__file__).resolve().parents[1]
home = Path.home()
result = subprocess.run(['/usr/bin/xdg-user-dir', 'DESKTOP'], capture_output=True, text=True, check=True)
desktop = Path(result.stdout.strip())
if not desktop.is_absolute():
    raise SystemExit('无法确定真实 Linux 桌面目录。')
applications = home/'.local/share/applications'
icons = home/'.local/share/icons/hicolor/scalable/apps'
for directory in [desktop, applications, icons]:
    directory.mkdir(parents=True, exist_ok=True)
icon = icons/'lv-switchgear-simulator.svg'
shutil.copyfile(ROOT/'scripts/desktop/配电仿真.svg', icon)

def quote(value):
    # Desktop Entry Exec quoting, not shell quoting. Escape literal field-code %.
    return '"'+str(value).replace('\\', '\\\\').replace('"', '\\"').replace('`', '\\`').replace('$', '\\$').replace('%', '%%')+'"'

entry = (ROOT/'scripts/desktop/lv-switchgear-simulator.desktop.in').read_text()
entry = entry.replace('@LAUNCHER@', quote(ROOT/'scripts/launch-desktop.py')).replace('@ROOT@', str(ROOT)).replace('@ICON@', str(icon))
for target in [desktop/'配电仿真.desktop', applications/'lv-switchgear-simulator.desktop']:
    if target.exists() and target.read_text() != entry:
        backups = home/'.local/state/switchgear-simulator/desktop-entry-backups'
        backups.mkdir(parents=True, exist_ok=True)
        backup = backups/(target.name+'.backup-'+str(time.time_ns()))
        shutil.copy2(target, backup)
        print('保留已有入口：'+str(backup))
    target.write_text(entry)
    target.chmod(0o755)
    subprocess.run(['/usr/bin/desktop-file-validate', str(target)], check=True)
    if target.parent == desktop:
        trust = subprocess.run(['/usr/bin/gio', 'set', str(target), 'metadata::trusted', 'true'], capture_output=True, text=True)
        if trust.returncode:
            print('桌面元数据未能标记可信，请右键入口选择“允许启动”：'+trust.stderr.strip())
    print('已安装：'+str(target))
if shutil.which('update-desktop-database'):
    subprocess.run(['update-desktop-database', str(applications)], check=True)
