"""AI transport and API tests. No real model, credentials or network service needed."""
import http.client
import json
import os
import sys
import tempfile
import threading
import time
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch

from offline_tex_editor import ai, server


def wait_for(manager, ident):
    deadline = time.monotonic() + 5
    while time.monotonic() < deadline:
        result = manager.status(ident)
        if not result['running']:
            return result
        time.sleep(.02)
    raise AssertionError('AI worker did not finish')


class LocalModel(BaseHTTPRequestHandler):
    def log_message(self, *_):
        pass

    def do_POST(self):
        data = json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        self.server.received.append((self.path, data, self.headers.get('Authorization')))
        payload = self.server.payload
        raw = json.dumps(payload).encode()
        self.send_response(self.server.code)
        self.send_header('Content-Length', str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)


class AITests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.config = Path(self.tmp.name) / 'config' / 'ai.json'
        self.manager = ai.Manager(True, self.config)
        self.addCleanup(self.manager.cancel)

    def request(self, **kw):
        return dict(provider='ollama', action='rewrite', path='main.tex', text='They is clear.', **kw)

    def test_disabled_mode_and_global_profiles(self):
        disabled = ai.Manager(False, self.config)
        self.assertEqual(disabled.providers(), {'enabled': False, 'providers': []})
        with self.assertRaisesRegex(ai.AIError, '--ai'):
            disabled.start(self.request(), {})
        self.assertFalse(self.config.exists())
        self.manager.save(dict(id='ollama', name='My model', kind='ollama', model='test',
                               url='http://127.0.0.1:11434'))
        loaded = ai.Manager(True, self.config).providers()['providers']
        self.assertEqual(loaded[-1]['model'], 'test')
        self.manager.save({'delete': True, 'id': 'ollama'})
        self.assertNotIn('ollama', [p['id'] for p in ai.Manager(True, self.config).providers()['providers']])
        if os.name != 'nt':
            self.assertEqual(self.config.stat().st_mode & 0o777, 0o600)

    def test_local_addresses_and_input_limits(self):
        for url in ('https://example.com', 'http://127.0.0.1.evil.test', 'http://user@localhost',
                    'http://localhost/?token=secret', 'file:///tmp/model', 'http://localhost/#x',
                    'http://127.0.0.2', 'http://localhost:0'):
            with self.subTest(url=url), self.assertRaises(ai.AIError):
                ai.local_url(url)
        self.assertEqual(ai.local_url('http://[::1]:1234/v1/'), 'http://[::1]:1234/v1')
        with self.assertRaisesRegex(ai.AIError, 'at most'):
            ai.prompt_for(dict(self.request(), text='x' * (ai.MAX_TEXT + 1)), {})
        with self.assertRaisesRegex(ai.AIError, 'instruction'):
            ai.prompt_for(dict(self.request(), action='edit'), {})
        with self.assertRaisesRegex(ai.AIError, 'JSON array'):
            self.manager.save({'name': 'Bad', 'kind': 'command', 'argv': 'echo test'})

    def model_server(self):
        model = ThreadingHTTPServer(('127.0.0.1', 0), LocalModel)
        model.received, model.code = [], 200
        threading.Thread(target=model.serve_forever, daemon=True).start()
        self.addCleanup(model.server_close)
        self.addCleanup(model.shutdown)
        return model

    def test_ollama_and_local_compatible_chat(self):
        model = self.model_server()
        for kind in ('ollama', 'local'):
            model.payload = ({'message': {'content': '```latex\nThey are clear.\n```'}, 'done': True}
                             if kind == 'ollama' else
                             {'choices': [{'message': {'content': 'They are clear.'}, 'finish_reason': 'stop'}]})
            self.manager.save(dict(id='ollama', name='Fake local', kind=kind, model='test-model',
                                   url=f'http://localhost:{model.server_port}' + ('/v1' if kind == 'local' else ''),
                                   token_env='OTE_TEST_TOKEN'))
            with patch.dict(os.environ, OTE_TEST_TOKEN='private-local-token', HTTP_PROXY='http://unreachable.invalid'):
                result = wait_for(self.manager, self.manager.start(self.request(), {})['id'])
            self.assertEqual(result.get('text'), 'They are clear.', result)
            path, body, auth = model.received[-1]
            self.assertEqual(path, '/api/chat' if kind == 'ollama' else '/v1/chat/completions')
            self.assertEqual(body['model'], 'test-model')
            self.assertFalse(body['stream'])
            self.assertEqual(auth, 'Bearer private-local-token')
            self.assertEqual(json.loads(body['messages'][1]['content'])['target'], 'They is clear.')

    def test_reject_truncated_malformed_and_redirected_results(self):
        model = self.model_server()
        self.manager.save(dict(id='ollama', name='Fake', kind='local', model='test',
                               url=f'http://127.0.0.1:{model.server_port}/v1'))
        for code, payload, error in [
            (200, {'choices': [{'message': {'content': 'partial'}, 'finish_reason': 'length'}]}, 'incomplete'),
            (200, {'surprise': True}, 'invalid'),
            (302, {}, 'HTTP 302'),
            (401, {'error': 'private-provider-details'}, 'HTTP 401'),
        ]:
            model.code, model.payload = code, payload
            result = wait_for(self.manager, self.manager.start(self.request(), {})['id'])
            self.assertIn(error, result.get('error', ''), result)
            self.assertNotIn('text', result)
            self.assertNotIn('private-provider-details', str(result))

    def test_custom_harness_stdin_isolation_and_diagnostics(self):
        code = 'import sys,os,json; s=sys.stdin.read(); print(json.dumps({"cwd":os.getcwd(),"prompt":s}))'
        self.manager.save(dict(id='custom', name='Fake harness', kind='command', argv=[sys.executable, '-c', code]))
        body = dict(self.request(), provider='custom', action='fix', context='File context', instruction='Fix this.')
        result = wait_for(self.manager, self.manager.start(body, {'errors': [{'message': 'Missing $ inserted.'}]})['id'])
        output = json.loads(result['text'])
        self.assertNotEqual(Path(output['cwd']), Path.cwd())
        self.assertFalse(Path(output['cwd']).exists())
        self.assertIn('Missing $ inserted.', output['prompt'])
        self.assertIn('File context', output['prompt'])
        self.assertIn('Fix this.', output['prompt'])

    def test_windows_line_endings(self):
        self.assertEqual(ai.clean_result('One.\r\nTwo.\r\n', 'rewrite'), 'One.\nTwo.\n')
        self.assertEqual(ai.clean_result('```latex\r\nOne.\r\nTwo.\r\n```\r\n', 'fix'), 'One.\nTwo.')
        self.assertEqual(ai.clean_result('Old Mac\rline.', 'explain'), 'Old Mac\nline.')
        # A command-line tool that writes \r\n, as most do on Windows: the suggestion has no stray \r.
        code = 'import sys; sys.stdin.read(); sys.stdout.buffer.write(b"```latex\\r\\nOne.\\r\\nTwo.\\r\\n```\\r\\n")'
        self.manager.save(dict(id='crlf', name='Windows harness', kind='command', argv=[sys.executable, '-c', code]))
        result = wait_for(self.manager, self.manager.start(dict(self.request(), provider='crlf'), {})['id'])
        self.assertEqual(result.get('text'), 'One.\nTwo.', result)

    def test_harness_failure_timeout_and_cancellation(self):
        for code, timeout, expected in [('import sys; sys.stderr.write("SECRET"); sys.exit(3)', 3, 'code 3'),
                                        ('import time; time.sleep(10)', 1, 'timed out')]:
            self.manager.save(dict(id='custom', name='Fake', kind='command', timeout=timeout,
                                   argv=[sys.executable, '-c', code]))
            result = wait_for(self.manager, self.manager.start(dict(self.request(), provider='custom'), {})['id'])
            self.assertIn(expected, result['error'])
            self.assertNotIn('SECRET', str(result))
        self.manager.save(dict(id='custom', name='Fake', kind='command',
                               argv=[sys.executable, '-c', 'import time; time.sleep(10)']))
        ident = self.manager.start(dict(self.request(), provider='custom'), {})['id']
        with self.assertRaisesRegex(ai.AIError, 'already running'):
            self.manager.start(dict(self.request(), provider='custom'), {})
        self.manager.cancel('another-request')
        self.assertTrue(self.manager.status(ident)['running'])
        self.manager.cancel(ident)
        self.assertIn('cancelled', wait_for(self.manager, ident)['error'])

    def test_builtin_harness_permissions(self):
        for kind in ('claude', 'codex'):
            cmd = ai.command_for(ai.profile(dict(id=kind, kind=kind, name=kind)))
            self.assertNotIn('--dangerously-skip-permissions', cmd)
            if kind == 'claude':
                self.assertEqual(cmd[cmd.index('--tools') + 1], '')
                self.assertIn('--strict-mcp-config', cmd)
            else:
                self.assertEqual(cmd[cmd.index('--sandbox') + 1], 'read-only')
                self.assertIn('--ignore-user-config', cmd)
                self.assertEqual(cmd[-1], '-')


