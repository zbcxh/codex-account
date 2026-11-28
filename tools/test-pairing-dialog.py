"""功能：提供临时配对服务并执行窗口回归。参数：无。返回：失败时非零退出。"""
import http.server
import json
import os
import pathlib
import subprocess
import threading


class PairingFixture(http.server.BaseHTTPRequestHandler):
    """功能：提供固定配对响应。参数：HTTP请求。返回：合成令牌或错误。"""

    def log_message(self, *args):
        """功能：抑制服务日志。参数：默认日志参数。返回：无。"""
        pass

    def do_POST(self):
        """功能：验证请求并返回合成结果。参数：无。返回：无。"""
        assert self.headers['x-quota-bootstrap'] == 'a' * 32
        body = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        assert body == {'client_id': 'fixture-client'}
        errors = {'used': 'pairing_code_used', 'unavailable': 'pairing_code_unavailable',
                  'bad': 'bad_pairing_code', 'unknown': 'secret-fixture'}
        case = self.path[1:]
        status = 200 if case == 'ok' else 403
        response = json.dumps({'token': 'b' * 48} if case == 'ok' else {'error': errors.get(case)})
        if case == 'invalid':
            response = 'secret-fixture'
        if case == 'redirect':
            status = 307
            response = ''
        self.send_response(status)
        self.send_header('Content-Type', 'application/json')
        self.end_headers()
        self.wfile.write(response.encode())


with http.server.ThreadingHTTPServer(('127.0.0.1', 0), PairingFixture) as server:
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        shell = pathlib.Path(os.environ['WINDIR']) / 'System32/WindowsPowerShell/v1.0/powershell.exe'
        subprocess.run([str(shell), '-NoProfile', '-STA', '-File',
                        str(pathlib.Path(__file__).with_suffix('.ps1')),
                        '-BaseUri', f'http://127.0.0.1:{server.server_port}'], check=True, timeout=60)
    finally:
        server.shutdown()
        thread.join()
