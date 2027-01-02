"""Exercise the packaged installer protocol without fetching packages."""

from contextlib import redirect_stderr, redirect_stdout
import errno
import hashlib
import io
import json
import os
from pathlib import Path
import runpy
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import Mock, patch

path = sys.argv.pop(1) if len(sys.argv) > 1 else Path(__file__).resolve().parents[1] / "engine/install.py"
installer = runpy.run_path(str(path))


class ProgressTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.output = io.StringIO()

    def pip(self, log, code=0):
        command = [sys.executable, "-I", "-u", "-c", f"print({log!r}); raise SystemExit({code})"]
        with redirect_stdout(self.output), redirect_stderr(io.StringIO()):
            installer["run_pip"](command, self.root, os.environ, self.root)

    def events(self):
        return [json.loads(s) for s in self.output.getvalue().splitlines() if s != "packages"]

    def test_bundled_wheel_requires_pinned_name_and_matching_digest(self):
        read = installer['verified_wheel']
        filename = installer['BUNDLED_WHEEL']
        manifest = self.root / 'SHA256SUMS'
        wheel = self.root / filename
        payload = b'local wheel'
        digest = hashlib.sha256(payload).hexdigest()
        with redirect_stdout(self.output):
            with self.assertRaises(SystemExit):
                read(self.root)
            wheel.write_bytes(payload)
            manifest.write_text(f'{digest}  other.whl\n')
            with self.assertRaises(SystemExit):
                read(self.root)
            manifest.write_text(f'{digest}  {filename}\n')
            self.assertEqual(read(self.root), payload)
            wheel.write_bytes(b'corrupt')
            with self.assertRaises(SystemExit):
                read(self.root)
        self.assertEqual(self.output.getvalue().splitlines(), ['bundle'] * 4)

    @unittest.skipUnless(sys.platform == 'linux', 'Linux interpreter links')
    def test_only_external_base_python_link_is_resolved(self):
        prefix = self.root / 'private'
        real = prefix / 'bin/python3.12'
        real.parent.mkdir(parents=True)
        real.touch()
        external = self.root / 'python3.12'
        internal = prefix / 'bin/python3'
        for link in (external, internal):
            link.symlink_to(real)
        select = installer['venv_executable']
        with patch.object(sys, 'base_prefix', str(prefix)), patch.object(sys, 'prefix', str(prefix)):
            with patch.object(sys, 'executable', str(internal)):
                self.assertEqual(select(), str(internal))
            with patch.object(sys, 'executable', str(external)):
                self.assertEqual(select(), str(real.resolve()))
                with patch.object(sys, 'prefix', str(self.root / 'venv')):
                    self.assertEqual(select(), str(external))

    @unittest.skipUnless(sys.platform == 'linux', 'Linux interpreter links')
    def test_external_launcher_writes_real_home_to_pyvenv_cfg(self):
        real = Path(sys.executable).resolve()
        prefix = Path(sys.base_prefix).resolve()
        if real.parent != prefix / 'bin' or self.root.resolve().is_relative_to(prefix):
            self.skipTest('requires a prefix/bin Python and an external temporary directory')
        link = self.root / real.name
        link.symlink_to(real)
        env = self.root / 'probe'
        # Exercise CPython path discovery, not only our selection function.
        subprocess.run([link, '-I', '-c',
                        'import runpy, subprocess, sys; '
                        'exe = runpy.run_path(sys.argv[1])["venv_executable"](); '
                        'subprocess.run([exe, "-I", "-m", "venv", "--without-pip", sys.argv[2]], check=True)',
                        path, env], check=True)
        config = (env / 'pyvenv.cfg').read_text(encoding='utf-8').splitlines()
        self.assertIn(f'home = {real.parent}', config)
        subprocess.run([env / 'bin/python', '-I', '-c',
                        'import ssl, sqlite3, sys; assert sys.prefix != sys.base_prefix'], check=True)

    def test_ensurepip_failure_does_not_expose_subprocess_output(self):
        install = installer['install']
        failed = subprocess.CompletedProcess([], 1, 'Command /private/path/python -m ensurepip failed')
        with patch.dict(install.__globals__, verified_wheel=Mock(), check_interpreter=Mock()), \
                patch.object(subprocess, 'run', return_value=failed), \
                redirect_stdout(self.output), self.assertRaises(SystemExit) as stopped:
            install(self.root)
        self.assertEqual(stopped.exception.code, 79)
        self.assertEqual(self.output.getvalue().splitlines(), ['venv', 'error:ensurepip'])

    def test_retry_only_replaces_owned_incomplete_environment(self):
        install = installer['install']
        env = self.root / '.venv'
        env.mkdir()
        partial = env / 'partial'
        partial.touch()
        created = subprocess.CompletedProcess([], 0, '')
        failed = subprocess.CompletedProcess([], 1, 'private diagnostics')
        probe = subprocess.CompletedProcess([], 0, str(env / 'lib'))
        with patch.dict(install.__globals__, verified_wheel=Mock(), check_interpreter=Mock()), \
                patch.object(subprocess, 'run') as run, redirect_stdout(self.output):
            with self.assertRaisesRegex(SystemExit, 'Not a managed venv'):
                install(self.root)
            run.assert_not_called()
            self.assertTrue(partial.is_file())
            (self.root / '.dsh-pdf2zh').touch()
            missing = FileNotFoundError(errno.ENOENT, 'private diagnostics')
            for steps, reason in [([created, failed], 'venvPython'), ([created, probe, failed], 'venvPip'),
                                  ([created, missing], 'venvPython'), ([created, probe, missing], 'venvPython')]:
                run.side_effect = steps
                with self.assertRaises(SystemExit) as stopped:
                    install(self.root)
                self.assertEqual(stopped.exception.code, 79)
                self.assertFalse(partial.exists())
                self.assertFalse((self.root / '.ready').exists())
                self.assertEqual(self.output.getvalue().splitlines()[-1], 'error:' + reason)
            self.assertNotIn('private diagnostics', self.output.getvalue())

    def test_probe_does_not_retry_permission_or_disk_errors(self):
        for code in (errno.EACCES, errno.ENOSPC):
            with patch.object(subprocess, 'run', side_effect=OSError(code, 'failed')), \
                    self.assertRaises(OSError) as error:
                installer['probe_venv'](['python'], self.root, {})
            self.assertEqual(error.exception.errno, code)

    def test_ready_environment_is_not_rebuilt(self):
        windows = installer['WINDOWS']
        directory = self.root / '.venv' / ('Scripts' if windows else 'bin')
        directory.mkdir(parents=True)
        for name in ('python', 'pdf2zh_next'):
            (directory / (name + ('.exe' if windows else ''))).touch()
        (self.root / '.ready').touch()
        with patch.object(subprocess, 'run') as run, redirect_stdout(self.output):
            installer['install'](self.root)
        run.assert_not_called()
        self.assertEqual(self.output.getvalue(), '')
        self.assertTrue((self.root / '.ready').is_file())

    def test_repair_preserves_original_after_failed_bootstrap_and_retry(self):
        install = installer['install']
        venv = self.root / '.venv'
        venv.mkdir()
        (venv / 'original').write_bytes(b'original')
        (self.root / '.ready').touch()
        (self.root / '.dsh-pdf2zh').touch()
        (self.root / 'pdf2zh_files').mkdir()
        failed = subprocess.CompletedProcess([], 1, 'ensurepip failed')
        with patch.dict(install.__globals__, verified_wheel=Mock(), check_interpreter=Mock()), \
                patch.object(subprocess, 'run', return_value=failed), redirect_stdout(self.output):
            with self.assertRaises(SystemExit):
                install(self.root, repair=True)
            venv.mkdir()
            (venv / 'partial').touch()
            with self.assertRaises(SystemExit):
                install(self.root)
        backup, = self.root.glob('.backup-*')
        self.assertTrue((backup / '.ready').is_file())
        self.assertEqual((backup / '.venv/original').read_bytes(), b'original')
        self.assertTrue((self.root / 'pdf2zh_files').is_dir())
        self.assertFalse((self.root / '.ready').exists())
        self.assertFalse(venv.exists())

    def test_repair_preflight_does_not_modify_the_environment(self):
        install = installer['install']
        (self.root / '.venv').mkdir()
        (self.root / '.ready').touch()
        with patch.dict(install.__globals__, verified_wheel=Mock(), check_interpreter=Mock()), \
                redirect_stdout(self.output):
            with self.assertRaisesRegex(SystemExit, 'Not a managed venv'):
                install(self.root, repair=True)
            (self.root / '.dsh-pdf2zh').touch()
            with patch.dict(install.__globals__, check_interpreter=Mock(side_effect=SystemExit(79))), \
                    self.assertRaises(SystemExit):
                install(self.root, repair=True)
        self.assertTrue((self.root / '.venv').is_dir())
        self.assertTrue((self.root / '.ready').is_file())
        self.assertFalse(list(self.root.glob('.backup-*')))

    def test_broken_runtime(self):
        with patch('builtins.__import__', side_effect=ImportError('DLL load failed')):
            with redirect_stdout(self.output), self.assertRaises(SystemExit) as stopped:
                installer['check_interpreter']()
        self.assertEqual(stopped.exception.code, 79)
        self.assertEqual(self.output.getvalue().strip(), 'error:pythonSsl')

    def test_specific_pip_failures_are_reported_only_on_failure(self):
        for message, reason in [('403 Client Error: Forbidden', 'forbidden'),
                                ('ReadTimeoutError: Read timed out.', 'timeout'),
                                ('CERTIFICATE_VERIFY_FAILED', 'certificate'),
                                ('No matching distribution found', 'wheel'),
                                ('Read timed out. Retrying...\nCollecting other', 'wheel'),
                                ('[WinError 5] Access denied', 'permissions'),
                                ('[Errno 28] No space left on device', 'disk')]:
            self.output = io.StringIO()
            with self.assertRaises(subprocess.CalledProcessError):
                self.pip(message + ' https://secret@example.invalid/\nERROR: No matching distribution found', 1)
            self.assertNotIn('secret', self.output.getvalue())
            self.assertEqual(self.output.getvalue().splitlines()[-1], 'error:' + reason)
        self.output = io.StringIO()
        self.pip('Read timed out. Retrying...')
        self.assertEqual(self.output.getvalue(), '')

    def test_pip_versions(self):
        bar = installer["progress_bar"]
        self.assertEqual(bar(b"--progress-bar <progress_bar>\n use [auto, on, off,\n raw]"), "raw")
        self.assertEqual(bar(b"--progress-bar <progress_bar> [on, off, ascii]"), "off")
        self.assertEqual(bar(b""), "off")

    def test_resolve_transfer_resume_and_cache(self):
        self.pip("""Collecting some-lib==1.1 (from engine)
  Downloading some_lib-1.1-py3-none-any.whl.metadata (9 kB)
Collecting second>=1.0
Downloading some_lib-1.1-py3-none-any.whl (1.2 MB)
Progress 1048576 of 1250000
Resuming download some_lib-1.1-py3-none-any.whl (1 MB/1.2 MB)
Progress 1250000 of 1250000
Using cached second-1.0-cp312-cp312-win_amd64.whl (211 kB)
Progress 12 of 34
Downloading third-1-py3-none-any.whl
Progress 4096 of 0""")
        events = self.events()
        self.assertEqual([e['count'] for e in events if 'count' in e], [1, 1, 2])
        self.assertEqual([(e['done'], e['total']) for e in events if 'done' in e],
                         [(1048576, 1250000), (1250000, 1250000), (4096, 0)])
        self.assertIn({'phase': 'cached', 'name': 'second'}, events)
        self.assertEqual(events[-1]['name'], 'third')

    def test_diagnostics_credentials_and_paths_never_enter_progress(self):
        self.pip("""Looking in indexes: https://secret@example.invalid/
Collecting https://secret@example.invalid/
Downloading https://example.invalid/private-1-py3-none-any.whl?token=secret
Using cached /tmp/secret-1-py3-none-any.whl
Progress 999 of 10
Installing collected packages: first, /tmp/secret""")
        self.assertNotIn('secret', self.output.getvalue())
        self.assertEqual(self.events(), [{'phase': 'install'}])

    def test_install_counts_only_finished_targets(self):
        for name in ('pip', 'Some_Lib', 'pending'):
            info = self.root / f'{name}-1.0.dist-info'
            info.mkdir()
            (info / 'RECORD').touch()
            if name != 'pending':
                (info / 'INSTALLER').touch()
        proc = Mock()
        proc.wait.side_effect = [subprocess.TimeoutExpired('pip', 0.4), 0]
        with redirect_stdout(self.output):
            installer['watch_install'](proc, self.root, {'some-lib', 'pending', 'missing'})
        self.assertEqual(self.events(), [{'phase': 'install', 'done': n, 'total': 3} for n in (0, 1, 3)])

    def test_install_error_is_not_reported_as_completion(self):
        with self.assertRaises(subprocess.CalledProcessError):
            self.pip('Installing collected packages: one, two\nERROR: interrupted', 1)
        self.assertEqual(self.events(), [{'phase': 'install', 'done': 0, 'total': 2}])


if __name__ == '__main__':
    unittest.main()
