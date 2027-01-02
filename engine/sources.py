"""Short, bounded probes for fixed public mirrors. No account or document data."""
from collections import deque
from concurrent.futures import ThreadPoolExecutor, as_completed
import hashlib
import gzip
import io
import json
import os
from pathlib import Path
import queue
import re
import tempfile
import threading
import time
from urllib.parse import urljoin, urlsplit
from urllib.request import Request, urlopen

HERE = Path(__file__).resolve().parent
SAMPLE = 32 * 1024


def fastest(candidates, probe, timeout=6):
    # A DNS lookup can outlive a socket timeout. Don't block setup on the
    # slowest mirror, or let a resolver thread keep a cancelled installer alive.
    results = queue.Queue()
    deadline = time.monotonic() + timeout

    def check(key, url):
        try:
            ok = probe(url)
        except Exception:
            ok = False
        results.put(key if ok else None)

    for key, url in candidates.items():
        threading.Thread(target=check, args=(key, url), daemon=True).start()
    for _ in candidates:
        try:
            key = results.get(timeout=max(0, deadline - time.monotonic()))
        except queue.Empty:
            break
        if key:
            return key
    return None


def sample(url, wheel=False):
    request = Request(url, headers={'User-Agent': 'dsh-pdf2zh/1.0', 'Range': f'bytes=0-{SAMPLE - 1}'})
    with urlopen(request, timeout=4) as response:
        if response.status not in (200, 206) or response.headers.get_content_type() == 'text/html':
            return False
        data = response.read(SAMPLE)  # Some CDNs ignore Range.
        if wheel:
            return len(data) == SAMPLE and data.startswith(b'PK\x03\x04')
        return bool(data) and not data.lstrip().startswith(b'<')


def probe_index(base):
    # Measure a real, required wheel path, not just a fast index homepage.
    constraint = (HERE / 'constraints.txt').read_text(encoding='utf-8')
    version = re.search(r'^gradio==([\d.]+)$', constraint, re.M)[1]
    filename = f'gradio-{version}-py3-none-any.whl'
    url = urljoin(base, 'gradio/')
    request = Request(url, headers={'User-Agent': 'dsh-pdf2zh/1.0', 'Accept': 'text/html', 'Accept-Encoding': 'gzip'})
    with urlopen(request, timeout=4) as response:
        page = response.read(1024 * 1024)
        if response.headers.get('Content-Encoding') == 'gzip':
            with gzip.GzipFile(fileobj=io.BytesIO(page)) as stream:
                page = stream.read(1024 * 1024)
    for href in re.findall(r'''href=["']([^"'#]+)''', page.decode('utf-8', 'replace')):
        if not href.endswith('/' + filename) and href != filename:
            continue
        link = urljoin(url, href)
        parts = urlsplit(link)
        if parts.scheme == 'https' and parts.netloc in (urlsplit(base).netloc, 'files.pythonhosted.org'):
            return sample(link, wheel=True)
    return False


def choose_index():
    indexes = json.loads((HERE / 'indexes.json').read_text(encoding='utf-8'))
    # Range requests can be blocked even when pip works. Keep PyPI as fallback.
    key = fastest(indexes, probe_index) or 'pypi'
    return key, indexes[key]


ASSET_SOURCES = ('modelscope', 'hf-mirror', 'github', 'huggingface')


def download_asset(client, url, path, digest, verify, report):
    # The cache is shared with BabelDOC. Never expose a partial or unchecked file.
    with client.stream('GET', url) as response:
        response.raise_for_status()
        if response.status_code != 200 or 'text/html' in response.headers.get('content-type', ''):
            return False
        size = 0 if response.headers.get('content-encoding') else int(response.headers.get('content-length', 0))
        tmp = tempfile.NamedTemporaryFile(dir=path.parent, suffix='.part', delete=False)
        partial = Path(tmp.name)
        try:
            with tmp:
                for block in response.iter_bytes(1024 * 1024):
                    tmp.write(block)
                    if tmp.tell() > 256 * 1024 * 1024:
                        return False
                    report(tmp.tell(), size)
            if not verify(partial, digest):
                return False
            os.replace(partial, path)
            return True
        finally:
            partial.unlink(missing_ok=True)


