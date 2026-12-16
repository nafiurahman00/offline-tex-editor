"""Tests for starting the editor without a terminal (offline_tex_editor/launcher.py, --shortcut, --reuse, the log file,
Quit, finding TeX and the setup card's status, and the settings switches for grammar checking and shell escape).
Standard library only:

    python3 -m unittest discover -s tests -v
"""
import http.server
import io
import os
import plistlib
import shutil
import stat
import sys
import tempfile
import threading
import time
import unittest
import urllib.request
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from offline_tex_editor import grammar, launcher, server  # noqa: E402
from test_server import ServerCase  # noqa: E402

REPO = Path(__file__).resolve().parent.parent


def executable(path, text='#!/bin/sh\n'):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text)
    path.chmod(path.stat().st_mode | stat.S_IXUSR)
    return path


class Shortcuts(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.home = Path(self.tmp.name).resolve() / 'home dir'
        self.home.mkdir()
        # a home of its own for xdg-user-dir, gio and update-desktop-database too
        self.env = {'HOME': str(self.home), 'XDG_CONFIG_HOME': str(self.home / '.config'), 'PATH': os.environ['PATH'],
                    'XDG_DATA_HOME': str(self.home / '.local' / 'share')}

    def tearDown(self):
        self.tmp.cleanup()

    def test_what_the_shortcut_runs(self):
        python, args, workdir = launcher.launch('/usr/bin/python3', 'linux')
        self.assertEqual((python, args), (Path('/usr/bin/python3'), ['-m', 'offline_tex_editor', '--open', '--reuse', '--log']))
        self.assertEqual(workdir, REPO)   # from a source checkout, python -m finds the package there
        # on Windows, pythonw, so that no console window stays open
        bin_dir = self.home / 'Python313'
        for name in ('python.exe', 'pythonw.exe'):
            executable(bin_dir / name)
        self.assertEqual(launcher.launch(bin_dir / 'python.exe', 'win32')[0], bin_dir / 'pythonw.exe')
        (bin_dir / 'pythonw.exe').unlink()
        self.assertEqual(launcher.launch(bin_dir / 'python.exe', 'win32')[0], bin_dir / 'python.exe')

    @unittest.skipIf(os.name == 'nt', 'POSIX paths, which Windows would write with backslashes')
    def test_desktop_entry_quoting(self):
        self.assertEqual(launcher.desktop_arg('/usr/bin/python3'), '/usr/bin/python3')
        self.assertEqual(launcher.desktop_arg('/home/a b/python'), '"/home/a b/python"')
        self.assertEqual(launcher.desktop_arg('/x/$HOME`"'), '"/x/\\\\$HOME\\\\`\\\\""')
        self.assertEqual(launcher.desktop_arg('100%'), '100%%')
        self.assertEqual(launcher.desktop_arg('--open'), '--open')

    @unittest.skipIf(os.name == 'nt', 'POSIX paths, which Windows would write with backslashes')
    def test_linux(self):
        (self.home / 'Desktop').mkdir()
        made = launcher.create_shortcut('linux', python='/opt/py env/bin/python3', home=self.home, env=self.env)
        menu = self.home / '.local/share/applications/offline-tex-editor.desktop'
        self.assertEqual(made, [menu, self.home / 'Desktop' / 'offline-tex-editor.desktop'])
        entry = menu.read_text()
        self.assertIn('\nName=Offline TeX Editor\n', entry)
        self.assertIn('\nExec="/opt/py env/bin/python3" -m offline_tex_editor --open --reuse --log\n', entry)
        self.assertIn(f'\nPath={REPO}\n', entry)
        self.assertIn('\nTerminal=false\n', entry)
        icon = self.home / '.local/share/icons/hicolor/256x256/apps/offline-tex-editor.png'
        self.assertIn(f'\nIcon={icon}\n', entry)
        self.assertEqual(icon.read_bytes(), (REPO / 'offline_tex_editor/static/app-icon.png').read_bytes())
        self.assertTrue((self.home / '.local/share/icons/hicolor/scalable/apps/offline-tex-editor.svg').is_file())
        on_desktop = made[1]
        self.assertEqual(on_desktop.read_text(), entry)
        self.assertTrue(os.access(on_desktop, os.X_OK))
        # again: the same files, rewritten; and with no desktop folder, the menu entry only
        shutil.rmtree(self.home / 'Desktop')
        self.assertEqual(launcher.create_shortcut('linux', python='/usr/bin/python3', home=self.home, env=self.env), [menu])

    @unittest.skipIf(os.name == 'nt', 'POSIX paths, which Windows would write with backslashes')
    def test_macos(self):
        made = launcher.create_shortcut('darwin', python="/Users/o'neil/py/bin/python3", home=self.home, env=self.env)
        app = self.home / 'Applications' / 'Offline TeX Editor.app'
        self.assertEqual(made, [app])
        with open(app / 'Contents/Info.plist', 'rb') as f:
            info = plistlib.load(f)
        self.assertEqual((info['CFBundleExecutable'], info['CFBundleIconFile'], info['LSUIElement']),
                         ('offline-tex-editor', 'app-icon', True))
        self.assertTrue((app / 'Contents/Resources/app-icon.icns').is_file())
        script = app / 'Contents/MacOS/offline-tex-editor'
        self.assertTrue(os.access(script, os.X_OK))
        text = script.read_text()
        self.assertIn('/usr/libexec/path_helper -s', text)   # MacTeX's folder, which apps do not get
        self.assertIn(f"cd '{REPO}' || exit 1\n", text)
        self.assertIn("\n'/Users/o'\\''neil/py/bin/python3' '-m' 'offline_tex_editor' '--open' '--reuse' '--log' "
                      "</dev/null >/dev/null 2>&1 &\n", text)   # the app ends at once, so a second click starts it again

    def test_windows(self):
        bin_dir = self.home / 'Python313'
        for name in ('python.exe', 'pythonw.exe'):
            executable(bin_dir / name)
        calls = []

        def run(cmd, **kw):
            calls.append((cmd, kw['env']))
            return type('Done', (), {'returncode': 0, 'stdout': 'C:\\Start\\Offline TeX Editor.lnk\r\nC:\\Desk\\Offline TeX Editor.lnk\r\n', 'stderr': ''})()

        with patch.object(launcher.shutil, 'which', return_value='C:\\pwsh\\powershell.exe'), \
                patch.object(launcher.subprocess, 'run', run):
            made = launcher.create_shortcut('win32', python=bin_dir / 'python.exe', home=self.home, env=self.env)
        self.assertEqual(made, [Path('C:\\Start\\Offline TeX Editor.lnk'), Path('C:\\Desk\\Offline TeX Editor.lnk')])
        (cmd, env), = calls
        self.assertEqual(cmd[:2], ['C:\\pwsh\\powershell.exe', '-NoProfile'])
        self.assertNotIn(str(bin_dir), cmd[-1])   # paths go in the environment, never into the script
        self.assertEqual((env['OTE_TARGET'], env['OTE_ARGS'], env['OTE_DIR'], env['OTE_DESKTOP']),
                         (str(bin_dir / 'pythonw.exe'), '-m offline_tex_editor --open --reuse --log', str(REPO), '1'))
        self.assertTrue(env['OTE_ICON'].endswith('app-icon.ico'))
        with patch.object(launcher.shutil, 'which', return_value=None):
            with self.assertRaises(OSError):
                launcher.create_shortcut('win32', python=bin_dir / 'python.exe', home=self.home, env=self.env)

    def test_the_command_line_option(self):
        with patch.object(server.launcher, 'create_shortcut', return_value=[Path('/a/b.desktop')]) as make, \
                patch('builtins.print') as out:
            self.assertIsNone(server.main(['--shortcut']))
        make.assert_called_once_with()
        self.assertIn(str(Path('/a/b.desktop')), out.call_args[0][0])
        with patch.object(server.launcher, 'create_shortcut', side_effect=OSError('PowerShell is needed')):
            with self.assertRaises(SystemExit) as e:
                server.main(['--shortcut'])
        self.assertIn('PowerShell is needed', str(e.exception))


class FindingTeX(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.base = Path(self.tmp.name)
        self.empty = self.base / 'empty'
        self.empty.mkdir()

    def tearDown(self):
        self.tmp.cleanup()

    def tools(self, folder, names=('latexmk', 'pdflatex', 'synctex')):
        """TeX's programs, named as on this computer: shutil.which only finds programs with .exe on Windows."""
        for name in names:
            executable(folder / launcher.exe(name))
        return folder

    def test_added_when_not_on_the_path(self):
        tex = self.tools(self.base / 'texlive/2026/bin/x86_64-linux')
        env = {'PATH': str(self.empty)}
        with patch.object(launcher, 'registry_path', return_value=[]):
            self.assertEqual(launcher.add_tex_to_path(None, env, [str(self.base / 'nothing'), str(tex)]), [str(tex)])
            self.assertEqual(env['PATH'], f'{tex}{os.pathsep}{self.empty}')
            self.assertEqual(launcher.add_tex_to_path(None, env, [str(tex)]), [])   # found now: nothing to add

    def test_windows_perl_for_miktex(self):
        miktex, perl = self.base / 'MiKTeX/miktex/bin/x64', self.base / 'Strawberry/perl/bin'
        executable(miktex / 'latexmk.exe')
        executable(perl / 'perl.exe')
        env = {'PATH': str(self.empty)}
        self.assertEqual(launcher.add_tex_to_path('win32', env, [str(miktex), str(perl)]), [str(miktex), str(perl)])
        self.assertEqual(env['PATH'], f'{perl};{miktex};{self.empty}')

    def test_status(self):
        env, kind = {'PATH': str(self.empty)}, launcher.system()
        with patch.object(launcher, 'tex_folders', return_value=[]), patch.object(launcher, 'registry_path', return_value=[]):
            self.assertEqual(launcher.tex_status(None, env),
                             {'system': kind, 'ready': False, 'missing': ['latexmk', 'pdflatex', 'synctex']})
            env = {'PATH': str(self.tools(self.base / 'TeX Live' / 'bin'))}
            self.assertEqual(launcher.tex_status(None, env), {'system': kind, 'ready': True, 'missing': []})

    def test_usual_places(self):
        self.assertEqual([launcher.system(p) for p in ('win32', 'darwin', 'linux')], ['windows', 'macos', 'linux'])
        folders = launcher.tex_folders('darwin', {}, Path('/Users/a'))
        self.assertEqual(folders[0], '/Library/TeX/texbin')
        folders = launcher.tex_folders('win32', {'LOCALAPPDATA': 'C:\\Users\\a\\AppData\\Local'}, Path('C:/Users/a'))
        self.assertIn(os.path.join('C:\\Users\\a\\AppData\\Local', 'Programs', 'MiKTeX', 'miktex', 'bin', 'x64'), folders)


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


class Running(unittest.TestCase):
    def test_finds_only_an_editor(self):
        editor = server.make_server('127.0.0.1', 0)
        other = http.server.ThreadingHTTPServer(('127.0.0.1', 0), Quiet)   # another program's web server
        free = server.make_server('127.0.0.1', 0)
        free_port = free.server_address[1]
        free.server_close()
        try:
            for s in (editor, other):
                threading.Thread(target=s.serve_forever, daemon=True).start()
            e, o = editor.server_address[1], other.server_address[1]
            self.assertEqual(launcher.running_editor([free_port, o, e]), f'http://127.0.0.1:{e}/')
            self.assertIsNone(launcher.running_editor([free_port, o]))
        finally:
            for s in (editor, other):
                s.shutdown()
                s.server_close()

    def test_free_ports_are_not_asked(self):
        """Asking a port where nothing listens takes two seconds on Windows: the shortcut would wait for 20 of them."""
        free = server.make_server('127.0.0.1', 0)
        free_port = free.server_address[1]
        free.server_close()
        self.assertFalse(launcher.in_use(free_port))
        with patch.object(launcher.urllib.request, 'build_opener') as opener:
            self.assertIsNone(launcher.running_editor([free_port]))
        opener.return_value.open.assert_not_called()
        busy = server.make_server('127.0.0.1', 0)
        try:
            self.assertTrue(launcher.in_use(busy.server_address[1]))
        finally:
            busy.server_close()

    def test_starts_without_looking_up_the_host_name(self):
        """socket.getfqdn, which HTTPServer calls, waits for DNS: up to half a minute on an offline Mac."""
        with patch.object(server.socket, 'getfqdn', side_effect=AssertionError('looked up the host name')):
            srv = server.make_server('127.0.0.1', 0)
        try:
            self.assertEqual(srv.server_name, '127.0.0.1')
            self.assertEqual(srv.server_port, srv.server_address[1])
        finally:
            srv.server_close()

    def test_reuse_opens_the_running_one(self):
        with patch.object(server.launcher, 'running_editor', return_value='http://127.0.0.1:8765/'), \
                patch.object(server, 'make_server') as make, patch.object(server.webbrowser, 'open') as browse, \
                patch.multiple(server, ROOT=None, ALLOWED_HOSTS=set(), ANY_HOST=False, SHELL_ESCAPE=False,
                               PROJECT_OPTIONS={}, NO_INITIAL_COMPILE=False), patch('builtins.print'):
            self.assertIsNone(server.main(['--reuse', '--open', '--no-initial-compile']))
        make.assert_not_called()
        browse.assert_called_once_with('http://127.0.0.1:8765/')
        # with a project, or a port, of its own: never someone else's editor
        with patch.object(server.launcher, 'running_editor') as running, patch.object(server, 'make_server') as make, \
                patch.multiple(server, ROOT=None, ALLOWED_HOSTS=set(), ANY_HOST=False, SHELL_ESCAPE=False,
                               PROJECT_OPTIONS={}, NO_INITIAL_COMPILE=False), patch('builtins.print'):
            make.return_value.server_address = ('127.0.0.1', 8770)
            server.main(['--reuse', '--port', '8770', '--no-initial-compile'])
            running.assert_not_called()


class LogFile(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.home = Path(self.tmp.name)
        self.env = patch.dict(os.environ, {'XDG_DATA_HOME': self.tmp.name, 'LOCALAPPDATA': self.tmp.name})
        self.env.start()

    def tearDown(self):
        self.env.stop()
        self.tmp.cleanup()

    def without_a_console(self, text):
        with patch.object(sys, 'stdout', None), patch.object(sys, 'stderr', None):
            log = launcher.log_to_file(home=self.home)
            print(text)
            print('to stderr too', file=sys.stderr)
            sys.stdout.close()
        return log

    def test_without_a_console(self):
        log = self.without_a_console('hello from pythonw')
        self.assertEqual(log, launcher.data_home(home=self.home) / 'editor.log')
        lines = log.read_text(encoding='utf-8').splitlines()
        self.assertRegex(lines[0], r'^--- \d{4}-\d\d-\d\d \d\d:\d\d:\d\d Offline TeX Editor ')
        self.assertEqual(lines[1:], ['hello from pythonw', 'to stderr too'])
        self.without_a_console('started again')   # added to the end
        self.assertEqual(log.read_text(encoding='utf-8').splitlines()[-2:], ['started again', 'to stderr too'])
        self.assertIsNone(launcher.log_to_file())   # with a console: nothing to do

    def test_always(self):
        """--log, which the shortcut passes: also when there is somewhere to write (macOS and Linux)."""
        console = io.StringIO()
        with patch.object(sys, 'stdout', console), patch.object(sys, 'stderr', console):
            log = launcher.log_to_file(home=self.home, always=True)
            print('into the log')
            sys.stdout.close()
        self.assertEqual(console.getvalue(), '')
        self.assertEqual(log.read_text(encoding='utf-8').splitlines()[1:], ['into the log'])
        with patch.object(server.launcher, 'log_to_file') as log_to_file, \
                patch.object(server.launcher, 'create_shortcut', return_value=[]), patch('builtins.print'):
            server.main(['--shortcut'])
            log_to_file.assert_called_once_with(always=False)
            log_to_file.reset_mock()
            server.main(['--shortcut', '--log'])
            log_to_file.assert_called_once_with(always=True)

    def test_kept_small(self):
        log = self.without_a_console('first')
        with open(log, 'a', encoding='utf-8') as f:
            f.write('x' * launcher.LOG_LIMIT)
        self.without_a_console('second')
        self.assertEqual(log.read_text(encoding='utf-8').splitlines()[1:], ['second', 'to stderr too'])
        self.assertIn('first', log.with_name('editor.log.1').read_text(encoding='utf-8'))


class Endpoints(ServerCase):
    def test_setup_status_without_a_project(self):
        with patch.object(server, 'ROOT', None):
            code, data, _ = self.get('/api/app/setup')
        self.assertEqual(code, 200)
        self.assertEqual(set(data), {'system', 'ready', 'missing'})

    def test_quit(self):
        self.assertEqual(self.request('POST', '/api/app/quit', body='{}', headers={'Content-Type': 'text/plain'})[0], 403)
        self.assertEqual(self.post('/api/app/quit', headers={'Origin': 'https://other.test'})[0], 403)
        with patch.object(server, 'ROOT', None):   # also from the start page
            code, data, _ = self.post('/api/app/quit')
        self.assertEqual((code, data), (200, {'stopping': True}))
        url = f'http://127.0.0.1:{self.port}/api/project/status'
        for _ in range(50):
            try:
                urllib.request.urlopen(url, timeout=1).close()
            except OSError:
                break
            time.sleep(0.1)
        else:
            self.fail('the server is still answering')


class Preferences(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        patcher = patch.object(launcher, 'data_home', return_value=Path(self.tmp.name) / 'data')
        patcher.start()
        self.addCleanup(patcher.stop)
        self.addCleanup(self.tmp.cleanup)

    def test_saved_and_merged(self):
        self.assertEqual(launcher.load_preferences(), {})
        launcher.save_preferences(grammar=True)
        launcher.save_preferences(other=1)
        self.assertEqual(launcher.load_preferences(), {'grammar': True, 'other': 1})

    def test_a_damaged_file_is_ignored(self):
        for text in ('{not json', '[1, 2]', '{"shell_escape_projects": "/"}'):
            launcher.preferences_file().parent.mkdir(parents=True, exist_ok=True)
            launcher.preferences_file().write_text(text)
            self.assertFalse(launcher.shell_escape_allowed('/'))

    def test_shell_escape_per_project(self):
        a, b = Path(self.tmp.name) / 'a', Path(self.tmp.name) / 'b'
        launcher.allow_shell_escape(a, True)
        launcher.allow_shell_escape(a, True)
        self.assertTrue(launcher.shell_escape_allowed(a))
        self.assertFalse(launcher.shell_escape_allowed(b))
        self.assertEqual(launcher.shell_escape_projects(), [str(a.resolve())])
        launcher.allow_shell_escape(a, False)
        self.assertFalse(launcher.shell_escape_allowed(a))


class Switches(ServerCase):
    """The settings menu's switches for what used to need --shell-escape and --grammar."""

    def setUp(self):
        self.data = tempfile.TemporaryDirectory()
        patcher = patch.object(launcher, 'data_home', return_value=Path(self.data.name))
        patcher.start()
        self.addCleanup(patcher.stop)
        self.addCleanup(self.data.cleanup)
        self.addCleanup(grammar.stop)
        super().setUp()

    def test_shell_escape_for_this_project_only(self):
        self.assertFalse(self.get('/api/settings')[1]['shell_escape'])
        self.assertNotIn('-shell-escape', server.latexmk_cmd('pdflatex'))
        code, data, _ = self.post('/api/settings', {'shell_escape': True})
        self.assertEqual((code, data['shell_escape'], data['shell_escape_forced']), (200, True, False))
        self.assertIn('-shell-escape', server.latexmk_cmd('pdflatex'))
        # Kept outside the project, so a shared project cannot turn it on for the next person.
        self.assertEqual(launcher.shell_escape_projects(), [str(self.root)])
        self.assertFalse(any('preferences' in p.name for p in self.root.rglob('*')))
        server.configure(self.root, self.main)   # opened again later
        self.assertTrue(server.SHELL_ESCAPE)
        other = Path(self.tmp.name) / 'other'
        shutil.copytree(self.root, other)
        server.configure(other, self.main)
        self.assertFalse(server.SHELL_ESCAPE)
        server.configure(self.root, self.main)
        self.assertFalse(self.post('/api/settings', {'shell_escape': False})[1]['shell_escape'])
        self.assertEqual(launcher.shell_escape_projects(), [])

    def test_shell_escape_from_the_command_line_stays_on(self):
        server.configure(self.root, self.main, shell_escape=True)
        self.assertTrue(self.get('/api/settings')[1]['shell_escape_forced'])
        code, data, _ = self.post('/api/settings', {'shell_escape': False})
        self.assertEqual(code, 400)
        self.assertIn('--shell-escape', data['error'])
        self.assertTrue(server.SHELL_ESCAPE)

    def test_switches_refuse_other_sites(self):
        code, _, _ = self.post('/api/settings', {'shell_escape': True}, headers={'Origin': 'https://other.test'})
        self.assertEqual(code, 403)
        self.assertFalse(server.SHELL_ESCAPE)

    def test_grammar_without_the_checker(self):
        with patch.object(grammar, 'available', return_value=False):
            status = self.get('/api/settings')[1]['grammar']
            self.assertEqual(status, {'on': False, 'available': False, 'forced': False})
            code, data, _ = self.post('/api/settings', {'grammar': True})
        self.assertEqual(code, 400)
        self.assertIn('README', data['error'])
        self.assertEqual(launcher.load_preferences(), {})

    def test_grammar_on_and_off_without_a_restart(self):
        if not grammar.available():
            self.skipTest('the grammar checker is not installed or checked out next to the editor')
        def page():
            return self.get('/')[1].decode()

        self.assertNotIn('grammarTab', page())
        code, data, _ = self.post('/api/settings', {'grammar': True})
        self.assertEqual((code, data['grammar']['on']), (200, True))
        self.assertIn('grammarTab', page())
        code, data, _ = self.post('/api/grammar/check', {'text': 'They is ready.'})
        self.assertEqual(code, 200)
        self.assertTrue(data['diagnostics'])
        self.assertEqual(launcher.load_preferences(), {'grammar': True})
        code, data, _ = self.post('/api/settings', {'grammar': False})
        self.assertEqual((code, data['grammar']['on']), (200, False))
        self.assertNotIn('grammarTab', page())
        self.assertEqual(self.post('/api/grammar/check', {'text': 'They is ready.'})[0], 404)
        self.assertEqual(launcher.load_preferences(), {'grammar': False})

    def test_grammar_from_the_command_line_stays_on(self):
        with patch.dict(grammar.live, {'forced': True}):
            code, data, _ = self.post('/api/settings', {'grammar': False})
        self.assertEqual(code, 400)
        self.assertIn('--grammar', data['error'])


class GrammarAtStart(unittest.TestCase):
    def test_remembered_switch_turns_it_on(self):
        seen = []
        with patch.object(launcher, 'load_preferences', return_value={'grammar': True}), \
                patch.object(grammar, 'available', return_value=True), \
                patch.object(grammar, 'turn_on', side_effect=lambda forced: seen.append(forced)), \
                patch.object(server, 'run_editor') as run:
            server.main(['--no-initial-compile'])
        self.assertEqual(seen, [False])
        run.assert_called_once()

    def test_remembered_switch_without_the_checker_only_warns(self):
        out = io.StringIO()
        with patch.object(launcher, 'load_preferences', return_value={'grammar': True}), \
                patch.object(grammar, 'available', return_value=False), \
                patch.object(server, 'run_editor') as run, patch.object(sys, 'stdout', out):
            server.main(['--no-initial-compile'])
        run.assert_called_once()
        self.assertIn('grammar checker is not installed', out.getvalue())


if __name__ == '__main__':
    unittest.main()
