#!/usr/bin/env python3
"""Dependency-free Streamable HTTP transport for the 215lab PR Agent MCP server.

Designed to sit behind HTTPS reverse proxy (e.g. https://pr.215lab.com/mcp) and
forward per-request caller API keys directly to EspoCRM without storing shared
credentials in the MCP process.
"""
import http.server
import json
import os
import re
import signal
import sys
import urllib.parse
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
import server as mcp_server  # noqa: E402


SUPPORTED_PROTOCOLS = frozenset(('2024-11-05', '2025-03-26', '2025-06-18', '2025-11-25'))
DEFAULT_HOST = '127.0.0.1'
DEFAULT_PORT = 8091
DEFAULT_ALLOWED_ORIGINS = ('https://pr.215lab.com',)
KEY_RE = re.compile(r'^[\x21-\x7e]{8,512}$')


def normalize_origin(origin):
    try:
        parsed = urllib.parse.urlsplit((origin or '').strip())
        if parsed.scheme not in ('http', 'https') or not parsed.netloc or parsed.path or parsed.query or parsed.fragment:
            return None
        # Trigger hostname/port validation (rejects malformed IPv6 brackets or invalid ports).
        if not parsed.hostname:
            return None
        _ = parsed.port
    except ValueError:
        return None
    return f'{parsed.scheme.lower()}://{parsed.netloc.lower()}'


def parse_allowed_origins(raw=None):
    value = os.environ.get('MCP_ALLOWED_ORIGINS') if raw is None else raw
    if value is None:
        return set(DEFAULT_ALLOWED_ORIGINS)
    origins = set()
    for item in value.split(','):
        norm = normalize_origin(item.strip().rstrip('/'))
        if norm:
            origins.add(norm)
    return origins


def _header_values(headers, name):
    get_all = getattr(headers, 'get_all', None)
    if callable(get_all):
        return get_all(name) or []
    val = headers.get(name)
    return [val] if val is not None else []


def extract_api_key(headers):
    """Extract EspoCRM API key from Authorization: Bearer <key> or X-Api-Key."""
    auth_vals = _header_values(headers, 'Authorization')
    xkey_vals = _header_values(headers, 'X-Api-Key')
    if len(auth_vals) > 1 or len(xkey_vals) > 1:
        return None, 'Duplicate authentication headers are not allowed.'
    auth = (auth_vals[0] if auth_vals else '').strip()
    x_key = (xkey_vals[0] if xkey_vals else '').strip()
    bearer = ''
    if auth:
        parts = auth.split(None, 1)
        if len(parts) != 2 or parts[0].lower() != 'bearer' or not parts[1].strip():
            return None, 'Authorization header must use Bearer <API_KEY> format.'
        bearer = parts[1].strip()
    if bearer and x_key and bearer != x_key:
        return None, 'Conflicting credentials in Authorization and X-Api-Key headers.'
    key = bearer or x_key
    if not key:
        return None, 'Missing API key. Pass Authorization: Bearer <API_KEY> or X-Api-Key.'
    if not KEY_RE.fullmatch(key):
        return None, 'Malformed API key.'
    return key, None


def accepts_json(accept_header):
    """RFC 9110 specificity-aware Accept evaluation for application/json."""
    if not accept_header or not accept_header.strip():
        return True
    best = {}  # specificity (3=exact, 2=type/*, 1=*/*) -> max q
    for part in accept_header.split(','):
        tokens = [t.strip() for t in part.split(';')]
        media = tokens[0].lower()
        if media == 'application/json':
            spec = 3
        elif media == 'application/*':
            spec = 2
        elif media == '*/*':
            spec = 1
        else:
            continue
        q = 1.0
        for p in tokens[1:]:
            k, sep, v = p.partition('=')
            if sep and k.strip().lower() == 'q':
                try:
                    q = float(v.strip())
                except ValueError:
                    q = 0.0
                break
        if spec not in best or q > best[spec]:
            best[spec] = q
    if not best:
        return False
    top_spec = max(best)
    return best[top_spec] > 0.0


