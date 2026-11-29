#!/usr/bin/env python3
"""TabForge native host: lets the TabForge extension drive yt-dlp and ffmpeg on this computer (Chrome Native Messaging).
Protocol: 4-byte little-endian length + UTF-8 JSON, both directions. Requests carry {reqId, cmd, ...}; replies {reqId, ok, result|error};
unsolicited job events carry {event: ...}. Nothing is sent over the network by this file itself; yt-dlp/ffmpeg talk to the sites you ask for."""
import sys, os, json, struct, subprocess, threading, shutil, re, shlex, time, signal, platform, traceback

VERSION = '1.0.0'
IS_WIN = platform.system() == 'Windows'
if IS_WIN:
    import msvcrt
    msvcrt.setmode(sys.stdin.fileno(), os.O_BINARY); msvcrt.setmode(sys.stdout.fileno(), os.O_BINARY)
_out_lock = threading.Lock()


def send(obj):
    b = json.dumps(obj, ensure_ascii=False).encode('utf-8')
    with _out_lock:
        sys.stdout.buffer.write(struct.pack('<I', len(b)) + b); sys.stdout.buffer.flush()


def recv():
    h = sys.stdin.buffer.read(4)
    if len(h) < 4: return None
    n = struct.unpack('<I', h)[0]
    return json.loads(sys.stdin.buffer.read(n).decode('utf-8'))


class Err(Exception): pass


def popen_kw():
    if IS_WIN: return {'creationflags': 0x08000000}  # CREATE_NO_WINDOW
    return {'start_new_session': True}


def ytdlp_cmd(cfg):
    p = (cfg or {}).get('ytdlpPath')
    if p: return [p]
    w = shutil.which('yt-dlp')
    if w: return [w]
    try:
        import yt_dlp  # noqa
        return [sys.executable, '-m', 'yt_dlp']
    except ImportError:
        raise Err('yt-dlp was not found. Install it (pip install -U yt-dlp) or set its path in the Downloads settings.')


def ffmpeg_bin(cfg):
    return (cfg or {}).get('ffmpegPath') or shutil.which('ffmpeg')


def ffprobe_bin(cfg):
    f = ffmpeg_bin(cfg)
    if f:
        d, n = os.path.split(f); cand = os.path.join(d, n.replace('ffmpeg', 'ffprobe'))
        if os.path.exists(cand): return cand
    return shutil.which('ffprobe')


def common_args(cfg):
    a = []
    if cfg.get('ffmpegPath'): a += ['--ffmpeg-location', cfg['ffmpegPath']]
    if cfg.get('proxy'): a += ['--proxy', cfg['proxy']]
    if cfg.get('cookiesFrom'): a += ['--cookies-from-browser', cfg['cookiesFrom']]
    if cfg.get('cookiesFile'): a += ['--cookies', cfg['cookiesFile']]
    if cfg.get('rateLimit'): a += ['--limit-rate', str(cfg['rateLimit'])]
    if cfg.get('aria2c') and shutil.which('aria2c'): a += ['--downloader', 'aria2c']
    elif int(cfg.get('fragments') or 0) > 1: a += ['--concurrent-fragments', str(int(cfg['fragments']))]
    return a


def run_capture(cmd, timeout=180):
    r = subprocess.run(cmd, capture_output=True, text=True, encoding='utf-8', errors='replace', timeout=timeout, **{k: v for k, v in popen_kw().items()})
    return r


