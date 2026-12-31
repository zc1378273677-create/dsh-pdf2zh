"""Exercise the packaged installer protocol without fetching packages."""

from contextlib import redirect_stderr, redirect_stdout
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
