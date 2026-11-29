# TabForge native helper (yt-dlp + ffmpeg)

Chrome extensions cannot run programs, so the Downloads page talks to this small Python script through Chrome's Native Messaging.
It only accepts connections from the TabForge extension (the manifest pins its extension ID) and never listens on a network port.

Requirements: Python 3.8+, ffmpeg on PATH (or set its path in Downloads -> Settings). yt-dlp is installed for you by the installer.

* Windows: double-click `install.bat`   * macOS / Linux: `./install.sh`   (re-run after moving this folder)
* Remove: `python install_host.py --uninstall`

Then open the Downloads page and press "Check again". Without the helper, the built-in HLS engine still works.
