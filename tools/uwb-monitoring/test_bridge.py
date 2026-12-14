import json
import threading
import unittest
import urllib.error
import urllib.request
from http.server import ThreadingHTTPServer, BaseHTTPRequestHandler
from bridge import Bridge, handler_for, source_url, validate_frame

FRAME = {'tag_id':0,'wifi_connected':True,'ranges':[{'anchor_id':1,'m':2.5,'age_ms':15}]}

class BridgeTest(unittest.TestCase):
    def test_source_is_lan_get_only(self):
        self.assertEqual(source_url('http://192.168.1.89'), 'http://192.168.1.89/api/ranges')
        for invalid in ['http://example.com','http://127.0.0.1','https://192.168.1.89','http://192.168.1.89/reboot','http://a:b@192.168.1.89','http://192.168.1.89?x=1']:
            with self.assertRaises(ValueError): source_url(invalid)

    def test_protocol_rejects_invalid_not_zero(self):
        self.assertEqual(validate_frame(FRAME)['ranges'][0]['m'], 2.5)
        for invalid in [{}, {**FRAME,'ranges':[{'anchor_id':1,'m':0,'age_ms':0}]}, {**FRAME,'ranges':FRAME['ranges']*2}]:
            with self.assertRaises(ValueError): validate_frame(invalid)

    def test_poll_success_then_failure_discards_cached_ranges(self):
        class Device(BaseHTTPRequestHandler):
            healthy = True
            def do_GET(self):
                self.send_response(200 if self.healthy else 503); self.end_headers()
                self.wfile.write(json.dumps(FRAME).encode())
            def log_message(self,*_): pass
        device=ThreadingHTTPServer(('127.0.0.1',0),Device)
        thread=threading.Thread(target=device.serve_forever,daemon=True);thread.start()
        try:
            bridge=Bridge(f'http://127.0.0.1:{device.server_port}/api/ranges')
            bridge.poll_once();self.assertTrue(bridge.snapshot()['connected']);self.assertIn('received_at',bridge.snapshot())
            Device.healthy=False;bridge.poll_once();self.assertFalse(bridge.snapshot()['connected']);self.assertEqual(bridge.snapshot()['ranges'],[])
        finally: device.shutdown();device.server_close();thread.join()

    def test_cors_and_options_only_expected_origin_and_route(self):
        bridge=Bridge('http://192.168.1.89/api/ranges')
        server=ThreadingHTTPServer(('127.0.0.1',0),handler_for(bridge,{'https://open-factory.ru'}))
        thread=threading.Thread(target=server.serve_forever,daemon=True);thread.start()
        url=f'http://127.0.0.1:{server.server_port}/api/state'
        try:
            with urllib.request.urlopen(urllib.request.Request(url,headers={'Origin':'https://open-factory.ru'})) as response:
                self.assertEqual(response.headers['Access-Control-Allow-Origin'],'https://open-factory.ru')
                self.assertFalse(json.load(response)['connected'])
            with urllib.request.urlopen(urllib.request.Request(url,method='OPTIONS',headers={'Origin':'https://open-factory.ru','Access-Control-Request-Private-Network':'true'})) as response:
                self.assertEqual(response.status,204);self.assertEqual(response.headers['Access-Control-Allow-Private-Network'],'true')
            for request in [urllib.request.Request(url,headers={'Origin':'https://unknown.example'}),urllib.request.Request(url,method='POST')]:
                with self.assertRaises(urllib.error.HTTPError): urllib.request.urlopen(request)
        finally: server.shutdown();server.server_close();thread.join()

if __name__=='__main__': unittest.main()
