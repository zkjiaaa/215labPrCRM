#!/usr/bin/env python3
"""Unit and live-socket tests for mcp/http_server.py (Streamable HTTP transport)."""
import http.client
import http.server
import io
import json
import sys
import threading
import unittest
from contextlib import redirect_stderr
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import http_server as hs  # noqa: E402
import server as s  # noqa: E402


class FakeAPI:
    def __init__(self, key, valid_keys=None, upstream_down=False):
        self.key = key
        self.valid_keys = valid_keys if valid_keys is not None else {'valid-key-alpha', 'valid-key-beta'}
        self.upstream_down = upstream_down
        self.calls = []

    def request(self, method, path, body=None, query=None):
        self.calls.append((method, path, self.key))
        if self.upstream_down:
            raise s.ToolError('Cannot reach EspoCRM. Check ESPOCRM_URL and network/timeout.')
        if self.key not in self.valid_keys:
            raise s.ToolError('EspoCRM HTTP 401: Check API key and active API user.')
        if method == 'GET' and path == 'App/user':
            return {'user': {'id': 'u-' + self.key, 'userName': 'agent-' + self.key}}
        if method == 'GET' and path == 'CPrProject':
            return {
                'total': 1,
                'list': [{
                    'id': 'p1',
                    'name': f'Project for {self.key}',
                    'cLarkdLoFUgH': 'BrandX',
                }],
            }
        if method == 'GET' and path == 'CPrProject/p1':
            return {'id': 'p1', 'name': 'Project 1', 'cLarkdLoFUgH': 'BrandX'}
        raise s.ToolError(f'EspoCRM HTTP 404: Record not found or not visible. {path}')

    def all(self, scope, query=None):
        return self.request('GET', scope, query=query)['list']

    def get(self, scope, identity):
        return self.request('GET', f'{scope}/{identity}')