# ------------------------------------------------------------------ probe
def summarise(info):
    def fmt(f):
        return {'id': f.get('format_id'), 'ext': f.get('ext'), 'w': f.get('width'), 'h': f.get('height'), 'fps': f.get('fps'), 'vcodec': f.get('vcodec'), 'acodec': f.get('acodec'),
                'abr': f.get('abr'), 'tbr': f.get('tbr'), 'size': f.get('filesize') or f.get('filesize_approx'), 'note': f.get('format_note') or '', 'proto': f.get('protocol'), 'lang': f.get('language')}
    fm = [fmt(f) for f in info.get('formats') or []]
    heights = sorted({f['h'] for f in fm if f['h'] and f['vcodec'] not in (None, 'none')}, reverse=True)
    subs = sorted(set((info.get('subtitles') or {}).keys()))
    auto = sorted(set((info.get('automatic_captions') or {}).keys()))
    return {'id': info.get('id'), 'title': info.get('title'), 'duration': info.get('duration'), 'thumbnail': info.get('thumbnail'), 'uploader': info.get('uploader'),
            'extractor': info.get('extractor_key') or info.get('extractor'), 'is_live': bool(info.get('is_live')), 'webpage_url': info.get('webpage_url') or info.get('original_url'),
            'formats': fm, 'heights': heights, 'subtitles': subs, 'auto_captions': auto[:40],
            'chapters': [{'title': c.get('title'), 'start': c.get('start_time'), 'end': c.get('end_time')} for c in info.get('chapters') or []]}


def do_probe(m):
    cfg = m.get('cfg') or {}
    cmd = ytdlp_cmd(cfg) + ['-J', '--no-warnings', '--ignore-no-formats-error'] + (['--flat-playlist'] if m.get('playlist') else ['--no-playlist']) + common_args(cfg) + [m['url']]
    r = run_capture(cmd, 240)
    if r.returncode != 0: raise Err((r.stderr.strip().splitlines() or ['yt-dlp failed'])[-1])
    info = json.loads(r.stdout)
    if info.get('_type') == 'playlist':
        return {'playlist': True, 'title': info.get('title'), 'entries': [{'id': e.get('id'), 'title': e.get('title'), 'url': e.get('url') or e.get('webpage_url'), 'duration': e.get('duration')} for e in info.get('entries') or [] if e]}
    return summarise(info)


# ------------------------------------------------------------------ jobs
JOBS = {}


def fmt_expr(q):
    if q in (None, '', 'best'): return 'bv*+ba/b'
    if q == 'audio': return 'ba/b'
    if q == 'worst': return 'wv*+wa/w'
    if str(q).isdigit(): h = int(q); return f'bv*[height<={h}]+ba/b[height<={h}]'
    return str(q)  # explicit format id / expression


def slug(s):
    return re.sub(r'[^\w\-. ]+', '', s or '').strip().replace(' ', '_')[:40]


def kill(proc):
    if not proc or proc.poll() is not None: return
    try:
        if IS_WIN: subprocess.run(['taskkill', '/PID', str(proc.pid), '/T', '/F'], capture_output=True)
        else: os.killpg(os.getpgid(proc.pid), signal.SIGTERM)
    except Exception:
        try: proc.kill()
        except Exception: pass


def hms(t):
    h, m, s = t.split(':'); return int(h) * 3600 + int(m) * 60 + float(s)


