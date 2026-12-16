#!/usr/bin/env python3
"""卡 20261216-1520-mpw84-calendar-review-fix：從成片本身找章節卡，產出「成片實際時間」的章節與剪輯點。

錄影腳本記的 chapters.json 是牆鐘秒數；puppeteer screencast 的成片時間會跟牆鐘漂移（本片牆鐘約 327 秒、成片 358 秒），
所以章節時間改從成片量：章節卡是整頁深紫底（rgba(32,24,64,.96)），每 0.25 秒取一格縮成 32×20，
平均色落在深紫範圍就算章節卡；連續的章節卡段依序對到 chapters.json 的章節。
換帳號的剪輯點：用前後兩個章節的（牆鐘→成片）線性換算。

用法：python3 -I video-chapters.py <video 資料夾>
產出：<video>/chapters-video.json、<video>/login-cuts-video.json、<video>/chapters-video.txt
"""
import os
import json
import subprocess
import sys
from pathlib import Path

D = Path(sys.argv[1])
FF = os.environ.get('FFMPEG') or 'ffmpeg'
FPS = 4
W, H = 32, 20
mp4 = D / 'calendar-tour-h264.mp4'
wall = json.loads((D / 'shots' / 'chapters.json').read_text(encoding='utf-8'))
cuts_wall = json.loads((D / 'shots' / 'login-cuts.json').read_text(encoding='utf-8'))

raw = subprocess.run([FF, '-loglevel', 'error', '-i', str(mp4), '-vf', f'fps={FPS},scale={W}:{H}', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'],
                     check=True, capture_output=True).stdout
size = W * H * 3
flags = []
for k in range(len(raw) // size):
    f = raw[k * size:(k + 1) * size]
    n = W * H
    r = sum(f[0::3]) / n
    g = sum(f[1::3]) / n
    b = sum(f[2::3]) / n
    # 章節卡：深紫、藍大於紅綠；畫面其餘多為白底或淺灰，平均色會很亮。
    flags.append(r < 70 and g < 60 and 50 < b < 110 and b > r + 15)

runs = []
start = None
for k, on in enumerate(flags + [False]):
    if on and start is None:
        start = k
    elif not on and start is not None:
        if (k - start) / FPS >= 2.0:  # 章節卡至少停 4 秒；短於 2 秒的不算
            runs.append((start / FPS, k / FPS))
        start = None

out = {'video': str(mp4), 'wallChapters': len(wall), 'titleRuns': len(runs), 'chapters': []}
if not wall or len(runs) != len(wall):
    out['error'] = f'章節卡段數 {len(runs)} 與章節數 {len(wall)} 不符'
    (D / 'chapters-video.json').write_text(json.dumps(out, ensure_ascii=False, indent=2), encoding='utf-8')
    print(out['error'], runs)
    sys.exit(1)

for c, (a, b) in zip(wall, runs):
    out['chapters'].append({'t': round(a, 2), 'end': round(b, 2), 'wallT': c['t'], 'title': c['title']})


def to_video(t):
    """牆鐘秒數換成片秒數：找前後兩個章節線性內插（最前面用第一章的位移）。"""
    pts = [(c['wallT'], c['t']) for c in out['chapters']]
    if t <= pts[0][0]:
        return max(0.0, t + (pts[0][1] - pts[0][0]))
    for (w0, v0), (w1, v1) in zip(pts, pts[1:]):
        if w0 <= t <= w1:
            return v0 + (t - w0) * (v1 - v0) / (w1 - w0)
    w0, v0 = pts[-1]
    return v0 + (t - w0)


cuts = []
for c in cuts_wall:
    a = 0.0 if c['from'] == 0 else round(to_video(c['from']), 1)
    b = round(to_video(c['to']), 1)
    cuts.append({'what': c['what'], 'from': a, 'to': b, 'wallFrom': c['from'], 'wallTo': c['to']})
(D / 'chapters-video.json').write_text(json.dumps(out, ensure_ascii=False, indent=2), encoding='utf-8')
(D / 'login-cuts-video.json').write_text(json.dumps(cuts, ensure_ascii=False, indent=2), encoding='utf-8')


def mmss(t):
    return f'{int(t // 60)}:{t % 60:04.1f}'


lines = ['成片實際章節（從成片量章節卡，非牆鐘）：'] + [f"{mmss(c['t'])}  {c['title']}" for c in out['chapters']]
lines += ['', '可剪的登入段（成片時間）：'] + [f"{mmss(c['from'])}～{mmss(c['to'])}  {c['what']}" for c in cuts]
(D / 'chapters-video.txt').write_text('\n'.join(lines) + '\n', encoding='utf-8')
print('\n'.join(lines))