class StreamableHTTPTests(unittest.TestCase):
    def setUp(self):
        self.created_apis = []
        self.upstream_down = False
        self.stderr_buf = io.StringIO()

        def factory(key):
            api = FakeAPI(key, upstream_down=self.upstream_down)
            self.created_apis.append(api)
            return api

        handler = hs.make_handler(
            espocrm_url='http://127.0.0.1:8090',
            allowed_origins={'https://pr.215lab.com'},
            api_factory=factory,
        )
        self.httpd = http.server.ThreadingHTTPServer(('127.0.0.1', 0), handler)
        self.port = self.httpd.server_address[1]
        self.thread = threading.Thread(target=self.httpd.serve_forever, daemon=True)
        self.thread.start()

    def tearDown(self):
        self.httpd.shutdown()
        self.httpd.server_close()
        self.thread.join(timeout=5)

    def req(self, method, path, body=None, headers=None):
        conn = http.client.HTTPConnection('127.0.0.1', self.port, timeout=5)
        try:
            hdrs = dict(headers or {})
            if isinstance(body, (dict, list)):
                data = json.dumps(body, ensure_ascii=False).encode('utf-8')
                hdrs.setdefault('Content-Type', 'application/json')
            elif isinstance(body, str):
                data = body.encode('utf-8')
            else:
                data = body
            with redirect_stderr(self.stderr_buf):
                conn.request(method, path, body=data, headers=hdrs)
                resp = conn.getresponse()
                raw = resp.read()
                resp_headers = {k.lower(): v for k, v in resp.getheaders()}
            return resp.status, resp_headers, raw
        finally:
            conn.close()

    def test_health_and_method_routing(self):
        status, hdrs, raw = self.req('GET', '/mcp/health')
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(raw)['ok'], True)
        self.assertEqual(hdrs.get('cache-control'), 'no-store')

        status, _, raw = self.req('HEAD', '/mcp/health')
        self.assertEqual(status, 200)
        self.assertEqual(raw, b'')

        for method in ('GET', 'DELETE'):
            status, hdrs, _ = self.req(method, '/mcp')
            self.assertEqual(status, 405)
            self.assertEqual(hdrs.get('allow'), 'POST')

        status, _, _ = self.req('GET', '/other')
        self.assertEqual(status, 404)

    def test_full_streamable_http_lifecycle(self):
        auth = {
            'Authorization': 'Bearer valid-key-alpha',
            'Accept': 'application/json, text/event-stream',
            'Content-Type': 'application/json; charset=utf-8',
        }
        status, hdrs, raw = self.req('POST', '/mcp', {
            'jsonrpc': '2.0', 'id': 1, 'method': 'initialize',
            'params': {'protocolVersion': '2025-06-18', 'capabilities': {}, 'clientInfo': {'name': 'qa', 'version': '1'}},
        }, auth)
        self.assertEqual(status, 200)
        self.assertEqual(hdrs.get('mcp-protocol-version'), '2025-06-18')
        init_res = json.loads(raw)['result']
        self.assertEqual(init_res['protocolVersion'], '2025-06-18')
        self.assertEqual(init_res['serverInfo']['name'], 'pr-agent')
        self.assertIn('dedupe_media', init_res['instructions'])

        # Notification -> 202 Accepted with empty body
        auth_v = {**auth, 'MCP-Protocol-Version': '2025-06-18'}
        status, _, raw = self.req('POST', '/mcp', {'jsonrpc': '2.0', 'method': 'notifications/initialized'}, auth_v)
        self.assertEqual(status, 202)
        self.assertEqual(raw, b'')

        # tools/list
        status, hdrs, raw = self.req('POST', '/mcp', {'jsonrpc': '2.0', 'id': 2, 'method': 'tools/list'}, auth_v)
        self.assertEqual(status, 200)
        self.assertEqual(hdrs.get('mcp-protocol-version'), '2025-06-18')
        self.assertEqual(len(json.loads(raw)['result']['tools']), 11)

        # tools/call via X-Api-Key with trailing slash path /mcp/
        status, _, raw = self.req('POST', '/mcp/', {
            'jsonrpc': '2.0', 'id': 3, 'method': 'tools/call',
            'params': {'name': 'list_projects', 'arguments': {}},
        }, {'X-Api-Key': 'valid-key-beta', 'Accept': 'application/json'})
        self.assertEqual(status, 200)
        payload = json.loads(json.loads(raw)['result']['content'][0]['text'])
        self.assertEqual(payload[0]['name'], 'Project for valid-key-beta')

        # Secrets must never appear in stderr logs
        logs = self.stderr_buf.getvalue()
        self.assertNotIn('valid-key-alpha', logs)
        self.assertNotIn('valid-key-beta', logs)

    def test_auth_origin_and_header_guards(self):
        valid_body = {'jsonrpc': '2.0', 'id': 1, 'method': 'ping'}
        # Missing auth
        status, hdrs, _ = self.req('POST', '/mcp', valid_body, {})
        self.assertEqual(status, 401)
        self.assertIn('Bearer', hdrs.get('www-authenticate', ''))

        # Invalid Authorization format
        status, _, _ = self.req('POST', '/mcp', valid_body, {'Authorization': 'Basic abcdefgh'})
        self.assertEqual(status, 401)

        # Conflicting Authorization and X-Api-Key
        status, _, _ = self.req('POST', '/mcp', valid_body, {
            'Authorization': 'Bearer valid-key-alpha',
            'X-Api-Key': 'valid-key-beta',
        })
        self.assertEqual(status, 401)

        # Invalid API key rejected by EspoCRM
        status, _, _ = self.req('POST', '/mcp', valid_body, {'Authorization': 'Bearer wrong-key-12345'})
        self.assertEqual(status, 401)

        # Upstream unreachable -> 502
        self.upstream_down = True
        status, _, _ = self.req('POST', '/mcp', valid_body, {'Authorization': 'Bearer valid-key-alpha'})
        self.assertEqual(status, 502)
        self.upstream_down = False

        # Origin protection
        status, _, _ = self.req('POST', '/mcp', valid_body, {
            'Authorization': 'Bearer valid-key-alpha',
            'Origin': 'https://evil.example',
        })
        self.assertEqual(status, 403)

        status, _, _ = self.req('POST', '/mcp', valid_body, {
            'Authorization': 'Bearer valid-key-alpha',
            'Origin': 'https://pr.215lab.com',
        })
        self.assertEqual(status, 200)

        # Content-Type & Accept & MCP-Protocol-Version guards
        status, _, _ = self.req('POST', '/mcp', '{"jsonrpc":"2.0","id":1,"method":"ping"}', {
            'Authorization': 'Bearer valid-key-alpha',
            'Content-Type': 'text/plain',
        })
        self.assertEqual(status, 415)

        status, _, _ = self.req('POST', '/mcp', valid_body, {
            'Authorization': 'Bearer valid-key-alpha',
            'Accept': 'text/html',
        })
        self.assertEqual(status, 406)

        status, _, _ = self.req('POST', '/mcp', valid_body, {
            'Authorization': 'Bearer valid-key-alpha',
            'MCP-Protocol-Version': '1999-01-01',
        })
        self.assertEqual(status, 400)

    def test_chunked_and_malformed_payloads(self):
        # Raw chunked request
        body = json.dumps({'jsonrpc': '2.0', 'id': 9, 'method': 'ping'}).encode('utf-8')
        chunked = f'{len(body):x}\r\n'.encode('ascii') + body + b'\r\n0\r\n\r\n'
        conn = http.client.HTTPConnection('127.0.0.1', self.port, timeout=5)
        try:
            with redirect_stderr(self.stderr_buf):
                conn.putrequest('POST', '/mcp', skip_accept_encoding=True)
                conn.putheader('Content-Type', 'application/json')
                conn.putheader('Transfer-Encoding', 'chunked')
                conn.putheader('Authorization', 'Bearer valid-key-alpha')
                conn.endheaders()
                conn.send(chunked)
                resp = conn.getresponse()
                raw = resp.read()
            self.assertEqual(resp.status, 200)
            self.assertEqual(json.loads(raw), {'jsonrpc': '2.0', 'id': 9, 'result': {}})
        finally:
            conn.close()

        # Invalid JSON / NaN
        status, _, raw = self.req('POST', '/mcp', '{"jsonrpc":"2.0","id":1,"method":"ping","params":{"x":NaN}}', {
            'Authorization': 'Bearer valid-key-alpha',
            'Content-Type': 'application/json',
        })
        self.assertEqual(status, 400)
        self.assertEqual(json.loads(raw)['error']['code'], -32700)

        # Non-object JSON-RPC payload
        status, _, raw = self.req('POST', '/mcp', '[1,2,3]', {
            'Authorization': 'Bearer valid-key-alpha',
            'Content-Type': 'application/json',
        })
        self.assertEqual(status, 400)
        self.assertEqual(json.loads(raw)['error']['code'], -32600)

    def test_qa_hardening_regressions(self):
        # 1. Duplicate Authorization headers must be rejected with 401 and never reach upstream
        before_calls = len(self.created_apis)
        conn = http.client.HTTPConnection('127.0.0.1', self.port, timeout=5)
        try:
            body = json.dumps({'jsonrpc': '2.0', 'id': 1, 'method': 'ping'}).encode('utf-8')
            with redirect_stderr(self.stderr_buf):
                conn.putrequest('POST', '/mcp')
                conn.putheader('Content-Type', 'application/json')
                conn.putheader('Content-Length', str(len(body)))
                conn.putheader('Authorization', 'Bearer valid-key-alpha')
                conn.putheader('Authorization', 'Bearer valid-key-beta')
                conn.endheaders()
                conn.send(body)
                resp = conn.getresponse()
                resp.read()
            self.assertEqual(resp.status, 401)
            self.assertEqual(len(self.created_apis), before_calls)
        finally:
            conn.close()

        # 2. GET/DELETE with body must close connection (no Keep-Alive desync)
        status, hdrs, _ = self.req('GET', '/mcp', 'unexpected body', {'Content-Type': 'text/plain'})
        self.assertEqual(status, 405)
        self.assertEqual(hdrs.get('connection', '').lower(), 'close')

        status, hdrs, _ = self.req('DELETE', '/mcp', 'unexpected body', {'Content-Type': 'text/plain'})
        self.assertEqual(status, 405)
        self.assertEqual(hdrs.get('connection', '').lower(), 'close')

        # 3. Query string secrets must never appear in stderr logs
        status, _, _ = self.req('GET', '/mcp/health?api_key=super-secret-query-token-999')
        self.assertEqual(status, 200)
        self.assertNotIn('super-secret-query-token-999', self.stderr_buf.getvalue())

        # 4. Malformed IPv6 Origin must return 403 rather than crashing
        status, _, _ = self.req('POST', '/mcp', {'jsonrpc': '2.0', 'id': 1, 'method': 'ping'}, {
            'Authorization': 'Bearer valid-key-alpha',
            'Origin': 'https://[::1',
        })
        self.assertEqual(status, 403)

        # 5. Accept specificity: application/json;q=0 overrides */*;q=1 -> 406
        status, _, _ = self.req('POST', '/mcp', {'jsonrpc': '2.0', 'id': 1, 'method': 'ping'}, {
            'Authorization': 'Bearer valid-key-alpha',
            'Accept': 'application/json;q=0, */*;q=1',
        })
        self.assertEqual(status, 406)

        # 6. Strict JSON-RPC 2.0 client response validation
        auth = {'Authorization': 'Bearer valid-key-alpha'}
        # Valid client response -> 202
        status, _, raw = self.req('POST', '/mcp', {'jsonrpc': '2.0', 'id': 1, 'result': {}}, auth)
        self.assertEqual(status, 202)
        self.assertEqual(raw, b'')
        # Missing id -> 400
        status, _, raw = self.req('POST', '/mcp', {'jsonrpc': '2.0', 'result': {}}, auth)
        self.assertEqual(status, 400)
        self.assertEqual(json.loads(raw)['error']['code'], -32600)
        # Both result and error -> 400
        status, _, raw = self.req('POST', '/mcp', {
            'jsonrpc': '2.0', 'id': 1, 'result': {}, 'error': {'code': -1, 'message': 'x'},
        }, auth)
        self.assertEqual(status, 400)
        self.assertEqual(json.loads(raw)['error']['code'], -32600)

        # 7. Split Accept headers must be order-independent
        for hdr_pair in [
            [('Accept', 'application/json;q=0'), ('Accept', '*/*;q=1')],
            [('Accept', '*/*;q=1'), ('Accept', 'application/json;q=0')],
        ]:
            conn = http.client.HTTPConnection('127.0.0.1', self.port, timeout=5)
            try:
                body = json.dumps({'jsonrpc': '2.0', 'id': 1, 'method': 'ping'}).encode('utf-8')
                with redirect_stderr(self.stderr_buf):
                    conn.putrequest('POST', '/mcp')
                    conn.putheader('Content-Type', 'application/json')
                    conn.putheader('Content-Length', str(len(body)))
                    conn.putheader('Authorization', 'Bearer valid-key-alpha')
                    for k, v in hdr_pair:
                        conn.putheader(k, v)
                    conn.endheaders()
                    conn.send(body)
                    resp = conn.getresponse()
                    resp.read()
                self.assertEqual(resp.status, 406)
            finally:
                conn.close()

        # 8. Invalid HTTP version must return 505 cleanly without AttributeError in log_message
        import socket
        with socket.create_connection(('127.0.0.1', self.port), timeout=5) as sock:
            with redirect_stderr(self.stderr_buf):
                sock.sendall(b'GET /mcp HTTP/2.0\r\nHost: 127.0.0.1\r\n\r\n')
                raw_resp = sock.recv(4096)
        self.assertIn(b'505', raw_resp)
        self.assertNotIn('AttributeError', self.stderr_buf.getvalue())

        # 9. Chunked request with 32 trailer lines + CRLF must keep connection clean; >32 rejected with 400
        body = json.dumps({'jsonrpc': '2.0', 'id': 2, 'method': 'ping'}).encode('utf-8')
        trailers_32 = ''.join(f'X-T-{i}: v\r\n' for i in range(32)).encode('ascii')
        chunked_32 = f'{len(body):x}\r\n'.encode('ascii') + body + b'\r\n0\r\n' + trailers_32 + b'\r\n'
        conn = http.client.HTTPConnection('127.0.0.1', self.port, timeout=5)
        try:
            with redirect_stderr(self.stderr_buf):
                conn.putrequest('POST', '/mcp', skip_accept_encoding=True)
                conn.putheader('Content-Type', 'application/json')
                conn.putheader('Transfer-Encoding', 'chunked')
                conn.putheader('Authorization', 'Bearer valid-key-alpha')
                conn.endheaders()
                conn.send(chunked_32)
                r1 = conn.getresponse()
                r1.read()
                self.assertEqual(r1.status, 200)
                # Same keep-alive socket must still handle a second request cleanly
                conn.request('POST', '/mcp', body=body, headers={
                    'Content-Type': 'application/json',
                    'Authorization': 'Bearer valid-key-alpha',
                })
                r2 = conn.getresponse()
                r2.read()
                self.assertEqual(r2.status, 200)
        finally:
            conn.close()


if __name__ == '__main__':
    unittest.main()
