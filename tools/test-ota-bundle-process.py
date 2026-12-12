"""功能：只在本轮私有根运行真实Bootstrap和临时HTTP；参数：根、候选程序和场景；返回值：隔离断言。"""
import argparse
import hashlib
import json
import os
from pathlib import Path
import struct
import subprocess
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import uuid


def digest(path):
    """功能：计算测试文件摘要；参数：文件路径；返回值：小写SHA256。"""
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def hidden(executable, argument, root):
    """功能：使用PowerShell隐藏启动本次临时程序并等待；参数：程序、固定参数、根；返回值：退出码。"""
    environment = dict(os.environ, QUOTA_PROCESS_EXE=str(executable), QUOTA_PROCESS_ARG=argument, QUOTA_PROCESS_ROOT=str(root))
    command = "$p=Start-Process -FilePath $env:QUOTA_PROCESS_EXE -ArgumentList $env:QUOTA_PROCESS_ARG -WorkingDirectory $env:QUOTA_PROCESS_ROOT -WindowStyle Hidden -PassThru -Wait;exit $p.ExitCode"
    shell = Path(os.environ['WINDIR']) / 'System32/WindowsPowerShell/v1.0/powershell.exe'
    return subprocess.run([str(shell), '-NoProfile', '-Command', command], env=environment, timeout=360, check=False).returncode