def run_section(job, idx, sec, outdir, ctl):
    jid, o, cfg = job['id'], job.get('options') or {}, job.get('cfg') or {}
    n = len(job.get('sections') or [])
    tmpl = o.get('template') or '%(title).120B [%(id)s]'
    if n > 1 or sec.get('start') is not None or sec.get('end') is not None:
        tmpl += f' - S{idx + 1}' + (' ' + slug(sec.get('label')) if sec.get('label') else '')
    tmpl = tmpl.replace('%(ext)s', '')
    outtmpl = os.path.join(outdir.replace('%', '%%'), tmpl + '.%(ext)s')
    q = sec.get('quality') or o.get('quality') or 'best'
    cmd = ytdlp_cmd(cfg) + ['--quiet', '--no-simulate', '--no-warnings', '--progress', '--newline', '--no-colors', '--continue', '--no-playlist' if not job.get('playlistItem') else '--yes-playlist',
                            '--progress-template', 'download:TFP|%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s|%(progress.speed)s|%(progress.eta)s',
                            '--print', 'after_move:TFFILE|%(filepath)s', '-o', outtmpl, '-f', fmt_expr(q)] + common_args(cfg)
    st, en = sec.get('start'), sec.get('end')
    span = None
    if st is not None or en is not None:
        cmd += ['--download-sections', f"*{st or 0}-{en if en is not None else 'inf'}"]
        if en is not None: span = float(en) - float(st or 0)
        if o.get('accurateCuts'): cmd += ['--force-keyframes-at-cuts']
    if q == 'audio':
        cmd += ['-x', '--audio-format', o.get('audioFormat') or 'mp3']
    else:
        if o.get('container') and o['container'] != 'auto': cmd += ['--merge-output-format', o['container']]
    if o.get('subs'):
        cmd += ['--write-subs', '--sub-langs', o['subs']]
        if o.get('embedSubs') and q != 'audio': cmd += ['--embed-subs']
    if o.get('embedThumb'): cmd += ['--embed-thumbnail']
    if o.get('embedMeta', True): cmd += ['--embed-metadata']
    if o.get('embedChapters') and st is None and en is None: cmd += ['--embed-chapters']
    if o.get('sponsorblock'): cmd += ['--sponsorblock-remove', o['sponsorblock']]
    if o.get('extra'): cmd += shlex.split(o['extra'], posix=not IS_WIN)
    cmd.append(job['url'])
    send({'event': 'log', 'job': jid, 'line': '$ ' + ' '.join(shlex.quote(c) for c in cmd)})
    proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, encoding='utf-8', errors='replace', bufsize=1, **popen_kw())
    ctl['proc'] = proc; final = None; tail = []; last = 0
    for line in proc.stdout:
        line = line.rstrip('\r\n')
        if line.startswith('TFFILE|'): final = line.split('|', 1)[1]; continue
        if line.startswith('TFP|'):
            p = line.split('|'); num = lambda x: float(x) if x not in ('NA', 'None', '') else None
            done, tot, est, spd, eta = (num(x) for x in p[1:6]); total = tot or est
            pct = (done / total * 100) if done and total else None
            if time.time() - last > 0.25: send({'event': 'progress', 'job': jid, 'section': sec['id'], 'pct': pct, 'bytes': done, 'speed': spd, 'eta': eta}); last = time.time()
            continue
        m = re.search(r'time=(\d+:\d+:\d+(?:\.\d+)?)', line)   # ffmpeg stats (used by --download-sections)
        if m and span:
            if time.time() - last > 0.25: send({'event': 'progress', 'job': jid, 'section': sec['id'], 'pct': min(99, hms(m.group(1)) / span * 100), 'speed': None, 'eta': None}); last = time.time()
        tail.append(line); tail = tail[-12:]
        if line.strip(): send({'event': 'log', 'job': jid, 'line': line})
    proc.wait(); ctl['proc'] = None
    if ctl.get('stop'): raise Err('stopped')
    if proc.returncode != 0:
        errs = [l for l in tail if 'ERROR' in l] or tail
        raise Err((errs[-1] if errs else f'yt-dlp exited with {proc.returncode}')[:400])
    if not final or not os.path.exists(final): raise Err('yt-dlp finished but no output file was reported')
    return final


def probe_file(cfg, path):
    fp = ffprobe_bin(cfg)
    if not fp: raise Err('ffprobe not found')
    r = run_capture([fp, '-v', 'error', '-show_entries', 'stream=codec_type,codec_name,width,height,r_frame_rate,sample_rate,channels:format=duration', '-of', 'json', path], 60)
    d = json.loads(r.stdout or '{}'); v = next((s for s in d.get('streams', []) if s.get('codec_type') == 'video'), None); a = next((s for s in d.get('streams', []) if s.get('codec_type') == 'audio'), None)
    return {'v': v, 'a': a, 'dur': float((d.get('format') or {}).get('duration') or 0)}