class AIStartup(unittest.TestCase):
    def test_default_and_explicit_cli_modes(self):
        for flags, enabled in [([], True), (['--ai'], True), (['--no-ai'], False)]:
            with self.subTest(flags=flags), patch.object(server, 'run_editor') as run:
                server.main(flags)
                self.assertEqual(run.call_args.args[0].ai, enabled)

    def test_default_configuration_does_not_contact_a_provider(self):
        with tempfile.TemporaryDirectory() as root, patch.object(ai, 'run_http') as http_call, \
                patch.object(ai.subprocess, 'Popen') as popen:
            Path(root, 'main.tex').write_text('Hello', encoding='utf-8')
            server.configure(Path(root), ai_config=Path(root) / 'ai.json')
            self.assertTrue(server.ai_manager.providers()['enabled'])
            self.assertIsNone(server.ai_manager.job)
            http_call.assert_not_called()
            popen.assert_not_called()
            self.assertFalse(Path(root, 'ai.json').exists())


class AIAPI(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        (self.root / 'main.tex').write_text('Original file.', encoding='utf-8')
        server.configure(self.root, ai_enabled=True, ai_config=self.root / 'private-config' / 'ai.json')
        self.srv = server.make_server('127.0.0.1', 0)
        threading.Thread(target=self.srv.serve_forever, daemon=True).start()

    def tearDown(self):
        server.ai_manager.cancel()
        self.srv.shutdown()
        self.srv.server_close()
        self.tmp.cleanup()

    def call(self, method, path, body=None, headers=None):
        conn = http.client.HTTPConnection('127.0.0.1', self.srv.server_port)
        conn.request(method, path, json.dumps(body) if body is not None else None,
                     headers=headers or {'Content-Type': 'application/json'})
        res = conn.getresponse()
        data = json.loads(res.read())
        conn.close()
        return res.status, data

    def test_real_api_preserves_files_and_rejects_cross_origin(self):
        profile = dict(id='test', name='Test', kind='command',
                       argv=[sys.executable, '-c', 'import sys; sys.stdin.read(); print("Suggested replacement.")'])
        code, _ = self.call('POST', '/api/ai/providers', profile)
        self.assertEqual(code, 200)
        body = dict(provider='test', action='rewrite', path='main.tex', text='Unsaved content.')
        code, result = self.call('POST', '/api/ai/request', body)
        self.assertEqual(code, 200, result)
        result = wait_for(server.ai_manager, result['id'])
        self.assertEqual(result['text'], 'Suggested replacement.\n')
        code, status = self.call('GET', '/api/ai/status?id=' + result['id'])
        self.assertEqual(code, 200)
        self.assertFalse(status['running'])
        self.assertEqual((self.root / 'main.tex').read_text(), 'Original file.')
        code, _ = self.call('POST', '/api/ai/request', body, headers={
            'Content-Type': 'application/json', 'Origin': 'https://evil.example'})
        self.assertEqual(code, 403)
        code, _ = self.call('POST', '/api/ai/request', dict(body, path='../outside.tex'))
        self.assertEqual(code, 403)
        code, _ = self.call('POST', '/api/ai/request', dict(body, path='build/private.tex'))
        self.assertNotEqual(code, 200)

    def test_disabled_api_never_runs_provider(self):
        server.configure(self.root, ai_enabled=False)
        code, data = self.call('GET', '/api/ai/providers')
        self.assertEqual((code, data['enabled']), (200, False))
        code, data = self.call('POST', '/api/ai/request', {})
        self.assertEqual(code, 400)
        self.assertIn('--ai', data['error'])


if __name__ == '__main__':
    unittest.main()
