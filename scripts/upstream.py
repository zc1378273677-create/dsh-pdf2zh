"""Maintain the PDFMathTranslate-next adapter without changing a developer checkout."""
import argparse
import hashlib
import io
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
import urllib.request
import zipfile

ROOT = Path(__file__).resolve().parents[1]
LOCK = ROOT / 'engine/upstream.json'
PATCH = ROOT / 'engine/pdf2zh-next.patch'
REPO = os.environ.get('PDF2ZH_REPO', 'https://github.com/PDFMathTranslate-next/PDFMathTranslate-next.git')


def require(ok, message):
    if not ok:
        raise SystemExit(message)


def git(directory, *args, data=None):
    return subprocess.check_output(['git', *args], cwd=directory, input=data)


def pypi(version=''):
    suffix = f'/{version}' if version else ''
    with urllib.request.urlopen(f'https://pypi.org/pypi/pdf2zh-next{suffix}/json', timeout=30) as response:
        return json.load(response)


def bundle_wheel(filename, wheel, patch, revision):
    """Build on the release host. Clients never edit installed site-packages."""
    dest = ROOT / 'engine/bundle'
    dest.mkdir(exist_ok=True)
    tool = [sys.executable, '-I', '-m', 'wheel']
    with tempfile.TemporaryDirectory() as tmp:
        source = Path(tmp) / filename
        source.write_bytes(wheel)
        subprocess.run([*tool, 'unpack', source], cwd=tmp, check=True)
        unpacked = source.with_name(filename.removesuffix('-py3-none-any.whl'))
        git(unpacked, '-c', 'core.autocrlf=false', 'apply', '--include=pdf2zh_next/*', '-', data=patch)
        # wheel pack regenerates RECORD, including the new translator module.
        build = f'{revision}dsh'
        subprocess.run([*tool, 'pack', unpacked, '--build-number', build], cwd=tmp,
                       env=dict(os.environ, SOURCE_DATE_EPOCH='1700000000'), check=True)
        name = filename.replace('-py3-', f'-{build}-py3-')
        result = (Path(tmp) / name).read_bytes()
    require(not any(p.name != name for p in dest.glob('*.whl')), 'Remove stale wheels from engine/bundle/')
    (dest / name).write_bytes(result)
    (dest / 'SHA256SUMS').write_text(f'{hashlib.sha256(result).hexdigest()}  {name}\n', encoding='ascii')
    print(f'Bundled {name} ({len(result)} bytes)')


def check_wheel(version, patch, expected=None, bundle_revision=None):
    filename = f'pdf2zh_next-{version}-py3-none-any.whl'
    files = [f for f in pypi(version)['urls'] if f['filename'] == filename and not f['yanked']]
    require(len(files) == 1, f'No supported PyPI wheel: {filename}')
    artifact = files[0]
    digest = artifact['digests']['sha256']
    require(expected is None or expected == digest, 'PyPI digest differs from the pinned wheel')
    require(artifact['url'].startswith('https://files.pythonhosted.org/'), 'Unexpected PyPI host')
    with urllib.request.urlopen(artifact['url'], timeout=45) as response:
        wheel = response.read()
    require(hashlib.sha256(wheel).hexdigest() == digest, 'Wheel checksum mismatch')
    # PyPI need not contain exactly the same files as the matching Git tag.
    if bundle_revision is not None:
        bundle_wheel(filename, wheel, patch, bundle_revision)
    else:
        with tempfile.TemporaryDirectory() as tmp, zipfile.ZipFile(io.BytesIO(wheel)) as archive:
            archive.extractall(tmp, [p for p in archive.namelist() if p.startswith('pdf2zh_next/')])
            git(tmp, 'apply', '--check', '--include=pdf2zh_next/*', '-', data=patch)
    print(f'{filename}: SHA-256 and adapter OK')
    return digest


def checkout(version, dest):
    require(re.fullmatch(r'\d+\.\d+\.\d+', version), 'Expected an X.Y.Z release')
    require(not dest.exists(), f'Choose a new directory: {dest}')
    git(None, '-c', 'advice.detachedHead=false', 'clone', '-q', '--no-local', '--depth=1',
        '--branch', f'v{version}', '--', REPO, str(dest))
    return git(dest, 'rev-parse', 'HEAD').decode().strip()


