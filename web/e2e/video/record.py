"""Run one self-contained demo, leaving private artifacts outside the checkout."""
import argparse
import os
import shutil
import subprocess as sp
from pathlib import Path

from isolated import isolated, WEB, BIN

HERE = Path(__file__).resolve().parent


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('tour', choices=['calendar-tour', 'full-tour', 'site-lanes'])
    parser.add_argument('output', type=Path)
    parser.add_argument('--seed-only', action='store_true', help='只驗證行事曆示範環境與假資料')
    args = parser.parse_args()
    calendar = args.tour == 'calendar-tour'
    if args.seed_only and not calendar:
        parser.error('--seed-only 僅適用 calendar-tour')
    out = args.output.resolve()
    if out.exists() or WEB.parent in out.parents:
        parser.error('輸出須為專案外尚不存在的資料夾')
    for key in ['E2E_DEMO_PASSWORD'] + (['E2E_VIEWER_PASSWORD'] if calendar else []):
        if not os.environ.get(key):
            parser.error('請提供隔離測試帳號環境變數 ' + key)
    ff = os.environ.get('FFMPEG') or 'ffmpeg'
    for tool in ['docker', 'node', ff, os.environ.get('FFPROBE') or 'ffprobe']:
        if not shutil.which(tool):
            parser.error('找不到工具 ' + tool)
    for path in [BIN, WEB / 'dist/index.html', WEB / 'node_modules/puppeteer/package.json']:
        if not path.is_file():
            parser.error('尚未建置 ' + str(path))
    os.umask(0o077)
    out.mkdir(parents=True)
    shots = out / 'shots'
    shots.mkdir()
    raw = out / 'raw.mp4'
    with isolated(out) as service:
        env = dict(os.environ, **service, FFMPEG=shutil.which(ff), S3_OUT=str(raw),
                   SHOTS_DIR=str(shots), E2E_SEED=str(shots / 'seed.json'),
                   E2E_DEMO_EMAIL='admin@demo.energy', E2E_VIEWER_EMAIL='viewer@demo.energy')
        if calendar:
            sp.run(['node', HERE / 'calendar-shots.mjs'], cwd=WEB, env=env, check=True)
            if args.seed_only:
                print('假資料建立成功', shots / 'seed.json')
                return
        sp.run(['node', HERE.parent / 'crawlers' / f'record-{args.tour}.ts'],
               cwd=WEB, env=env, check=True)
    video = out / (args.tour + '-h264.mp4')
    sp.run([ff, '-nostdin', '-n', '-loglevel', 'error', '-i', raw, '-an', '-c:v',
            'libx264', '-crf', '18', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', video],
           check=True)
    print('轉檔完成，請先核對登入畫面', video)


if __name__ == '__main__':
    main()