def merge_files(job, files, ctl):
    """Join section files. Identical streams -> lossless concat; different resolutions/codecs -> re-encode to the largest size."""
    cfg, o, jid = job.get('cfg') or {}, job.get('options') or {}, job['id']
    ff = ffmpeg_bin(cfg)
    if not ff: raise Err('ffmpeg not found (needed to merge sections)')
    infos = [probe_file(cfg, f) for f in files]
    ext = (o.get('container') if o.get('container') not in (None, 'auto') else os.path.splitext(files[0])[1].lstrip('.')) or 'mp4'
    base = re.sub(r' - S1.*$', '', os.path.splitext(files[0])[0])
    out = f'{base} - merged.{ext}'
    sig = lambda i: (i['v'] and (i['v'].get('codec_name'), i['v'].get('width'), i['v'].get('height'), i['v'].get('r_frame_rate')), i['a'] and (i['a'].get('codec_name'), i['a'].get('sample_rate'), i['a'].get('channels')))
    same = all(sig(i) == sig(infos[0]) for i in infos) and all(os.path.splitext(f)[1] == os.path.splitext(files[0])[1] for f in files)
    total = sum(i['dur'] for i in infos) or 1
    if same:
        lst = out + '.txt'
        with open(lst, 'w', encoding='utf-8') as fh:
            for f in files: fh.write("file '" + f.replace("'", "'\\''") + "'\n")
        cmd = [ff, '-y', '-hide_banner', '-loglevel', 'error', '-progress', 'pipe:1', '-nostats', '-f', 'concat', '-safe', '0', '-i', lst, '-c', 'copy', out]
        mode = 'lossless'
    else:
        W = max((i['v'] or {}).get('width') or 0 for i in infos); H = max((i['v'] or {}).get('height') or 0 for i in infos)
        W += W % 2; H += H % 2
        fps = 30
        ins = []; fc = []
        for k, (f, i) in enumerate(zip(files, infos)):
            ins += ['-i', f]
            if i['v']: fc.append(f'[{k}:v]scale={W}:{H}:force_original_aspect_ratio=decrease,pad={W}:{H}:(ow-iw)/2:(oh-ih)/2,setsar=1,fps={fps},format=yuv420p[v{k}]')
            fc.append(f'[{k}:a]aresample=48000,aformat=channel_layouts=stereo[a{k}]' if i['a'] else f'anullsrc=r=48000:cl=stereo,atrim=0:{i["dur"] or 1}[a{k}]')
        fc.append(''.join(f'[v{k}][a{k}]' for k in range(len(files))) + f'concat=n={len(files)}:v=1:a=1[v][a]')
        cmd = [ff, '-y', '-hide_banner', '-loglevel', 'error', '-progress', 'pipe:1', '-nostats'] + ins + ['-filter_complex', ';'.join(fc), '-map', '[v]', '-map', '[a]', '-c:v', 'libx264', '-crf', '18', '-preset', 'veryfast', '-c:a', 'aac', '-b:a', '192k', out]
        mode = f're-encoded to {W}x{H}'
    send({'event': 'merge-start', 'job': jid, 'mode': mode})
    proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True, **popen_kw()); ctl['proc'] = proc
    for line in proc.stdout:
        m = re.match(r'out_time_us=(\d+)', line)
        if m: send({'event': 'merge-progress', 'job': jid, 'pct': min(99, int(m.group(1)) / 1e6 / total * 100)})
    err = proc.stderr.read(); proc.wait(); ctl['proc'] = None
    if same and os.path.exists(out + '.txt'): os.remove(out + '.txt')
    if ctl.get('stop'): raise Err('stopped')
    if proc.returncode != 0: raise Err('ffmpeg merge failed: ' + err.strip().splitlines()[-1][:300] if err.strip() else 'ffmpeg merge failed')
    return out, mode


