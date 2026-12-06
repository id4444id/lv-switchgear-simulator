#!/usr/bin/python3
"""Local-only, dependency-free desktop supervisor for the switchgear simulator."""
import argparse
import fcntl
import hashlib
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import time
from urllib.error import URLError
from urllib.parse import unquote, urlsplit
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parents[1]
DIST = ROOT / 'frontend/dist'
APP_ID = hashlib.sha256(str(ROOT).encode()).hexdigest()[:20]
HEALTH = '/__switchgear_launcher_health__'
DEFAULT_STATE = Path(os.environ.get('XDG_STATE_HOME', str(Path.home() / '.local/state'))) / 'switchgear-simulator' / APP_ID


def emit(message):
    print(time.strftime('[%H:%M:%S] ')+message, flush=True)


def write_json(path, value):
    temporary = path.with_suffix('.tmp')
    temporary.write_text(json.dumps(value, ensure_ascii=False, indent=2)+'\n')
    temporary.replace(path)


def read_json(path):
    try:
        value = json.loads(path.read_text())
        return value if isinstance(value, dict) else {}
    except (OSError, ValueError):
        return {}


def inputs():
    files = set()
    for directory in ['frontend/src', 'frontend/public', 'sim-core/src', 'sim-core/config-data', 'sim-core/dist']:
        files.update(p for p in (ROOT/directory).rglob('*') if p.is_file())
    for directory in [ROOT, ROOT/'frontend', ROOT/'sim-core']:
        for pattern in ['package*.json', 'tsconfig*.json', 'vite.config.*']:
            files.update(directory.glob(pattern))
    files.add(ROOT/'frontend/index.html')
    files.add(ROOT/'scripts/sync-config.mjs')
    return sorted(files)


def fingerprint():
    digest = hashlib.sha256()
    latest = 0
    for path in inputs():
        digest.update(str(path.relative_to(ROOT)).encode()+b'\0')
        digest.update(path.read_bytes())
        latest = max(latest, path.stat().st_mtime_ns)
    return digest.hexdigest(), latest


def valid_dist():
    index = DIST/'index.html'
    if not index.is_file():
        return False
    references = re.findall(r'(?:src|href)="(/assets/[^"?#]+)', index.read_text())
    return bool(references) and all((DIST/path.lstrip('/')).is_file() for path in references)


def node_environment():
    candidates = [os.environ.get('LV_SIM_NODE'), '/opt/codex-desktop/resources/node-runtime/bin/node', shutil.which('node'), '/usr/bin/node']
    for candidate in candidates:
        if candidate and Path(candidate).is_file() and os.access(candidate, os.X_OK):
            node = Path(candidate).resolve()
            npm = node.parent/'npm'
            version = subprocess.run([str(node), '--version'], capture_output=True, text=True, timeout=5)
            numbers = re.match(r'v(\d+)\.(\d+)', version.stdout)
            major, minor = map(int, numbers.groups()) if numbers else (0, 0)
            compatible = major > 22 or (major == 22 and minor >= 12) or (major == 20 and minor >= 19)
            if npm.exists() and compatible:
                env = dict(os.environ)
                env['PATH'] = str(node.parent)+':/usr/local/bin:/usr/bin:/bin'
                return str(npm), env
    raise RuntimeError('未找到 Node.js/npm。请安装 Node.js 20.19+，或设置 LV_SIM_NODE 为 node 的绝对路径。')


def run_logged(command, env):
    with subprocess.Popen(command, cwd=ROOT, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, errors='replace') as process:
        for line in process.stdout:
            print(line, end='', flush=True)
        if process.wait():
            raise subprocess.CalledProcessError(process.returncode, command)


