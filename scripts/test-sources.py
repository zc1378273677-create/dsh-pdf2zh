"""Exercise mirror selection with fake responses and an isolated asset cache."""
from email.message import Message
import hashlib
import io
from pathlib import Path
import runpy
import sys
import tempfile
import threading
import unittest
from unittest.mock import patch

import httpx
from babeldoc.assets import assets, embedding_assets_metadata as meta

path = Path(sys.argv.pop(1)) if len(sys.argv) > 1 else Path(__file__).resolve().parents[1] / 'engine/sources.py'
sources = runpy.run_path(str(path))


class SourceTests(unittest.TestCase):
    def test_index_must_have_required_wheel_and_valid_sample(self):
        probe = sources['probe_index']
        page = io.BytesIO(b'<a href="/index.html">Not a wheel</a>')
        page.headers = {}
        with patch.dict(probe.__globals__, urlopen=lambda *a, **kw: page):
            self.assertFalse(probe('https://pypi.org/simple/'))
        wheel = b'PK\x03\x04' + bytes(sources['SAMPLE'])
        for data, expected in [(wheel, True), (b'<html>denied</html>', False)]:
            response = io.BytesIO(data)
            response.status = 206
            response.headers = Message()
            response.headers["Content-Type"] = 'application/octet-stream'
            with patch.dict(probe.__globals__, urlopen=lambda *a, **kw: response):
                self.assertEqual(sources['sample']('https://pypi.org/sample', wheel=True), expected)

    def test_first_working_source_or_official_fallback(self):
        def check(url):
            if 'huawei' in url:
                return True
            raise TimeoutError
        choose = sources['choose_index']
        for probe, expected in [(check, 'huawei'), (lambda _: False, 'pypi')]:
            with patch.dict(choose.__globals__, probe_index=probe):
                self.assertEqual(choose()[0], expected)

    def test_corrupt_asset_falls_back_and_verified_cache_skips_all_requests(self):
        content = b'valid asset'
        item = {'name': 'example.json', 'sha3_256': hashlib.sha3_256(content).hexdigest()}
        urls = {'github': lambda name: 'https://github.invalid/' + name,
                'modelscope': lambda name: 'https://modelscope.invalid/' + name}
        calls, events = [], []
        def reply(request):
            calls.append(request.url.host)
            return httpx.Response(200, content=content if request.url.host == 'github.invalid' else b'bad')
        prepare = sources['prepare_assets']
        with tempfile.TemporaryDirectory() as tmp, \
                patch.object(assets, 'generate_all_assets_file_list', return_value={'cmap': [item]}), \
                patch.object(meta, 'CMAP_URL_BY_UPSTREAM', urls), \
                patch('babeldoc.const.get_cache_file_path', side_effect=lambda name, _: Path(tmp) / name), \
                patch.dict(prepare.__globals__, fastest=lambda *_: 'modelscope'), \
                patch.object(httpx, 'Client', return_value=httpx.Client(transport=httpx.MockTransport(reply))):
            prepare(events.append)
            prepare(lambda _: self.fail('probed a verified asset'))
            self.assertEqual(calls, ['modelscope.invalid', 'github.invalid'])
            self.assertEqual((Path(tmp) / item['name']).read_bytes(), content)
            self.assertFalse(list(Path(tmp).glob('*.part')))
            self.assertEqual(events[-1]['done'], 1)
            self.assertEqual(events[-1]['bytesDone'], len(content))
            self.assertEqual(events[-1]['bytesTotal'], 0)

    def test_four_parallel_downloads_and_cumulative_progress(self):
        fetch = sources['fetch_assets']
        barrier = threading.Barrier(4, timeout=5)
        threads, events = set(), []
        def reply(request):
            threads.add(threading.get_ident())
            barrier.wait()
            return httpx.Response(200, content=b'abc')
        with tempfile.TemporaryDirectory() as tmp, \
                patch.dict(fetch.__globals__, fastest=lambda *_: 'github'), \
                patch.object(httpx, 'Client', return_value=httpx.Client(transport=httpx.MockTransport(reply))):
            items = [('fonts', Path(tmp)/str(i), 'digest', {'github': 'https://github.invalid/test'}) for i in range(8)]
            fetch(items, 24, lambda path, digest: path.read_bytes() == b'abc', events.append)
            self.assertEqual(len(threads), 4)
            self.assertEqual(len(list(Path(tmp).iterdir())), 8)
            for field, total in [('done', 8), ('bytesDone', 24)]:
                values = [e[field] for e in events]
                self.assertEqual(values, sorted(values))
                self.assertEqual(values[-1], total)
            self.assertEqual(events[-1]['kind'], 'verify')

    def test_failed_batch_never_publishes_corrupt_files(self):
        fetch = sources['fetch_assets']
        transport = httpx.MockTransport(lambda request: httpx.Response(200, content=b'bad'))
        with tempfile.TemporaryDirectory() as tmp, \
                patch.dict(fetch.__globals__, fastest=lambda *_: 'github'), \
                patch.object(httpx, 'Client', return_value=httpx.Client(transport=transport)):
            items = [('fonts', Path(tmp)/str(i), 'digest', {'github': 'https://github.invalid/test'}) for i in range(12)]
            with self.assertRaises(ConnectionError):
                fetch(items, 36, lambda *_: False, lambda _: None)
            self.assertFalse(list(Path(tmp).iterdir()))


if __name__ == '__main__':
    unittest.main()
