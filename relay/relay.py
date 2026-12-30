# The same relay as relay.mjs, for a computer that has Python but not Node.
import hashlib, json, os, re, secrets, sys, threading, time, urllib.request
from hmac import compare_digest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

PAGE = open(sys.argv[1], 'rb').read()
KEY, S = secrets.token_hex(24), {'code': secrets.token_hex(24), 'n': 0, 'open': 0, 'left': 0.0, 'ended': False}
LOG, CV, OUT = [], threading.Condition(), threading.Lock()

VOICE = os.path.join(os.path.dirname(os.path.abspath(sys.argv[1])), 'voice')
TYPES = {'.js': 'text/javascript', '.mjs': 'text/javascript', '.json': 'application/json', '.wasm': 'application/wasm'}
MODEL_URL = os.environ.get('TALK_MODEL_URL') or 'https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/kokoro-v1.0.fp16.onnx'
MODEL_SIZE, MODEL_SHA = 177464787, 'c1610a859f3bdea01107e73e50100685af38fff88f5cd8e5c56df109ec880204'
CACHE = os.path.join(os.environ.get('XDG_CACHE_HOME') or (os.path.expanduser('~/Library/Caches') if sys.platform == 'darwin' else os.environ.get('LOCALAPPDATA') or os.path.expanduser('~/.cache')), 'claude-talk')
# The window has to be isolated from other sites to use more than one processor core.
ALONE = {'cross_origin_opener_policy': 'same-origin', 'cross_origin_embedder_policy': 'require-corp', 'cross_origin_resource_policy': 'same-origin', 'x_content_type_options': 'nosniff'}
GETTING = threading.Lock()

def out(o):
    with OUT:
        sys.stdout.write(json.dumps(o) + '\n'); sys.stdout.flush()

class H(BaseHTTPRequestHandler):
    def log_message(self, *a): pass
    def send(self, status, body=b'', **headers):
        self.send_response(status)
        for k, v in headers.items(): self.send_header(k.replace('_', '-'), v)
        self.send_header('content-length', str(len(body))); self.end_headers(); self.wfile.write(body)
    def file(self, name):
        path = os.path.join(VOICE, name)
        if not re.fullmatch(r'[\w-]+(?:[./][\w-]+)*', name): return self.send(404)
        more = {'content_encoding': 'gzip'} if os.path.isfile(path + '.gz') else {}
        try:
            with open(path + ('.gz' if more else ''), 'rb') as f: body = f.read()
        except OSError: return self.send(404)
        self.send(200, body, content_type=TYPES.get(os.path.splitext(name)[1], 'application/octet-stream'), cache_control='no-cache', **more, **ALONE)
    def start(self, **more):
        self.send_response(200)
        for k, v in {**ALONE, 'content_type': 'application/octet-stream', 'cache_control': 'no-store', 'x_size': str(MODEL_SIZE), 'connection': 'close', **more}.items(): self.send_header(k.replace('_', '-'), v)
        self.end_headers(); self.close_connection = True
    def model(self):
        path = os.path.join(CACHE, 'kokoro-v1.0.fp16.onnx'); part = path + '.part%d' % os.getpid()
        if os.path.isfile(path) and os.path.getsize(path) == MODEL_SIZE:
            self.start()
            with open(path, 'rb') as f:
                while True:
                    x = f.read(1 << 20)
                    if not x: return
                    self.wfile.write(x)
        if not GETTING.acquire(blocking=False): return self.send(503)
        begun = there = False
        def give(x):
            try: self.wfile.write(x); return True
            except OSError: return False
        try:
            os.makedirs(CACHE, exist_ok=True)
            with urllib.request.urlopen(MODEL_URL, timeout=30) as got, open(part, 'wb') as disk:
                self.start(x_new='1'); begun = there = True
                sha, n, held = hashlib.sha256(), 0, b''
                while True:
                    x = got.read(1 << 18)
                    if not x: break
                    n += len(x); sha.update(x); disk.write(x)
                    if n > MODEL_SIZE: raise ValueError('too long')
                    # The last piece waits until the whole has been checked, so the window can't use a wrong file.
                    there = there and give(held); held = x
            if n != MODEL_SIZE or sha.hexdigest() != MODEL_SHA: raise ValueError('the voice file is not the expected one')
            os.replace(part, path)
            if there: give(held)
        except Exception as e:
            sys.stderr.write('voice: %s\n' % e)
            try: os.remove(part)
            except OSError: pass
            if not begun: self.send(502)
        finally: GETTING.release()
    def allowed(self):
        here = '127.0.0.1:%d' % self.server.server_port
        return self.headers.get('host') == here and self.headers.get('origin', 'http://' + here) == 'http://' + here
    def do_GET(self):
        url = urlparse(self.path)
        if not self.allowed(): return self.send(403)
        if url.path == '/':
            return self.send(200, PAGE, content_type='text/html; charset=utf-8', cache_control='no-store', referrer_policy='no-referrer', x_frame_options='DENY', **ALONE)
        if url.path.startswith('/voice/') and url.path != '/voice/model': return self.file(url.path[7:])
        if url.path not in ('/events', '/voice/model'): return self.send(404)
        if not compare_digest(parse_qs(url.query).get('key', [''])[0].encode(), KEY.encode()): return self.send(401)
        if url.path == '/voice/model': return self.model()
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