def run_job(job):
    jid = job['id']; ctl = JOBS[jid] = {'stop': False, 'proc': None}
    try:
        o = job.get('options') or {}
        outdir = os.path.expanduser(o.get('outDir') or os.path.join('~', 'Downloads', 'TabForge'))
        os.makedirs(outdir, exist_ok=True)
        secs = job.get('sections') or [{'id': 'full', 'start': None, 'end': None}]
        files = []
        for i, s in enumerate(secs):
            if ctl['stop']: raise Err('stopped')
            if s.get('status') == 'done' and s.get('file') and os.path.exists(s['file']):
                files.append(s['file']); continue   # resume: skip finished sections
            send({'event': 'section-start', 'job': jid, 'section': s['id']})
            f = run_section(job, i, s, outdir, ctl); files.append(f)
            send({'event': 'section-done', 'job': jid, 'section': s['id'], 'file': f})
        merged = None
        if job.get('merge') in ('merge', 'both') and len(files) > 1:
            merged, mode = merge_files(job, files, ctl)
            if job['merge'] == 'merge':
                for f in files:
                    try: os.remove(f)
                    except OSError: pass
                files = []
            send({'event': 'merge-done', 'job': jid, 'file': merged, 'mode': mode})
        send({'event': 'job-done', 'job': jid, 'files': files, 'merged': merged, 'dir': outdir})
    except Err as e:
        send({'event': 'job-stopped' if str(e) == 'stopped' else 'job-error', 'job': jid, 'error': str(e)})
    except Exception as e:
        send({'event': 'job-error', 'job': jid, 'error': f'{type(e).__name__}: {e}'}); traceback.print_exc(file=sys.stderr)
    finally:
        JOBS.pop(jid, None)


# ------------------------------------------------------------------ misc commands
def versions(cfg):
    out = {'host': VERSION, 'python': platform.python_version(), 'os': platform.platform(), 'ytdlp': None, 'ffmpeg': None, 'aria2c': bool(shutil.which('aria2c'))}
    try: out['ytdlp'] = run_capture(ytdlp_cmd(cfg) + ['--version'], 30).stdout.strip()
    except Exception as e: out['ytdlpError'] = str(e)
    f = ffmpeg_bin(cfg)
    if f:
        try: out['ffmpeg'] = run_capture([f, '-version'], 15).stdout.splitlines()[0]
        except Exception: pass
    return out


def open_path(p):
    p = os.path.expanduser(p)
    if os.path.isfile(p) and not IS_WIN and platform.system() != 'Darwin': p = os.path.dirname(p)
    if IS_WIN:
        subprocess.Popen(['explorer', '/select,', p] if os.path.isfile(p) else ['explorer', p])
    elif platform.system() == 'Darwin': subprocess.Popen(['open', '-R', p] if os.path.isfile(p) else ['open', p])
    else: subprocess.Popen(['xdg-open', p])
    return True


def update_ytdlp(cfg):
    cmd = ytdlp_cmd(cfg)
    r = run_capture(cmd + ['-U'], 300)
    txt = (r.stdout + r.stderr).strip()
    if r.returncode != 0 or 'pip' in txt.lower() and 'update' not in txt.lower():
        r = run_capture([sys.executable, '-m', 'pip', 'install', '-U', 'yt-dlp'], 600); txt = (r.stdout + r.stderr).strip()
    return txt[-600:]


def handle(m):
    c = m.get('cmd'); cfg = m.get('cfg') or {}
    if c == 'hello': return versions(cfg)
    if c == 'probe': return do_probe(m)
    if c == 'start': threading.Thread(target=run_job, args=(m['job'],), daemon=True).start(); return True
    if c == 'stop':
        ctl = JOBS.get(m['id'])
        if ctl: ctl['stop'] = True; kill(ctl.get('proc'))
        return True
    if c == 'open': return open_path(m['path'])
    if c == 'update': return update_ytdlp(cfg)
    if c == 'mkdir': os.makedirs(os.path.expanduser(m['path']), exist_ok=True); return os.path.expanduser(m['path'])
    raise Err('unknown command: ' + str(c))


def main():
    while True:
        m = recv()
        if m is None: break
        def work(m=m):
            try: send({'reqId': m.get('reqId'), 'ok': True, 'result': handle(m)})
            except Err as e: send({'reqId': m.get('reqId'), 'ok': False, 'error': str(e)})
            except subprocess.TimeoutExpired: send({'reqId': m.get('reqId'), 'ok': False, 'error': 'timed out'})
            except Exception as e: send({'reqId': m.get('reqId'), 'ok': False, 'error': f'{type(e).__name__}: {e}'})
        threading.Thread(target=work, daemon=True).start()
    for ctl in list(JOBS.values()): ctl['stop'] = True; kill(ctl.get('proc'))


if __name__ == '__main__':
    main()
