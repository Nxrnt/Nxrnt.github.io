"""Preview the admin page on this Mac, with nothing saved anywhere.

    python3 scripts/admin-preview.py

Serves the repo at http://127.0.0.1:8770 and opens the admin page in preview
mode: your real projects from data/projects/*.csv, no password, no GitHub.
Publish, Refresh and setup only pretend. Ctrl+C to stop.

Other screens:  /admin/?demo=lock   the lock screen (any password works)
                /admin/?demo=setup  the setup screen
"""
import functools
import http.server
import os
import sys
import threading
import webbrowser
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PORT = int(os.environ.get('PORT', '8770'))
URL = f'http://127.0.0.1:{PORT}/admin/?demo'


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')  # see edits on reload
        super().end_headers()


def main():
    handler = functools.partial(Quiet, directory=str(ROOT))
    try:
        server = http.server.ThreadingHTTPServer(('127.0.0.1', PORT), handler)
    except OSError:
        sys.exit(f'Port {PORT} is busy. Try: PORT=8771 python3 scripts/admin-preview.py')
    print(f'Admin preview: {URL}')
    print(f'  lock screen:  http://127.0.0.1:{PORT}/admin/?demo=lock')
    print(f'  setup screen: http://127.0.0.1:{PORT}/admin/?demo=setup')
    print('Ctrl+C to stop.')
    threading.Timer(0.4, lambda: webbrowser.open(URL)).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print('\nStopped.')


if __name__ == '__main__':
    main()