def prepare_build(state):
    signature, latest = fingerprint()
    manifest = read_json(state/'build.json')
    index = DIST/'index.html'
    index_hash = hashlib.sha256(index.read_bytes()).hexdigest() if index.is_file() else None
    recorded = manifest.get('inputs') == signature and manifest.get('index') == index_hash
    # Adopt a complete externally built release only when all known inputs precede it.
    externally_fresh = not manifest and valid_dist() and index.stat().st_mtime_ns >= latest
    if valid_dist() and (recorded or externally_fresh):
        emit('构建产物已就绪，快速复用。')
    else:
        npm, env = node_environment()
        emit('首次准备或源码已变化，正在构建；详细进度同步记录至启动日志。')
        for directory in ['sim-core', 'frontend']:
            if not (ROOT/directory/'node_modules').is_dir():
                emit('安装 '+directory+' 依赖……')
                run_logged([npm, '--prefix', str(ROOT/directory), 'ci'], env)
        run_logged([npm, '--prefix', str(ROOT/'frontend'), 'run', 'build'], env)
        if not valid_dist():
            raise RuntimeError('构建结束但缺少完整前端产物，请查看日志。')
        signature, _ = fingerprint()
        index_hash = hashlib.sha256(index.read_bytes()).hexdigest()
    write_json(state/'build.json', {'inputs': signature, 'index': index_hash})


def fetch(url, limit=4_000_000):
    with urlopen(url, timeout=1.2) as response:
        data = response.read(limit+1)
        if len(data) > limit:
            raise ValueError('response too large')
        return data


def identity(port):
    try:
        data = json.loads(fetch(f'http://127.0.0.1:{port}'+HEALTH))
        if isinstance(data, dict) and data.get('appId') == APP_ID and data.get('root') == str(ROOT):
            return data
    except (OSError, ValueError, URLError):
        pass
    return None