def main():
    """功能：编排签名、回环协议和两个真实程序替换验收；参数：命令行；返回值：无，失败抛异常。"""
    parser = argparse.ArgumentParser()
    for name in ('root', 'candidate', 'node', 'task-name', 'scenario'):
        parser.add_argument('--' + name, required=True)
    args = parser.parse_args()
    root, candidate = Path(args.root).resolve(), Path(args.candidate).resolve()
    # 仅接受本工具生成的随机临时根，不能把正式安装根传入以执行测试。
    if root.name not in ('success', 'rollback') or not root.parent.name.startswith('quota-bundle-process-') or not root.is_relative_to(Path(os.environ['TEMP']).resolve()):
        raise ValueError('private_fixture_root_required')
    if not args.task_name.startswith('QuotaBundleProcess-') or args.scenario != root.name:
        raise ValueError('fixture_identity_mismatch')
    updater = bytearray((candidate / 'CodexQuotaUpdater.exe').read_bytes())
    if args.scenario == 'rollback':
        # 故障注入只改变候选副本的PE机器类型，签名绑定注入后字节；生产健康检查必须拒绝并恢复两份旧程序。
        pe = struct.unpack_from('<I', updater, 0x3c)[0]
        struct.pack_into('<H', updater, pe + 4, 0x14c)
    payloads = {'collector': (candidate / 'CodexQuotaCollector.exe').read_bytes(), 'updater': bytes(updater)}
    artifact_directory = root / 'fixture-artifacts'
    artifact_directory.mkdir()
    for name, value in payloads.items():
        (artifact_directory / (name + '.exe')).write_bytes(value)
    signer = r"""
const crypto=require('node:crypto'),fs=require('node:fs'),url=require('node:url'),path=require('node:path');
(async()=>{const root=process.argv[1],modulePath=process.argv[2],keys=crypto.generateKeyPairSync('rsa',{modulusLength:3072}),jwk=keys.publicKey.export({format:'jwk'});
const {signRelease}=await import(url.pathToFileURL(modulePath));const now=Math.floor(Date.now()/1000);
const envelope=signRelease(fs.readFileSync(path.join(root,'fixture-artifacts/collector.exe')),keys.privateKey,{release_seq:1,version:'1.0.9',key_id:'process-fixture',issued_at:now-1,expires_at:now+3600},fs.readFileSync(path.join(root,'fixture-artifacts/updater.exe')));
console.log(JSON.stringify({envelope,trust:{key_id:'process-fixture',modulus:Buffer.from(jwk.n,'base64url').toString('base64'),exponent:Buffer.from(jwk.e,'base64url').toString('base64')}}));})();
"""
    signed = json.loads(subprocess.check_output([args.node, '-e', signer, str(root), str(Path(__file__).resolve().parent / 'build-ota-release.mjs')], text=True, encoding='utf-8', timeout=30))
    manifest = json.loads(signed['envelope']['manifest'])
    (root / 'ota.trust.json').write_text(json.dumps(signed['trust']), encoding='utf-8')
    bootstrap = root / 'bin/CodexQuotaBootstrap.exe'
    (root / 'ota/bootstrap.json').write_text(json.dumps({'protocol': 2, 'sha256': digest(bootstrap)}), encoding='utf-8')
    job_id = str(uuid.uuid4())
    history, failures, terminal = [], [], []

    class Handler(BaseHTTPRequestHandler):
        """功能：仅实现固定回环OTA协议并检查合成令牌；参数：HTTP请求；返回值：JSON或签名程序字节。"""
        def log_message(self, format, *arguments):
            """功能：禁止默认请求日志；参数：格式和参数；返回值：无。"""
            return

        def reply(self, code, value):
            """功能：返回有界响应；参数：状态码和JSON或字节；返回值：无。"""
            data = value if isinstance(value, bytes) else json.dumps(value).encode('utf-8')
            self.send_response(code)
            self.send_header('Content-Type', 'application/octet-stream' if isinstance(value, bytes) else 'application/json')
            self.send_header('Content-Length', str(len(data)))
            self.end_headers()
            self.wfile.write(data)

        def authorized(self):
            """功能：核对本轮合成令牌；参数：无；返回值：是否允许请求。"""
            if self.headers.get('x-quota-token') != 'fixture-token':
                failures.append('wrong_synthetic_token')
                self.reply(401, {'error': 'bad_token'})
                return False
            return True

        def do_POST(self):
            """功能：固定poll与ack协议；参数：HTTP请求；返回值：响应并保存脱敏断言事实。"""
            if not self.authorized():
                return
            length = int(self.headers.get('Content-Length', '0'))
            if length < 1 or length > 16384:
                self.reply(400, {'error': 'bad_body'})
                return
            body = json.loads(self.rfile.read(length))
            history.append({'path': self.path, 'body': body})
            if self.path == '/api/client/ota/poll':
                cap = body.get('capability', {})
                if cap.get('protocol') != 1 or cap.get('independent_poll') != 1 or cap.get('bundle_protocol') != 2:
                    failures.append('bundle_capability_not_verified')
                    self.reply(400, {'error': 'bad_capability'})
                    return
                job = None if terminal else {'job_id': job_id, 'client_id': 'process-' + job_id, 'seq': 1, 'recover': 0, 'download_path': '/api/client/ota/download/' + job_id, **signed['envelope']}
                self.reply(200, {'ok': True, 'job': job, 'installed_release': None})
            elif self.path == '/api/client/ota/ack' and body.get('job_id') == job_id and body.get('state') in ('pending', 'verified', 'waiting_exit', 'checking', 'installed', 'failed', 'rolled_back'):
                if body['state'] in ('installed', 'failed', 'rolled_back'):
                    terminal.append(body['state'])
                self.reply(200, {'ok': True})
            else:
                failures.append('unexpected_post')
                self.reply(404, {'error': 'unknown_route'})

        def do_GET(self):
            """功能：固定双文件下载并拒绝任意路径；参数：请求；返回值：签名绑定字节。"""
            if not self.authorized():
                return
            routes = {'/api/client/ota/download/' + job_id: 'collector', '/api/client/ota/download/' + job_id + '/updater': 'updater'}
            name = routes.get(self.path)
            if not name:
                failures.append('unexpected_download')
                self.reply(404, {'error': 'unknown_artifact'})
                return
            history.append({'path': self.path})
            self.reply(200, payloads[name])

    server = ThreadingHTTPServer(('127.0.0.1', 0), Handler)
    server.daemon_threads = True
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    config = {'client_id': 'process-' + job_id, 'server_url': 'http://127.0.0.1:' + str(server.server_port), 'task_name': args.task_name}
    (root / 'config.json').write_text(json.dumps(config), encoding='utf-8')
    (root / 'resident.schedule.json').write_text('{"interval_minutes":5}', encoding='utf-8')
    protected = {name: (root / name).read_bytes() for name in ('config.json', 'token.bin', 'token.lm.bin', 'resident.schedule.json')}
    before = {name: digest(root / ('bin/CodexQuota' + name + '.exe')) for name in ('Collector', 'Updater', 'Bootstrap')}
    try:
        code = hidden(bootstrap, '--apply', root)
        assert code == 0, ('bootstrap_exit', code)
        state = json.loads((root / 'ota/state.json').read_text(encoding='utf-8-sig'))
        expected = 'installed' if args.scenario == 'success' else 'rolled_back'
        assert state['phase'] == expected, ('terminal_phase', state)
        assert state['was_running'] is False and state['recover'] is False
        assert state['highest_seq'] == 1
        assert not failures, failures
        assert expected in terminal, ('terminal_ack_missing', terminal)
        for name, value in protected.items():
            assert (root / name).read_bytes() == value, ('identity_or_config_changed', name)
        assert digest(bootstrap) == before['Bootstrap'], 'bootstrap_changed'
        for name, field in (('Collector', 'sha256'), ('Updater', 'updater_sha256')):
            actual = digest(root / ('bin/CodexQuota' + name + '.exe'))
            assert actual == (manifest[field] if args.scenario == 'success' else before[name]), ('program_hash', name)
        assert any(event['path'].endswith('/updater') for event in history), 'updater_not_downloaded'
        assert any(event.get('body', {}).get('installed', {}).get('updater_version') == '1.0.8' for event in history), 'old_updater_stage_not_observed'
        if args.scenario == 'success':
            assert hidden(root / 'bin/CodexQuotaUpdater.exe', '--stage', root) == 0, 'new_updater_stage_failed'
            assert any(event.get('body', {}).get('installed', {}).get('updater_version') == '1.0.9' for event in history), 'new_updater_runtime_not_observed'
        (root / 'fixture-result.json').write_text(json.dumps({'scenario': args.scenario, 'exit': code, 'phase': state['phase'], 'bootstrap_unchanged': True, 'events': history}, indent=2), encoding='utf-8')
        print('PASS real-process scenario=' + args.scenario + ';phase=' + expected + ';bootstrap_unchanged=true;collector_not_started=true')
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=5)


if __name__ == '__main__':
    main()
