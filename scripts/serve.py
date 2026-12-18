"""Static server for the project root with caching off.

Cloud Lab fetches its shaders at runtime; a browser holding an old trace.glsl next to a new
main.js shows only sky. Run: python3 scripts/serve.py  ->  http://127.0.0.1:8765/web/
"""
import functools
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path


class NoCache(SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()


root = Path(__file__).resolve().parent.parent
ThreadingHTTPServer(('127.0.0.1', 8765), functools.partial(NoCache, directory=str(root))).serve_forever()