def is_valid_jsonrpc_response(request):
    if request.get('jsonrpc') != '2.0' or 'id' not in request:
        return False
    identity = request.get('id')
    if isinstance(identity, (list, dict, bool)) or not isinstance(identity, (str, int, type(None))):
        return False
    has_result = 'result' in request
    has_error = 'error' in request
    if has_result == has_error:
        return False
    if has_error:
        err = request['error']
        if not isinstance(err, dict):
            return False
        if type(err.get('code')) is not int or not isinstance(err.get('message'), str):
            return False
    return True


def is_json_content_type(content_type):
    if not content_type:
        return False
    media = content_type.split(';', 1)[0].strip().lower()
    return media == 'application/json'


class AuthError(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status
        self.message = message


def verify_api_key(api):
    """Verify caller API key directly against EspoCRM without caching stale revocations."""
    try:
        user = api.request('GET', 'App/user')
    except mcp_server.ToolError as exc:
        msg = str(exc)
        if msg.startswith('EspoCRM HTTP 401:') or msg.startswith('EspoCRM HTTP 403:'):
            raise AuthError(401, 'Invalid or inactive EspoCRM API key.') from None
        raise AuthError(502, 'Upstream EspoCRM is unavailable.') from None
    if not isinstance(user, dict) or not user.get('user'):
        raise AuthError(502, 'Unexpected authentication response from EspoCRM.')
    return user


def make_handler(espocrm_url=None, allowed_origins=None, api_factory=None, verifier=None):
    resolved_url = espocrm_url or os.environ.get('ESPOCRM_URL', 'http://127.0.0.1:8090')
    # Validate configured ESPOCRM_URL at startup so misconfigurations fail fast.
    mcp_server.API(url=resolved_url, key='')
    origins = parse_allowed_origins() if allowed_origins is None else set(allowed_origins)
    build_api = api_factory or (lambda key: mcp_server.API(url=resolved_url, key=key))
    check_auth = verifier or verify_api_key

    class MCPHTTPHandler(http.server.BaseHTTPRequestHandler):
        protocol_version = 'HTTP/1.1'

        def _safe_route_label(self):
            raw_path = getattr(self, 'path', None)
            if not raw_path:
                return '<invalid>'
            path = urllib.parse.urlsplit(raw_path).path
            return path if path in ('/mcp', '/mcp/', '/mcp/health') else '<other>'

        def log_request(self, code='-', size='-'):
            # Never log raw requestline, query strings, headers, API keys, or payloads.
            cmd = getattr(self, 'command', '-')
            sys.stderr.write(f'[pr-agent-mcp] {cmd} {self._safe_route_label()} {code}\n')
            sys.stderr.flush()

        def log_message(self, fmt, *args):
            # Suppress raw requestline/query formatting from BaseHTTPRequestHandler errors.
            cmd = getattr(self, 'command', '-')
            sys.stderr.write(f'[pr-agent-mcp] {cmd} {self._safe_route_label()} error\n')
            sys.stderr.flush()

        def _has_request_body(self):
            if self.headers.get('Transfer-Encoding'):
                return True
            raw_len = (self.headers.get('Content-Length') or '').strip()
            return bool(raw_len and raw_len != '0')

        def _send_bytes(self, status, body=b'', content_type=None, extra_headers=None, close=False):
            if close:
                self.close_connection = True
            self.send_response(status)
            self.send_header('Cache-Control', 'no-store')
            self.send_header('X-Content-Type-Options', 'nosniff')
            if close:
                self.send_header('Connection', 'close')
            if content_type:
                self.send_header('Content-Type', content_type)
            if extra_headers:
                for k, v in extra_headers.items():
                    self.send_header(k, v)
            self.send_header('Content-Length', str(len(body)))
            self.end_headers()
            if body and self.command != 'HEAD':
                self.wfile.write(body)

        def _send_json(self, status, payload, extra_headers=None, close=False):
            data = json.dumps(payload, ensure_ascii=False, allow_nan=False, separators=(',', ':')).encode('utf-8')
            self._send_bytes(status, data, 'application/json; charset=utf-8', extra_headers, close=close)

        def _read_chunked_body(self):
            chunks = []
            total = 0
            while True:
                line = self.rfile.readline(1024)
                if not line or not line.endswith(b'\n'):
                    raise ValueError('Malformed chunk header.')
                size_token = line.strip().split(b';', 1)[0]
                try:
                    size = int(size_token, 16)
                except ValueError:
                    raise ValueError('Invalid chunk size.') from None
                if size < 0:
                    raise ValueError('Negative chunk size.')
                if size == 0:
                    # Consume optional trailer headers until empty line (strictly bounded).
                    terminated = False
                    for _ in range(33):
                        trailer = self.rfile.readline(8193)
                        if len(trailer) > 8192:
                            raise ValueError('Chunk trailer line too large.')
                        if trailer in (b'\r\n', b'\n'):
                            terminated = True
                            break
                        if not trailer:
                            raise ValueError('Truncated chunk trailer.')
                    if not terminated:
                        raise ValueError('Too many chunk trailer headers.')
                    break
                total += size
                if total > mcp_server.MAX_MESSAGE:
                    raise OverflowError('Request body exceeds 8 MiB limit.')
                data = self.rfile.read(size)
                if len(data) != size:
                    raise ValueError('Truncated chunk payload.')
                crlf = self.rfile.readline(4)
                if crlf not in (b'\r\n', b'\n'):
                    raise ValueError('Missing chunk terminator.')
                chunks.append(data)
            return b''.join(chunks)

        def _path(self):
            return urllib.parse.urlsplit(self.path).path

        def _check_origin(self, close_on_error=False):
            origin = self.headers.get('Origin')
            if origin is None:
                return True
            norm = normalize_origin(origin)
            if norm and norm in origins:
                return True
            self._send_json(403, {'error': 'Origin not allowed.'}, close=close_on_error)
            return False

        def do_HEAD(self):
            self.do_GET()

        def do_GET(self):
            close = self._has_request_body()
            path = self._path()
            if path == '/mcp/health':
                self._send_json(200, {'ok': True, 'service': 'pr-agent-mcp', 'transport': 'streamable-http'}, close=close)
                return
            if path in ('/mcp', '/mcp/'):
                if not self._check_origin(close_on_error=close):
                    return
                # Stateless Streamable HTTP server: SSE GET stream is not offered.
                self._send_json(
                    405,
                    {'error': 'Method Not Allowed. This stateless MCP server accepts POST /mcp.'},
                    {'Allow': 'POST'},
                    close=close,
                )
                return
            self._send_json(404, {'error': 'Not Found.'}, close=close)

        def do_DELETE(self):
            close = self._has_request_body()
            path = self._path()
            if path in ('/mcp', '/mcp/'):
                if not self._check_origin(close_on_error=close):
                    return
                self._send_json(
                    405,
                    {'error': 'Method Not Allowed. Stateless MCP server does not manage sessions.'},
                    {'Allow': 'POST'},
                    close=close,
                )
                return
            self._send_json(404, {'error': 'Not Found.'}, close=close)

        def do_POST(self):
            path = self._path()
            if path not in ('/mcp', '/mcp/'):
                self._send_json(404, {'error': 'Not Found.'}, close=True)
                return
            if not self._check_origin(close_on_error=True):
                return
            if not is_json_content_type(self.headers.get('Content-Type')):
                self._send_json(415, {'error': 'Content-Type must be application/json.'}, close=True)
                return
            accept_all = ', '.join(_header_values(self.headers, 'Accept'))
            if not accepts_json(accept_all):
                self._send_json(406, {'error': 'Accept header must allow application/json.'}, close=True)
                return
            proto_header = (self.headers.get('MCP-Protocol-Version') or '').strip()
            if proto_header and proto_header not in SUPPORTED_PROTOCOLS:
                self._send_json(400, {'error': f'Unsupported MCP-Protocol-Version: {proto_header}.'}, close=True)
                return

            te = (self.headers.get('Transfer-Encoding') or '').strip().lower()
            raw_len = self.headers.get('Content-Length')
            if te and raw_len is not None:
                self._send_json(400, {'error': 'Conflicting Transfer-Encoding and Content-Length headers.'}, close=True)
                return
            if te:
                if te != 'chunked':
                    self._send_json(501, {'error': f'Unsupported Transfer-Encoding: {te}.'}, close=True)
                    return
                length = None
            else:
                if raw_len is None:
                    self._send_json(411, {'error': 'Content-Length header is required.'}, close=True)
                    return
                try:
                    length = int(raw_len.strip())
                except ValueError:
                    self._send_json(400, {'error': 'Invalid Content-Length header.'}, close=True)
                    return
                if length <= 0:
                    self._send_json(400, mcp_server.rpc_error(None, -32700, 'Empty request body.'), close=True)
                    return
                if length > mcp_server.MAX_MESSAGE:
                    self._send_json(413, {'error': 'Request body exceeds 8 MiB limit.'}, close=True)
                    return

            key, key_err = extract_api_key(self.headers)
            if key_err:
                self._send_json(401, {'error': key_err}, {'WWW-Authenticate': 'Bearer realm="215lab-pr-crm"'}, close=True)
                return

            api = build_api(key)
            try:
                check_auth(api)
            except AuthError as err:
                extra = {'WWW-Authenticate': 'Bearer realm="215lab-pr-crm"'} if err.status == 401 else None
                self._send_json(err.status, {'error': err.message}, extra, close=True)
                return

            if te == 'chunked':
                try:
                    body = self._read_chunked_body()
                except OverflowError:
                    self._send_json(413, {'error': 'Request body exceeds 8 MiB limit.'}, close=True)
                    return
                except ValueError:
                    self._send_json(400, mcp_server.rpc_error(None, -32700, 'Malformed chunked request body.'), close=True)
                    return
                if not body:
                    self._send_json(400, mcp_server.rpc_error(None, -32700, 'Empty request body.'))
                    return
            else:
                body = self.rfile.read(length)
                if len(body) != length:
                    self._send_json(400, mcp_server.rpc_error(None, -32700, 'Truncated request body.'), close=True)
                    return

            try:
                request = json.loads(
                    body.decode('utf-8'),
                    parse_constant=lambda x: (_ for _ in ()).throw(ValueError(x)),
                )
            except (ValueError, UnicodeError):
                self._send_json(400, mcp_server.rpc_error(None, -32700, 'Parse error: invalid JSON.'))
                return

            if not isinstance(request, dict):
                self._send_json(400, mcp_server.rpc_error(None, -32600, 'Invalid JSON-RPC 2.0 request object.'))
                return

            # JSON-RPC responses from clients (no method, valid id, exclusive result/error) -> 202 Accepted.
            if 'method' not in request:
                if is_valid_jsonrpc_response(request):
                    self._send_bytes(202)
                else:
                    self._send_json(400, mcp_server.rpc_error(None, -32600, 'Invalid JSON-RPC 2.0 message.'))
                return

            srv = mcp_server.Server(api=api)
            response = srv.dispatch(request)
            if response is None:
                # Valid JSON-RPC notification (e.g. notifications/initialized).
                self._send_bytes(202)
                return

            extra = {}
            if request.get('method') == 'initialize' and isinstance(response.get('result'), dict):
                negotiated = response['result'].get('protocolVersion')
                if negotiated:
                    extra['MCP-Protocol-Version'] = negotiated
            elif proto_header:
                extra['MCP-Protocol-Version'] = proto_header

            # Invalid JSON-RPC envelope returns HTTP 400 with JSON-RPC error body.
            status = 400 if isinstance(response.get('error'), dict) and response['error'].get('code') == -32600 else 200
            self._send_json(status, response, extra)

    return MCPHTTPHandler


def run_http_server(host=None, port=None, espocrm_url=None, allowed_origins=None):
    bind_host = host or os.environ.get('MCP_HOST', DEFAULT_HOST)
    bind_port = int(port if port is not None else os.environ.get('MCP_PORT', str(DEFAULT_PORT)))
    handler = make_handler(espocrm_url=espocrm_url, allowed_origins=allowed_origins)
    httpd = http.server.ThreadingHTTPServer((bind_host, bind_port), handler)
    httpd.daemon_threads = True

    def _shutdown(signum, _frame):
        sys.stderr.write(f'[pr-agent-mcp] Received signal {signum}, shutting down...\n')
        sys.stderr.flush()
        raise KeyboardInterrupt()

    signal.signal(signal.SIGTERM, _shutdown)
    sys.stderr.write(f'[pr-agent-mcp] Listening on http://{bind_host}:{bind_port}/mcp\n')
    sys.stderr.flush()
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        httpd.server_close()
    return 0


if __name__ == '__main__':
    try:
        sys.exit(run_http_server())
    except mcp_server.ToolError as error:
        sys.stderr.write(f'PR Agent MCP HTTP configuration error: {error}\n')
        sys.exit(1)
