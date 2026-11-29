#!/usr/bin/env python3
"""Registers the TabForge native host with Chrome/Chromium/Edge/Brave for the current user (no admin rights needed).
Usage: python install_host.py [--extension-id ID] [--uninstall] [--no-ytdlp]"""
import argparse, json, os, platform, stat, subprocess, sys

NAME = 'com.tabforge.host'
HERE = os.path.dirname(os.path.abspath(__file__))
DEFAULT_ID = open(os.path.join(HERE, 'EXTENSION_ID.txt')).read().strip()


def dirs():
    home = os.path.expanduser('~'); s = platform.system()
    if s == 'Windows': return []  # registry
    if s == 'Darwin':
        b = os.path.join(home, 'Library', 'Application Support')
        return [os.path.join(b, 'Google', 'Chrome', 'NativeMessagingHosts'), os.path.join(b, 'Chromium', 'NativeMessagingHosts'), os.path.join(b, 'Microsoft Edge', 'NativeMessagingHosts'), os.path.join(b, 'BraveSoftware', 'Brave-Browser', 'NativeMessagingHosts')]
    c = os.path.join(home, '.config')
    return [os.path.join(c, 'google-chrome', 'NativeMessagingHosts'), os.path.join(c, 'chromium', 'NativeMessagingHosts'), os.path.join(c, 'microsoft-edge', 'NativeMessagingHosts'), os.path.join(c, 'BraveSoftware', 'Brave-Browser', 'NativeMessagingHosts')]


WIN_KEYS = [r'Software\Google\Chrome\NativeMessagingHosts', r'Software\Chromium\NativeMessagingHosts', r'Software\Microsoft\Edge\NativeMessagingHosts', r'Software\BraveSoftware\Brave-Browser\NativeMessagingHosts']


def launcher():
    host = os.path.join(HERE, 'tabforge_host.py')
    if platform.system() == 'Windows':
        p = os.path.join(HERE, 'tabforge_host.bat')
        open(p, 'w').write(f'@echo off\r\n"{sys.executable}" -u "{host}" %*\r\n'); return p
    p = os.path.join(HERE, 'tabforge_host.sh')
    open(p, 'w').write(f'#!/bin/sh\nexec "{sys.executable}" -u "{host}" "$@"\n'); os.chmod(p, os.stat(p).st_mode | stat.S_IXUSR | stat.S_IXGRP | stat.S_IXOTH)
    os.chmod(host, os.stat(host).st_mode | stat.S_IXUSR); return p


def main():
    ap = argparse.ArgumentParser(); ap.add_argument('--extension-id', default=DEFAULT_ID); ap.add_argument('--uninstall', action='store_true'); ap.add_argument('--no-ytdlp', action='store_true'); a = ap.parse_args()
    manifest = {'name': NAME, 'description': 'TabForge helper for yt-dlp and ffmpeg', 'path': None, 'type': 'stdio', 'allowed_origins': [f'chrome-extension://{a.extension_id}/']}
    if platform.system() == 'Windows':
        import winreg
        mp = os.path.join(HERE, NAME + '.json')
        for k in WIN_KEYS:
            try:
                if a.uninstall: winreg.DeleteKey(winreg.HKEY_CURRENT_USER, k + '\\' + NAME)
                else:
                    manifest['path'] = launcher(); json.dump(manifest, open(mp, 'w'), indent=2)
                    with winreg.CreateKey(winreg.HKEY_CURRENT_USER, k + '\\' + NAME) as h: winreg.SetValueEx(h, '', 0, winreg.REG_SZ, mp)
                    print('registered', k)
            except OSError as e: print('skip', k, e)
    else:
        for d in dirs():
            p = os.path.join(d, NAME + '.json')
            if a.uninstall:
                if os.path.exists(p): os.remove(p); print('removed', p)
                continue
            if not os.path.isdir(os.path.dirname(d)): continue   # browser not installed
            os.makedirs(d, exist_ok=True); manifest['path'] = launcher(); json.dump(manifest, open(p, 'w'), indent=2); print('registered', p)
    if not a.uninstall and not a.no_ytdlp:
        for mod, pkg in (('yt_dlp', 'yt-dlp'),):
            try: __import__(mod); print(pkg, 'is installed')
            except ImportError:
                print('installing', pkg, '...'); r = subprocess.run([sys.executable, '-m', 'pip', 'install', '--user', '-U', pkg]); print('ok' if r.returncode == 0 else 'pip failed - install yt-dlp manually')
        import shutil
        print('ffmpeg:', shutil.which('ffmpeg') or 'NOT FOUND - install ffmpeg (needed for sections, merging and mp4 muxing)')
    print('Done. Reload the extension, then press "Check again" on the Downloads page.')


if __name__ == '__main__': main()
