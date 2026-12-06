#!/usr/bin/python3
"""No-browser acceptance checks; never stop or replace an existing user service."""
import concurrent.futures
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import importlib.util
import json
import os
from pathlib import Path
import signal
import shutil
import socket
import pty
import time
import sys
import subprocess
import tempfile
import threading
import unittest
from urllib.request import urlopen
from urllib.error import HTTPError

sys.dont_write_bytecode = True

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT/'scripts/launch-desktop.py'


def free_port():
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        return sock.getsockname()[1]


class LauncherTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix='switchgear-launch-test-')
        self.state = Path(self.temp.name)/'state'
        self.port = free_port()

    def tearDown(self):
        record = self.state/'server.json'
        if record.exists():
            state = json.loads(record.read_text())
            try:
                with urlopen(f'http://127.0.0.1:{state["port"]}/__switchgear_launcher_health__', timeout=2) as response:
                    live = json.load(response)
                # Kill only the independently launched diagnostic child, never a user service.
                if live['pid'] == state['pid'] and live['root'] == str(ROOT):
                    os.kill(live['pid'], signal.SIGTERM)
            except OSError:
                pass
        self.temp.cleanup()

    def invoke(self, *extra):
        result = subprocess.run(['/usr/bin/python3', str(SCRIPT), '--state-dir', str(self.state), '--port', str(self.port), '--no-open', *extra], capture_output=True, text=True, timeout=30, env={'HOME':str(Path.home()),'PATH':'/usr/bin:/bin','LANG':'C.UTF-8'})
        print(result.stdout, end='')
        self.assertEqual(result.returncode, 0, result.stderr+result.stdout)
        self.assertNotIn('Exception ignored', result.stderr)
        return result

    def test_cold_daemon_survives_launcher_and_serves_spa(self):
        self.invoke()
        initial = json.loads((self.state/'server.json').read_text())
        url = f'http://127.0.0.1:{initial["port"]}'
        # Parent launcher is gone: detached daemon still serves the complete app.
        with urlopen(url+'/training/S1_T1_MAINT_TO_T2?mode=demo') as response:
            self.assertEqual(response.read(), (ROOT/'frontend/dist/index.html').read_bytes())
        with self.assertRaises(HTTPError) as raised:
            urlopen(url+'/assets/missing-real-file.js')
        self.assertEqual(raised.exception.code,404)
        raised.exception.close()

    def test_repeat_parallel_and_health(self):
        self.invoke()
        initial = json.loads((self.state/'server.json').read_text())
        with concurrent.futures.ThreadPoolExecutor(max_workers=3) as executor:
            list(executor.map(lambda _: self.invoke(), range(3)))
        self.assertEqual(initial, json.loads((self.state/'server.json').read_text()))
        report = json.loads(self.invoke('--health').stdout)
        self.assertTrue(report['healthy'])
        self.assertTrue(report['managed'])

    def test_foreign_port_untouched_and_fallback_loopback(self):
        class Foreign(BaseHTTPRequestHandler):
            def do_GET(self):
                body=b'unrelated-existing-user-service'
                self.send_response(200)
                self.end_headers()
                self.wfile.write(body)
            def log_message(self,*args):
                pass
        server=ThreadingHTTPServer(('127.0.0.1',self.port),Foreign)
        thread=threading.Thread(target=server.serve_forever,daemon=True)
        thread.start()
        try:
            self.invoke()
            record=json.loads((self.state/'server.json').read_text())
            self.assertNotEqual(record['port'],self.port)
            with urlopen(f'http://127.0.0.1:{self.port}/') as response:
                self.assertEqual(response.read(),b'unrelated-existing-user-service')
            # Linux /proc provides the actual bind, not a claimed host string.
            with urlopen(f'http://127.0.0.1:{record["port"]}/__switchgear_launcher_health__') as response:
                self.assertEqual(json.load(response)['root'],str(ROOT))
            matches=[]
            for table in ['tcp','tcp6']:
                for line in Path('/proc/net/'+table).read_text().splitlines()[1:]:
                    fields=line.split()
                    if int(fields[1].split(':')[1],16)==record['port'] and fields[3]=='0A':matches.append(fields[1])
            self.assertEqual(matches,[f'0100007F:{record["port"]:04X}'])
            print('Foreign service preserved; actual listening address:',matches)
        finally:
            server.shutdown()
            server.server_close()

    def test_async_opener_survives_terminal_session_exit(self):
        spec=importlib.util.spec_from_file_location('desktop_opener',SCRIPT)
        module=importlib.util.module_from_spec(spec);spec.loader.exec_module(module)
        done=Path(self.temp.name)/'browser-delivered'
        metadata=Path(self.temp.name)/'opener-session.json'
        opener=Path(self.temp.name)/'xdg-open-fixture'
        late_code=f"import time;from pathlib import Path;time.sleep(.3);Path({str(done)!r}).write_text('delivered')"
        opener.write_text('#!/usr/bin/python3\nimport subprocess,os,json\nfrom pathlib import Path\n'
            +f'p=subprocess.Popen(["/usr/bin/python3","-c",{late_code!r}])\n'
            +f'Path({str(metadata)!r}).write_text(json.dumps({{"child":p.pid,"opener":os.getpid(),"session":os.getsid(0)}}))\n')
        opener.chmod(0o755)
        terminal,master=pty.fork()
        if terminal==0:
            try:
                module.shutil.which=lambda name:str(opener)
                module.open_browser('http://127.0.0.1/fixture-only')
                os._exit(0)
            except BaseException:os._exit(1)
        _,status=os.waitpid(terminal,0)
        os.close(master)  # Actual PTY closure, not a mocked subprocess assertion.
        self.assertEqual(os.waitstatus_to_exitcode(status),0)
        deadline=time.monotonic()+2
        while not done.exists() and time.monotonic()<deadline:time.sleep(.02)
        self.assertTrue(done.exists(),'asynchronous browser delivery died with the launch terminal')
        details=json.loads(metadata.read_text())
        self.assertEqual(details['session'],details['opener'])
        self.assertNotEqual(details['session'],terminal)
        print('Real PTY closed; delayed opener child delivered in independent session PASS')

    def test_build_failure_is_visible_logged_and_does_not_start_server(self):
        fixture=Path(self.temp.name)/'failed-fixture'
        for directory in ['scripts','frontend/node_modules','sim-core/node_modules']:
            (fixture/directory).mkdir(parents=True)
        shutil.copyfile(SCRIPT,fixture/'scripts/launch-desktop.py')
        (fixture/'scripts/sync-config.mjs').write_text('// fixture only')
        (fixture/'frontend/index.html').write_text('input')
        (fixture/'frontend/package.json').write_text(json.dumps({'scripts':{'build':'node -e "process.exit(7)"'}}))
        result=subprocess.run(['/usr/bin/python3',str(fixture/'scripts/launch-desktop.py'),'--no-open','--state-dir',str(self.state)],capture_output=True,text=True,timeout=20,env={'HOME':str(Path.home()),'PATH':'/usr/bin:/bin','LANG':'C.UTF-8'})
        self.assertEqual(result.returncode,1)
        self.assertIn('启动失败',result.stdout)
        self.assertIn('详细日志',result.stdout)
        self.assertIn('process.exit(7)',(self.state/'launcher.log').read_text())
        self.assertFalse((self.state/'server.json').exists())
        print('Actual failing npm fixture: visible error + persistent log + no server PASS')

    def test_first_build_then_unchanged_reuse_then_source_change(self):
        spec=importlib.util.spec_from_file_location('desktop_launcher',SCRIPT)
        module=importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        fixture=Path(self.temp.name)/'fixture'
        for directory in ['frontend/src','frontend/public','frontend/node_modules','sim-core/src','sim-core/config-data','sim-core/dist','sim-core/node_modules','scripts']:(fixture/directory).mkdir(parents=True)
        (fixture/'frontend/index.html').write_text('build input')
        (fixture/'scripts/sync-config.mjs').write_text('// fixture only')
        # Execute REAL npm+node on an isolated small build fixture, not a mocked success.
        (fixture/'frontend/package.json').write_text(json.dumps({'scripts':{'build':'node build.cjs'}}))
        (fixture/'frontend/build.cjs').write_text("const fs=require('fs');fs.mkdirSync('dist/assets',{recursive:true});fs.writeFileSync('dist/assets/app-123.js','console.log(1)');fs.writeFileSync('dist/index.html','<script src=\"/assets/app-123.js\"></script>');fs.appendFileSync('build-count','1');")
        state=fixture/'state';state.mkdir()
        module.ROOT=fixture;module.DIST=fixture/'frontend/dist'
        module.prepare_build(state)
        self.assertEqual((fixture/'frontend/build-count').read_text(),'1')
        module.prepare_build(state)
        self.assertEqual((fixture/'frontend/build-count').read_text(),'1')
        (fixture/'frontend/src/change.ts').write_text('export const updated=true;')
        module.prepare_build(state)
        self.assertEqual((fixture/'frontend/build-count').read_text(),'11')
        self.assertIn('首次准备', (ROOT/'scripts/launch-desktop.py').read_text())


if __name__=='__main__':
    unittest.main(verbosity=2)