def same_release(port):
    """Unmanaged Vite is reusable only after byte-identical index AND hashed assets."""
    try:
        index = (DIST/'index.html').read_bytes()
        if fetch(f'http://127.0.0.1:{port}/') != index:
            return False
        paths = re.findall(r'(?:src|href)="(/assets/[^"?#]+)', index.decode())
        if not paths:
            return False
        for path in paths:
            local = DIST/path.lstrip('/')
            if fetch(f'http://127.0.0.1:{port}'+path, max(4_000_000, local.stat().st_size)) != local.read_bytes():
                return False
        return True
    except (OSError, ValueError, URLError):
        return False


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(DIST), **kwargs)

    def do_GET(self):
        if urlsplit(self.path).path == HEALTH:
            body = json.dumps({'appId': APP_ID, 'root': str(ROOT), 'pid': os.getpid(), 'port': self.server.server_port}).encode()
            self.send_response(200)
            self.send_header('Content-Type', 'application/json')
            self.send_header('Content-Length', str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        pathname = unquote(urlsplit(self.path).path)
        if not Path(pathname).suffix and not (DIST/pathname.lstrip('/')).is_file():
            self.path = '/index.html'
        super().do_GET()

    def end_headers(self):
        self.send_header('Cache-Control', 'no-cache')
        super().end_headers()

    def log_message(self, format, *args):
        # Retain actionable HTTP errors without a log line for every static asset.
        if str(args[1]) not in ['200', '304']:
            super().log_message(format, *args)


def serve(state, port):
    with (state/'server.lock').open('a') as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            return
        # Binding happens in this persistent process, eliminating a parent probe/bind race.
        for candidate in list(range(port, min(port+20, 65536)))+[0]:
            try:
                server = ThreadingHTTPServer(('127.0.0.1', candidate), Handler)
                break
            except OSError:
                continue
        else:
            raise RuntimeError('无法绑定本机回环端口。')
        server.daemon_threads = True
        write_json(state/'server.json', {'port': server.server_port, 'pid': os.getpid(), 'appId': APP_ID})
        emit(f'本地服务已启动：http://127.0.0.1:{server.server_port}/（PID {os.getpid()}）')
        server.serve_forever()


def open_browser(url):
    opener = shutil.which('xdg-open') or '/usr/bin/xdg-open'
    # gio/xdg-open acknowledges before its browser client has finished delivery.
    # A Terminal=true desktop window closes as we exit: give the opener and its
    # descendants their own session, with no controlling PTY to receive SIGHUP.
    subprocess.run([opener, url], check=True, stdin=subprocess.DEVNULL,
                   stdout=subprocess.DEVNULL, stderr=subprocess.STDOUT,
                   start_new_session=True, close_fds=True)
    emit('已向默认浏览器发送地址：'+url)


def launch(args):
    state = args.state_dir.expanduser().resolve()
    state.mkdir(parents=True, exist_ok=True, mode=0o700)
    with (state/'launch.lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        if args.health:
            record = read_json(state/'server.json')
            port = record.get('port', args.port)
            found = identity(port)
            if not found and not same_release(port):
                raise RuntimeError('没有找到此项目的健康本地服务。')
            print(json.dumps({'healthy': True, 'url': f'http://127.0.0.1:{port}/', 'managed': bool(found)}, ensure_ascii=False))
            return
        # Mirror all build output to the visible terminal AND the persistent log.
        prepare_build(state)
        record = read_json(state/'server.json')
        port = record.get('port')
        if port and identity(port):
            emit('复用已运行的本项目单实例。')
        elif identity(args.port):
            port = args.port
            emit('复用已确认身份的本项目独立后台服务。')
        else:
            if same_release(args.port):
                emit('首选端口是本项目同版预览；保持原服务，另启独立持久实例。')
            log = (state/'server.log').open('ab', buffering=0)
            process = subprocess.Popen([sys.executable, str(Path(__file__).resolve()), '--serve', '--state-dir', str(state), '--port', str(args.port)], cwd=ROOT, stdin=subprocess.DEVNULL, stdout=log, stderr=subprocess.STDOUT, start_new_session=True, close_fds=True)
            log.close()
            deadline = time.monotonic()+15
            while time.monotonic() < deadline:
                record = read_json(state/'server.json')
                port = record.get('port')
                if port and identity(port):
                    break
                if process.poll() is not None:
                    raise RuntimeError('后台服务启动失败，详见 '+str(state/'server.log'))
                time.sleep(.1)
            else:
                raise RuntimeError('等待后台服务超时，详见 '+str(state/'server.log'))
        url = f'http://127.0.0.1:{port}/'
        emit('就绪：'+url)
        emit('持久日志：'+str(state/'launcher.log')+'；服务日志：'+str(state/'server.log'))
        if not args.no_open:
            open_browser(url)


class Tee:
    def __init__(self, original, logfile):
        self.original, self.logfile = original, logfile
    def write(self, text):
        self.original.write(text)
        self.logfile.write(text)
        self.logfile.flush()
    def flush(self):
        self.original.flush()
        self.logfile.flush()


def main():
    parser = argparse.ArgumentParser(description='配电仿真本机桌面启动器')
    parser.add_argument('--no-open', action='store_true', help='准备/启动并输出URL，不打开浏览器')
    parser.add_argument('--health', action='store_true', help='只读健康检查，不构建、不启动、不打开浏览器')
    parser.add_argument('--port', type=int, default=5173, help='首选端口；占用时自动选择备用回环端口')
    parser.add_argument('--state-dir', type=Path, default=DEFAULT_STATE, help='独立状态/日志目录（诊断使用）')
    parser.add_argument('--serve', action='store_true', help=argparse.SUPPRESS)
    args = parser.parse_args()
    if not 1 <= args.port <= 65535:
        parser.error('端口必须介于1和65535')
    args.state_dir = args.state_dir.expanduser().resolve()
    args.state_dir.mkdir(parents=True, exist_ok=True, mode=0o700)
    if args.serve:
        serve(args.state_dir, args.port)
        return
    with (args.state_dir/'launcher.log').open('a', buffering=1) as logfile:
        original_stdout, original_stderr = sys.stdout, sys.stderr
        sys.stdout, sys.stderr = Tee(sys.stdout, logfile), Tee(sys.stderr, logfile)
        try:
            launch(args)
        except Exception as error:
            emit('启动失败：'+str(error))
            emit('详细日志：'+str(args.state_dir/'launcher.log'))
            if sys.stdin.isatty():
                input('按回车关闭此窗口……')
            sys.exit(1)
        finally:
            sys.stdout, sys.stderr = original_stdout, original_stderr


if __name__ == '__main__':
    main()
