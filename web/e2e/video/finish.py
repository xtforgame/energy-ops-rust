"""剪除行事曆登入段，按保留片段重算章節並抽格。"""
import argparse
import json
import math
import os
import subprocess as sp
from pathlib import Path

ff = os.environ.get('FFMPEG') or 'ffmpeg'
probe = os.environ.get('FFPROBE') or 'ffprobe'


def duration(path):
    return float(sp.check_output([probe, '-v', 'error', '-show_entries', 'format=duration',
                                  '-of', 'csv=p=0', path]))


def read(path):
    return json.loads(path.read_text(encoding='utf-8'))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('folder', type=Path)
    parser.add_argument('--cuts', type=Path, required=True, help='人工確認過的登入剪點 JSON')
    args = parser.parse_args()
    folder = args.folder
    source = folder / 'calendar-tour-h264.mp4'
    end = duration(source)
    chapters = read(folder / 'chapters-video.json')['chapters']
    cuts = read(args.cuts)
    if not chapters or len(cuts) != 2 or cuts[0]['from'] != 0:
        parser.error('需要章節及從零開始的兩個登入段')
    a, b, c = (float(cuts[0]['to']), float(cuts[1]['from']), float(cuts[1]['to']))
    if not 0 < a < b < c < end:
        parser.error('剪點必須依序排列且落在影片內')
    starts = []
    for chapter in chapters:
        t = float(chapter['t'])
        if not math.isfinite(t) or t < 0 or t >= end:
            parser.error('章節超出影片範圍')
        starts.append(round((max(t - a, 0) - min(max(t - b, 0), c - b)) * 1000))
    starts[0] = 0
    starts.append(round((end - a - (c - b)) * 1000))
    if any(x >= y for x, y in zip(starts, starts[1:])):
        parser.error('剪輯後章節重疊，請確認剪點')
    os.umask(0o077)
    dest = folder / 'edited'
    dest.mkdir()
    meta = dest / 'chapters.ffmeta'
    with meta.open('w', encoding='utf-8') as f:
        print(';FFMETADATA1', file=f)
        for i, chapter in enumerate(chapters):
            title = ' '.join(chapter['title'].splitlines())
            for char in ('\\', '=', ';', '#'):
                title = title.replace(char, '\\' + char)
            print(f'[CHAPTER]\nTIMEBASE=1/1000\nSTART={starts[i]}\nEND={starts[i+1]}\ntitle={title}', file=f)
    result = dest / 'calendar.mp4'
    graph = (f'[0:v]trim=start={a}:end={b},setpts=PTS-STARTPTS[x];'
             f'[0:v]trim=start={c},setpts=PTS-STARTPTS[y];[x][y]concat=n=2:v=1:a=0[out]')
    sp.run([ff, '-nostdin', '-n', '-loglevel', 'error', '-i', source, '-f', 'ffmetadata',
            '-i', meta, '-filter_complex', graph, '-map', '[out]', '-map_metadata', '1',
            '-map_chapters', '1', '-an', '-c:v', 'libx264', '-threads', '5', '-preset',
            'veryfast', '-crf', '17', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', result],
           check=True)
    info = json.loads(sp.check_output([probe, '-v', 'error', '-show_chapters', '-show_format',
                                      '-show_streams', '-of', 'json', result]))
    (dest / 'probe.json').write_text(json.dumps(info, ensure_ascii=False, indent=2), encoding='utf-8')
    if len(info['chapters']) != len(chapters) or abs(duration(result) - starts[-1]/1000) > 0.25:
        raise SystemExit('成片長度或章節數異常')
    for i, (x, y) in enumerate(zip(starts, starts[1:])):
        t = (x + min(1500, (y-x)/2)) / 1000
        sp.run([ff, '-nostdin', '-n', '-v', 'error', '-ss', str(t), '-i', result,
                '-frames:v', '1', '-update', '1', dest / f'chapter-{i+1:02}.png'], check=True)
    print(result, len(chapters), '章', duration(result), '秒。請複查兩處剪接與各章畫格。')


if __name__ == '__main__':
    main()
