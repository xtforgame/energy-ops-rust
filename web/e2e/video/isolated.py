"""只給錄影使用的短期資料庫、物件儲存與後端。"""
import os
import secrets
import socket
import subprocess as sp
import time
import urllib.request
from contextlib import contextmanager, ExitStack
from pathlib import Path

WEB = Path(__file__).resolve().parents[2]
BIN = WEB.parent / 'target/debug/energy-ops'


def port():
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        return str(sock.getsockname()[1])


def stop(proc):
    if proc.poll() is None:
        proc.terminate()
        try:
            proc.wait(timeout=8)
        except sp.TimeoutExpired:
            proc.kill()
            proc.wait()


@contextmanager
def isolated(out):
    name = 'eo-video-' + secrets.token_hex(8)
    key = secrets.token_hex(24)
    env = dict(PATH=os.environ['PATH'], HOME=os.environ['HOME'])
    with ExitStack() as stack:
        def service(label, image, internal, settings, *args):
            publish = '127.0.0.1::' + internal
            flags = [v for k in settings for v in ('-e', k)]
            cid = sp.check_output(['docker', 'run', '--rm', '-d', '--name', label,
                                   '-p', publish, *flags, image, *args],
                                  env={**os.environ, **settings}, text=True).strip()
            stack.callback(sp.run, ['docker', 'rm', '-f', cid], stdout=sp.DEVNULL)
            return sp.check_output(['docker', 'port', cid, internal], text=True).strip()

        def sql(statement):
            return sp.check_output(['docker', 'exec', name, 'psql', '-U', 'energy',
                                    '-d', 'eo_video', '-v', 'ON_ERROR_STOP=1', '-qAt',
                                    '-c', statement], text=True).strip()

        db = service(name, 'postgres:18', '5432', dict(
            POSTGRES_USER='energy', POSTGRES_DB='eo_video', POSTGRES_PASSWORD=key))
        storage = service(name + '-files', 'minio/minio:RELEASE.2025-04-22T22-12-26Z',
                          '9000', dict(MINIO_ROOT_USER='video', MINIO_ROOT_PASSWORD=key),
                          'server', '/data')
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))

        def ready(url, processes=()):
            for _ in range(90):
                if any(p.poll() is not None for p in processes):
                    raise RuntimeError('服務已退出，請查閱錄影資料夾的日誌')
                try:
                    with opener.open(url, timeout=1):
                        return
                except OSError:
                    time.sleep(1)
            raise RuntimeError('服務未就緒 ' + url)

        ready('http://' + storage + '/minio/health/ready')
        for _ in range(60):
            if sp.run(['docker', 'exec', name, 'pg_isready', '-h', '127.0.0.1',
                       '-U', 'energy', '-d', 'eo_video'], stdout=sp.DEVNULL).returncode == 0:
                break
            time.sleep(1)
        else:
            raise RuntimeError('Postgres 未就緒')

        def launch(log, settings, *args):
            stream = stack.enter_context((out / log).open('w'))
            proc = sp.Popen([str(BIN), *args], env={**env, **settings}, cwd=out,
                            stdout=stream, stderr=sp.STDOUT)
            stack.callback(stop, proc)
            return proc

        tpr = port()
        fake = launch('fake.log', {}, 'fake-tpr', tpr, '100000')
        api = port()
        base = 'http://127.0.0.1:' + api
        server = launch('server.log', dict(
            EO_DATABASE_URL=f'postgres://energy:{key}@{db}/eo_video',
            EO_S3_ENDPOINT='http://' + storage, EO_S3_REGION='us-east-1',
            EO_S3_BUCKET='energy-files', EO_S3_ACCESS_KEY='video', EO_S3_SECRET_KEY=key,
            EO_HTTP_HOST='127.0.0.1', EO_HTTP_PORT=api, EO_WEB_DIR=str(WEB / 'dist'),
            EO_TPR_URL='http://127.0.0.1:' + tpr, EO_RECOGNITION_TICK_SECS='2',
            EO_BOOTSTRAP_ADMIN_USER='admin@example.com', EO_BOOTSTRAP_ADMIN_PASSWORD=key,
            EO_DEMO_SEED='1', EO_DEMO_SAMPLE_BILLS='0'))
        ready(base + '/health', (server, fake))
        org = sql("SELECT id FROM tbl_organization WHERE unique_name LIKE '%demo%' ORDER BY id LIMIT 1")
        if not org.isdigit():
            raise RuntimeError('找不到示範組織')
        # 只清理本次容器中預置的示範案例，保留組織與角色。
        for table in ('station', 'landowner', 'contract', 'bill', 'workflow_execution',
                      'workflow_task', 'installment', 'payout_record', 'notification', 'calendar_event'):
            table = 'tbl_energy_' + table
            cols = sql(f"SELECT column_name FROM information_schema.columns WHERE table_name='{table}'")
            if 'deleted_at' in cols.splitlines():
                sql(f'UPDATE {table} SET deleted_at=now() WHERE deleted_at IS NULL')
            elif cols and table in ('tbl_energy_notification', 'tbl_energy_calendar_event'):
                sql(f'DELETE FROM {table}')
        yield dict(E2E_BASE_URL=base, E2E_ORG_ID=org, E2E_VIDEO_CONTAINER=name)
