#!/usr/bin/env python3
"""Read ESP32 ranges over LAN; expose them to an explicitly allowed browser origin.

No dependencies, storage, credentials, device writes or production API calls.
"""
import argparse
import ipaddress
import json
import math
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

MAX_BYTES = 100_000
DEFAULT_ORIGINS = ('https://open-factory.ru', 'http://127.0.0.1:3101', 'http://127.0.0.1:3116', 'http://localhost:3116')


def source_url(raw):
    parsed = urllib.parse.urlsplit(raw)
    try:
        address = ipaddress.ip_address(parsed.hostname or '')
        port = parsed.port
    except ValueError as exc:
        raise ValueError('Укажите числовой локальный IP ESP32, например http://192.168.1.89') from exc
    if parsed.scheme != 'http' or not address.is_private or address.is_loopback or address.is_link_local or parsed.username or parsed.password or parsed.query or parsed.fragment or parsed.path not in ('', '/', '/api/ranges'):
        raise ValueError('Нужен HTTP-адрес ESP32 в локальной сети, без пароля и параметров')
    host = f'[{address}]' if address.version == 6 else str(address)
    return f'http://{host}' + (f':{port}' if port else '') + '/api/ranges'


def validate_frame(data):
    if not isinstance(data, dict) or type(data.get('tag_id')) is not int or data['tag_id'] < 0 or type(data.get('wifi_connected')) is not bool or not isinstance(data.get('ranges'), list) or len(data['ranges']) > 45:
        raise ValueError('Неверный формат ESP32')
    seen, ranges = set(), []
    for r in data['ranges']:
        if not isinstance(r, dict):
            raise ValueError('Неверное измерение')
        anchor, metres, age = r.get('anchor_id'), r.get('m'), r.get('age_ms')
        if type(anchor) is not int or not 0 <= anchor <= 44 or anchor in seen or type(metres) not in (int, float) or not math.isfinite(metres) or metres <= 0 or type(age) not in (int, float) or not math.isfinite(age) or age < 0:
            raise ValueError('Неверные расстояния или повтор ID')
        seen.add(anchor)
        ranges.append({'anchor_id': anchor, 'm': metres, 'age_ms': age})
    clean = {'tag_id': data['tag_id'], 'wifi_connected': data['wifi_connected'], 'ranges': ranges}
    for key in ('role', 'firmware'):
        if isinstance(data.get(key), str):
            clean[key] = data[key][:100]
    return clean


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        raise ValueError('Перенаправление ESP32 запрещено')


class Bridge:
    def __init__(self, source):
        self.source = source
        self.lock = threading.Lock()
        self.stop = threading.Event()
        self.state = {'tag_id': 0, 'wifi_connected': False, 'connected': False, 'ranges': [], 'error': 'Ожидание ESP32'}
        # Do not send LAN requests through a system proxy.
        self.opener = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())

    def poll_once(self):
        try:
            with self.opener.open(self.source, timeout=2) as response:
                raw = response.read(MAX_BYTES + 1)
            if len(raw) > MAX_BYTES:
                raise ValueError('Ответ слишком большой')
            frame = validate_frame(json.loads(raw))
            frame.update(connected=True, received_at=time.time())
            with self.lock:
                self.state = frame
        except Exception:
            with self.lock:
                self.state = {**self.state, 'connected': False, 'wifi_connected': False, 'ranges': [], 'error': 'ESP32 недоступна или вернула неверные данные'}

    def poll(self):
        while not self.stop.is_set():
            self.poll_once()
            self.stop.wait(.5)

    def snapshot(self):
        with self.lock:
            return dict(self.state)


def handler_for(bridge, origins):
    class Handler(BaseHTTPRequestHandler):
        def send(self, status, data=None):
            origin = self.headers.get('Origin')
            self.send_response(status)
            self.send_header('Cache-Control', 'no-store')
            self.send_header('Vary', 'Origin')
            if origin in origins:
                self.send_header('Access-Control-Allow-Origin', origin)
                self.send_header('Access-Control-Allow-Methods', 'GET, OPTIONS')
                self.send_header('Access-Control-Allow-Headers', 'Content-Type')
                self.send_header('Access-Control-Allow-Private-Network', 'true')
            self.send_header('Content-Type', 'application/json; charset=utf-8')
            self.end_headers()
            if data is not None:
                self.wfile.write(json.dumps(data, ensure_ascii=False, allow_nan=False).encode('utf-8'))

        def allowed(self):
            # No browser wildcard. Loopback-only bind additionally limits network access.
            return not self.headers.get('Origin') or self.headers.get('Origin') in origins

        def do_GET(self):
            if not self.allowed():
                return self.send(403, {'error': 'Origin not allowed'})
            if self.path != '/api/state':
                return self.send(404, {'error': 'Not found'})
            self.send(200, bridge.snapshot())

        def do_OPTIONS(self):
            if not self.allowed():
                return self.send(403)
            self.send(204 if self.path == '/api/state' else 404)

        def log_message(self, *_args):
            pass
    return Handler


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--source', required=True, help='Локальный IP ESP32, например http://192.168.1.89')
    parser.add_argument('--port', type=int, default=8788)
    parser.add_argument('--allow-origin', action='append', default=[], help='Дополнительный точный origin сайта при локальной разработке')
    args = parser.parse_args()
    try:
        source = source_url(args.source)
    except ValueError as exc:
        parser.error(str(exc))
    origins = set(DEFAULT_ORIGINS) | set(args.allow_origin)
    for origin in origins:
        parsed = urllib.parse.urlsplit(origin)
        if parsed.scheme not in ('http', 'https') or not parsed.hostname or parsed.path or parsed.query or parsed.fragment or parsed.username or parsed.password:
            parser.error('Origin должен содержать только протокол, хост и порт')
    bridge = Bridge(source)
    server = ThreadingHTTPServer(('127.0.0.1', args.port), handler_for(bridge, origins))
    thread = threading.Thread(target=bridge.poll, daemon=True)
    thread.start()
    print(f'Источник: {source}\nДля мониторинга: http://127.0.0.1:{args.port}/api/state\nОстановка: Ctrl+C', flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        bridge.stop.set()
        server.server_close()
        thread.join(timeout=3)


if __name__ == '__main__':
    main()
