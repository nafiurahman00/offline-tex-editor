"""GitHub discovery and authenticated cloning, without network access or real credentials."""
import json
import subprocess
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from offline_tex_editor import github, server


def completed(stdout='', stderr='', returncode=0):
    return subprocess.CompletedProcess(['gh'], returncode, stdout, stderr)


class Repositories(unittest.TestCase):
    @patch('offline_tex_editor.github.subprocess.run')
    def test_all_pages_are_combined_without_returning_extra_fields(self, run):
        first = [{'full_name': f'writer/paper-{i}', 'description': None, 'private': True} for i in range(100)]
        last = [{'full_name': 'team/journal', 'description': 'A paper\nwith equations', 'archived': True,
                 'clone_url': 'https://secret@example.test/repo', 'token': 'secret'}, first[0]]
        run.side_effect = [completed('writer\n'), completed(json.dumps(first) + '\n' + json.dumps(last) + '\n')]
        result = github.repositories()
        self.assertEqual(result['account'], 'writer')
        self.assertEqual(len(result['repositories']), 101)
        self.assertEqual(result['repositories'][-1], {
            'full_name': 'team/journal', 'description': 'A paper\nwith equations', 'private': False,
            'archived': True, 'url': 'https://github.com/team/journal',
        })
        self.assertTrue(result['repositories'][0]['private'])
        self.assertNotIn('secret', json.dumps(result))
        self.assertIn('--paginate', run.call_args.args[0])
        self.assertEqual(run.call_args.kwargs['env']['GH_PROMPT_DISABLED'], '1')

    @patch('offline_tex_editor.github.subprocess.run')
    def test_empty_account(self, run):
        run.side_effect = [completed('writer\n'), completed('[]\n')]
        self.assertEqual(github.repositories(), {'account': 'writer', 'repositories': []})

    @patch('offline_tex_editor.github.subprocess.run', side_effect=FileNotFoundError())
    def test_missing_cli_explains_url_fallback(self, run):
        with self.assertRaisesRegex(github.GitHubError, 'Install GitHub CLI.*repository URL'):
            github.repositories()

    @patch('offline_tex_editor.github.subprocess.run')
    def test_auth_network_and_rate_limit_errors_do_not_expose_cli_output(self, run):
        for message, expected in [('HTTP 401 token=secret', 'gh auth login'),
                                  ('To get started, run: gh auth login secret', 'gh auth login'),
                                  ('HTTP 403 secret', 'permissions'),
                                  ('API rate limit exceeded secret', 'request limit'),
                                  ('could not resolve host secret', 'connection')]:
            with self.subTest(message=message):
                run.return_value = completed(stderr=message, returncode=1)
                with self.assertRaisesRegex(github.GitHubError, expected) as raised:
                    github.repositories()
                self.assertNotIn('secret', str(raised.exception))

    @patch('offline_tex_editor.github.subprocess.run', side_effect=subprocess.TimeoutExpired(['gh'], 90))
    def test_timeout_has_actionable_error(self, run):
        with self.assertRaisesRegex(github.GitHubError, 'connection.*refresh'):
            github.repositories()

    @patch('offline_tex_editor.github.subprocess.run')
    def test_malformed_repository_responses_are_rejected(self, run):
        for output in ('not json', '{}', '[null]', '[{"full_name":"https://other.test/repo"}]'):
            with self.subTest(output=output):
                run.side_effect = [completed('writer\n'), completed(output)]
                with self.assertRaisesRegex(github.GitHubError, 'unexpected repository response'):
                    github.repositories()


class Clone(unittest.TestCase):
    def test_repository_list_clones_with_gh_credentials_and_url_keeps_existing_credentials(self):
        with tempfile.TemporaryDirectory() as tmp:
            destination = Path(tmp) / 'paper'
            for use_gh_auth in (True, False):
                with self.subTest(use_gh_auth=use_gh_auth), \
                        patch.object(server, 'unique_project_dir', return_value=destination), \
                        patch.object(server.shutil, 'which', return_value='/usr/bin/gh'), \
                        patch.object(server.subprocess, 'run', return_value=completed()) as run, \
                        patch.object(server.project, 'resolve_main'), \
                        patch.object(server, 'activate_project', return_value={'active': True}):
                    result = server.project_github({'url': 'https://github.com/team/paper', 'use_gh_auth': use_gh_auth})
                    self.assertTrue(result['active'])
                    command = run.call_args.args[0]
                    self.assertEqual(command[-4:], ['clone', '--', 'https://github.com/team/paper', str(destination)])
                    self.assertEqual('credential.https://github.com.helper=!gh auth git-credential' in command, use_gh_auth)
                    self.assertEqual(run.call_args.kwargs['env']['GIT_TERMINAL_PROMPT'], '0')

    @patch('offline_tex_editor.server.subprocess.run')
    def test_credentials_never_used_for_other_hosts(self, run):
        for url in ('https://example.test/team/paper', 'https://github.com@example.test/team/paper',
                    'https://user:secret@github.com/team/paper', 'https://github.com/team/paper?token=secret'):
            with self.subTest(url=url), self.assertRaises(server.UserError):
                server.project_github({'url': url, 'use_gh_auth': True})
        run.assert_not_called()