def export(directory, old):
    require((directory / '.git').is_dir(), 'Use the fresh checkout from prepare')
    tag = git(directory, 'describe', '--tags', '--exact-match', 'HEAD').decode().strip()
    require(re.fullmatch(r'v\d+\.\d+\.\d+', tag), 'HEAD must be an upstream release tag')
    version = tag[1:]
    commit = git(directory, 'rev-parse', 'HEAD').decode().strip()
    require(not list(directory.rglob('*.rej')), 'Resolve and remove all .rej files first')
    require(not git(directory, 'diff', '--name-only'), 'Review and stage your remaining changes')
    paths = git(directory, 'diff', '--cached', '--name-only').decode().splitlines()
    require('pdf2zh_next/translator/translator_impl/dsh.py' in paths and 'tests/test_dsh.py' in paths,
            'Missing DSH translator or adapter tests in the index')
    for path in paths:
        require(re.fullmatch(r'pdf2zh_next/.*\.(py|yaml)|tests/test_dsh\w*\.py', path),
                f'Unexpected staged file: {path}')
    git(directory, 'diff', '--cached', '--check')
    patch = git(directory, 'diff', '--cached', '--binary', '--abbrev=8', '--no-ext-diff')
    same = version == old['version']
    require(not same or old['commit'] == commit, 'Existing release tag changed')
    digest = check_wheel(version, patch, old['wheelSha256'] if same else None)
    patch_hash = hashlib.sha256(patch).hexdigest()
    revision = old['revision'] + int(old['patchSha256'] != patch_hash) if same else 1
    pin = dict(version=version, commit=commit, wheelSha256=digest, patchSha256=patch_hash, revision=revision)
    # An explicitly reviewed Linux compatibility exception never propagates to
    # another patch or upstream version, even when the wheel stays identical.
    if same and revision == old['revision'] and 'compatibleLinuxRevision' in old:
        pin['compatibleLinuxRevision'] = old['compatibleLinuxRevision']
    if pin != old or patch != PATCH.read_bytes():
        PATCH.write_bytes(patch)
        LOCK.write_text(json.dumps(pin, indent=2) + '\n')
    print(f'Engine {version}-{revision}. Review git diff -- engine/ before release.')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest='command', required=True)
    commands.add_parser('check', help='Compare the pin with PyPI; never update automatically')
    verify = commands.add_parser('verify', help='Verify the pinned Git tag, source patch and PyPI wheel')
    verify.add_argument('--bundle', action='store_true', help='Repack the adapter for distribution (requires wheel)')
    prepare = commands.add_parser('prepare', help='Clone a new upstream tree and stage the adapter')
    prepare.add_argument('version', help='X.Y.Z')
    prepare.add_argument('directory', type=Path)
    commands.add_parser('export', help='Export a reviewed staged diff').add_argument('directory', type=Path)
    args = parser.parse_args()
    pin = json.loads(LOCK.read_text())
    if args.command == 'check':
        latest = pypi()['info']['version']
        print(f"Pinned: {pin['version']} | PyPI: {latest}")
        if latest != pin['version']:
            print(f'Next: python3 scripts/upstream.py prepare {latest} ../pdf2zh-{latest}')
    elif args.command == 'prepare':
        checkout(args.version, args.directory)
        git(args.directory, 'apply', '--index', '--reject', str(PATCH))
        print(f'Review: git -C {args.directory} diff --cached')
    elif args.command == 'export':
        export(args.directory, pin)
    else:
        patch = PATCH.read_bytes()
        require(hashlib.sha256(patch).hexdigest() == pin['patchSha256'], 'Adapter checksum mismatch; use export')
        with tempfile.TemporaryDirectory() as tmp:
            source = Path(tmp) / 'source'
            require(checkout(pin['version'], source) == pin['commit'], 'Git tag does not match the pin')
            git(source, 'apply', '--check', '--index', str(PATCH))
            print(f"v{pin['version']} ({pin['commit']}): source including tests OK")
        check_wheel(pin['version'], patch, pin['wheelSha256'], pin['revision'] if args.bundle else None)


if __name__ == '__main__':
    try:
        main()
    except subprocess.CalledProcessError as error:
        if error.output:
            print(error.output.decode(errors='replace'))
        raise SystemExit(f'Build operation failed: {error.cmd[0]} {error.cmd[1]}') from error
