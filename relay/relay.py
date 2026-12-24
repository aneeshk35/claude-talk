# The same relay as relay.mjs, for a computer that has Python but not Node.
import json, os, secrets, sys, threading, time
from hmac import compare_digest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

PAGE = open(sys.argv[1], 'rb').read()
KEY, S = secrets.token_hex(24), {'code': secrets.token_hex(24), 'n': 0, 'open': 0, 'left': 0.0, 'ended': False}
LOG, CV, OUT = [], threading.Condition(), threading.Lock()

def out(o):
    with OUT:
        sys.stdout.write(json.dumps(o) + '\n'); sys.stdout.flush()

class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def send(self, status, body=b'', **headers):
        self.send_response(status)
        for k, v in headers.items(): self.send_header(k.replace('_', '-'), v)
        self.send_header('content-length', str(len(body))); self.end_headers(); self.wfile.write(body)
    def allowed(self):
        here = '127.0.0.1:%d' % self.server.server_port
        return self.headers.get('host') == here and self.headers.get('origin', 'http://' + here) == 'http://' + here
    def do_GET(self):
        url = urlparse(self.path)
        if not self.allowed(): return self.send(403)
        if url.path == '/':
            return self.send(200, PAGE, content_type='text/html; charset=utf-8', cache_control='no-store', referrer_policy='no-referrer', x_frame_options='DENY', x_content_type_options='nosniff')
        if url.path != '/events': return self.send(404)
        if not compare_digest(parse_qs(url.query).get('key', [''])[0].encode(), KEY.encode()): return self.send(401)
        self.send_response(200); self.send_header('content-type', 'text/event-stream'); self.send_header('cache-control', 'no-store'); self.end_headers()
        last = int(self.headers.get('last-event-id') or 0)
        with CV: S['open'] += 1
        try:
            self.wfile.write(b':\n\n'); self.wfile.flush()
            while not S['ended']:
                with CV:
                    fresh = [x for x in LOG if x[0] > last]
                    if not fresh: CV.wait(5); fresh = [x for x in LOG if x[0] > last]
                self.wfile.write(b''.join(b'id: %d\ndata: %s\n\n' % x for x in fresh) or b':\n\n'); self.wfile.flush()
                if fresh: last = fresh[-1][0]
        except OSError: pass
        finally:
            with CV: S['open'] -= 1; S['left'] = time.time()
            self.close_connection = True
    def do_POST(self):
        if not self.allowed(): return self.send(403)
        size = int(self.headers.get('content-length') or 0)
        if size > 100000: self.close_connection = True; return self.send(413)
        body = self.rfile.read(size)
        if not (self.headers.get('content-type') or '').startswith('application/json'): return self.send(404)
        try: msg = json.loads(body)
        except ValueError: return self.send(400)
        if not isinstance(msg, dict): return self.send(400)
        if self.path == '/join':
            with CV:
                ok = bool(S['code']) and compare_digest(str(msg.get('code', '')).encode(), S['code'].encode())
                if ok: S['code'] = ''
            return self.send(200, json.dumps({'key': KEY}).encode(), content_type='application/json') if ok else self.send(401)
        if self.path != '/say': return self.send(404)
        if not compare_digest((self.headers.get('x-talk-key') or '').encode(), KEY.encode()): return self.send(401)
        out(msg); self.send(204)

class Server(ThreadingHTTPServer):
    daemon_threads = True
    allow_reuse_address = os.name != 'nt'

for port in (47853, 47854, 47855, 47856, 0):
    try: server = Server(('127.0.0.1', port), H); break
    except OSError: continue
threading.Thread(target=server.serve_forever, daemon=True).start()
out({'type': 'ready', 'port': server.server_port, 'code': S['code']})

def watch():
    while True:
        time.sleep(1)
        with CV: quiet = not S['open'] and S['left'] and time.time() - S['left'] > 12
        if quiet: S['left'] = 0; out({'type': 'gone'})
threading.Thread(target=watch, daemon=True).start()
for line in sys.stdin.buffer:
    with CV:
        S['n'] += 1; LOG.append((S['n'], line.rstrip(b'\r\n'))); del LOG[:-500]; CV.notify_all()
with CV: S['ended'] = True; CV.notify_all()
time.sleep(.3)