def prepare_assets(emit):
    from babeldoc.assets import embedding_assets_metadata as meta
    from babeldoc.assets.assets import generate_all_assets_file_list, verify_file
    from babeldoc.const import get_cache_file_path

    # Use the installed engine's exact inventory and hashes. Leave tiktoken
    # (which has its own cache and origin) to the normal warmup afterwards.
    inventory = generate_all_assets_file_list()
    missing, digests, cached = [], [], 0
    for kind in ('cmap', 'fonts', 'models'):
        for item in inventory.get(kind, []):
            name = item['name']
            path = get_cache_file_path(name, kind)
            digests.append(item['sha3_256'])
            if verify_file(path, item['sha3_256']):
                cached += path.stat().st_size
                continue
            if kind == 'models':
                urls = meta.DOC_LAYOUT_ONNX_MODEL_URL
            else:
                links = meta.FONT_URL_BY_UPSTREAM if kind == 'fonts' else meta.CMAP_URL_BY_UPSTREAM
                urls = {key: link(name) for key, link in links.items() if key in ASSET_SOURCES}
            missing.append((kind, path, item['sha3_256'], {k: urls[k] for k in ASSET_SOURCES if k in urls}))
    if not missing:
        return
    # Verified BabelDOC 0.7.1 inventory, excluding the separate tiktoken warmup.
    # Other engine inventories fall back to file counts, never a guessed total.
    fingerprint = hashlib.sha256(''.join(sorted(digests)).encode()).hexdigest()
    total_bytes = (348837644 - cached if fingerprint ==
                   '6522043327e13eb051d0aad22f1c997b7ce8589ccdb6077ede87a8db9c5dee6b' else 0)
    fetch_assets(missing, total_bytes, verify_file, emit)


def fetch_assets(missing, total_bytes, verify, emit):
    import httpx

    lock = threading.Lock()
    pending = {}
    samples = deque([(time.monotonic(), 0)])
    done = complete = traffic = 0
    stop = threading.Event()

    # Serialize both accounting and protocol writes. Retries replace the failed
    # partial in progress, but actual network throughput includes those bytes.
    def progress(kind, path=None, source=None, received=0, finished=False):
        nonlocal done, complete, traffic
        with lock:
            if path is not None:
                traffic += max(0, received - pending.get(path, 0))
                pending[path] = received
                if finished:
                    complete += pending.pop(path)
                    done += 1
            now = time.monotonic()
            while len(samples) > 1 and samples[1][0] <= now - 8:
                samples.popleft()
            elapsed = now - samples[0][0]
            rate = int((traffic - samples[0][1]) / elapsed) if elapsed >= 1 else 0
            samples.append((now, traffic))
            event = dict(type='assets', kind=kind, done=done, total=len(missing),
                         bytesDone=complete + sum(pending.values()), bytesTotal=total_bytes, rate=rate)
            if source:
                event['source'] = source
            emit(event)

    preferred = {}

    def fetch(item):
        kind, path, digest, urls = item
        with lock:
            first = preferred[kind]
        for key in sorted(urls, key=lambda k: k != first):
            if stop.is_set():
                return

            def report(received, size):
                if stop.is_set():
                    raise InterruptedError('Asset batch stopped')
                progress(kind, path, key, received)

            report(0, 0)
            try:
                if download_asset(client, urls[key], path, digest, verify, report):
                    with lock:
                        preferred[kind] = key
                    progress(kind, path, key, path.stat().st_size, finished=True)
                    return
            except (httpx.HTTPError, ValueError):
                continue
        raise ConnectionError('No source supplied a verified asset')

    # Reuse connections, probe once per family and keep the simultaneous load bounded.
    with httpx.Client(follow_redirects=True, timeout=httpx.Timeout(120, connect=8)) as client, \
            ThreadPoolExecutor(max_workers=4) as pool:
        for kind in ('cmap', 'fonts', 'models'):
            group = [item for item in missing if item[0] == kind]
            if not group:
                continue
            progress(kind)
            preferred[kind] = fastest(group[0][3], sample)
            futures = [pool.submit(fetch, item) for item in group]
            try:
                for future in as_completed(futures):
                    future.result()
            finally:
                if any(not future.done() for future in futures):
                    stop.set()
                    for future in futures:
                        future.cancel()
    progress('verify')
