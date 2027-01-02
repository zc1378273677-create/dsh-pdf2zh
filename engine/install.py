"""Install the DSH adapter in a private venv. stdout is the panel's stage stream."""

import errno
import hashlib
import json
import os
from pathlib import Path
import re
import runpy
import shutil
import stat
import subprocess
import sys
import tempfile
from threading import Thread

WINDOWS = os.name == "nt"
ENGINE = Path(__file__).resolve().parent
PIN = json.loads((ENGINE / "upstream.json").read_text())
BUNDLED_WHEEL = f"pdf2zh_next-{PIN['version']}-{PIN['revision']}dsh-py3-none-any.whl"


def stage(name):
    print(name, flush=True)


# Only allow project names and counters onto stdout. pip diagnostics can
# contain absolute paths, private index URLs and credentials.
PROJECT = r"[a-zA-Z0-9](?:[a-zA-Z0-9._-]{0,126}[a-zA-Z0-9])?"
WHEEL = re.compile(
    r"(Downloading|Resuming download|Using cached) ([a-zA-Z0-9_.]+)-"
    r"[a-zA-Z0-9.+_!-]+\.whl(\.metadata)?(?: \([^()]*\))?"
)


def progress(phase, **fields):
    print(json.dumps({"phase": phase, **fields}), flush=True)


def canonical(name):
    return re.sub(r"[-_.]+", "-", name).lower()


def progress_bar(help_text):
    # Older bundled pip versions still report package names, but reject raw.
    choices = re.search(rb"--progress-bar[^\[]*\[([^\]]+)\]", help_text)
    return "raw" if choices and b"raw" in choices[1].replace(b",", b" ").split() else "off"


def watch_install(proc, purelib, targets):
    # pip's raw protocol only covers transfers. The INSTALLER marker is
    # written after byte compilation, just before pip finalizes RECORD.
    # Count only packages in this install, not venv bootstrap tools.
    total = len(targets)
    pending = targets.copy()
    progress("install", done=0, total=total)
    while True:
        try:
            if proc.wait(timeout=0.4) == 0:
                progress("install", done=total, total=total)
            return
        except subprocess.TimeoutExpired:
            pass
        before = len(pending)
        try:
            for info in purelib.glob("*.dist-info"):
                name = canonical(info.name.removesuffix(".dist-info").rsplit("-", 1)[0])
                if name in pending and (info / "INSTALLER").is_file() and (info / "RECORD").is_file():
                    pending.remove(name)
        except OSError:
            continue  # Progress is optional, never fail an install over it.
        if 0 < len(pending) < before:
            progress("install", done=total - len(pending), total=total)


def venv_executable():
    # CPython writes the launcher's directory to pyvenv.cfg as home. An
    # external link can strand a relocated Python without its standard library.
    if sys.platform != "linux" or sys.prefix != sys.base_prefix:
        return sys.executable
    entry = Path(sys.executable)
    if entry.is_symlink():
        prefix = Path(sys.base_prefix).resolve()
        target = entry.resolve()
        if not entry.parent.resolve().is_relative_to(prefix) and target.parent == prefix / "bin":
            return str(target)
    return sys.executable


def check_interpreter():
    # Finding a module is not enough: Windows may be missing its backing DLL.
    for module, reason in (("ssl", "pythonSsl"), ("sqlite3", "pythonSqlite"),
                           ("venv", "venvModule"), ("ensurepip", "ensurepip")):
        try:
            __import__(module)
        except (ImportError, OSError):
            stage("error:" + reason)
            sys.exit(79)


def failure_reason(line):
    text = line.lower()
    if "no space left" in text or "winerror 112" in text:
        return "disk"
    if "permission denied" in text or "winerror 5]" in text:
        return "permissions"
    if "certificate_verify_failed" in text or "certificate verify failed" in text:
        return "certificate"
    if "403 client error" in text or "403 forbidden" in text or "http error 403" in text:
        return "forbidden"
    if "timed out" in text or "timeouterror" in text:
        return "timeout"
    if "newconnectionerror" in text or "connection refused" in text or "name resolution" in text:
        return "network"
    if "no matching distribution" in text or "could not find a version" in text:
        return "wheel"


def run_pip(command, root, env, purelib):
    seen = set()
    current = watcher = reason = None
    with subprocess.Popen(
        command, cwd=root, env=env, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
        encoding="utf-8", errors="replace",
    ) as proc:
        for raw in proc.stdout:
            # pip hides index HTTP status codes at normal verbosity. Consume
            # the verbose log locally, never expose URLs or credentials.
            issue = failure_reason(raw)
            if issue and (not reason or issue not in ("wheel", "network")):
                reason = issue
            if watcher:
                continue  # Keep draining the pipe while pip installs silently.
            line = raw.strip()
            # A successful retry can be followed by a different package failing.
            if line.startswith(("Collecting ", "Downloading ", "Using cached ", "Installing collected packages: ")):
                reason = None
            if line.startswith("Installing collected packages: "):
                current = None
                names = line.split(": ", 1)[1].split(", ")
                if all(re.fullmatch(PROJECT, name) for name in names):
                    targets = {canonical(name) for name in names}
                    watcher = Thread(target=watch_install, args=(proc, purelib, targets))
                    watcher.start()
                else:
                    progress("install")
                continue
            if match := re.fullmatch(r"Progress ([0-9]{1,15}) of ([0-9]{1,15})", line):
                done, total = map(int, match.groups())
                if current and (not total or done <= total):
                    progress("download", name=current, done=done, total=total)
                continue
            if match := re.match(rf"Collecting ({PROJECT})(?=[ <>=!~;\[(]|$)", line):
                current = None
                name = match[1]
            elif line.startswith(("Downloading ", "Resuming download ", "Using cached ")):
                current = None
                wheel = WHEEL.fullmatch(line)
                if not wheel or not re.fullmatch(PROJECT, wheel[2]):
                    stage("packages")
                    continue
                action, name, metadata = wheel.groups()
                if not metadata:
                    if action == "Using cached":
                        progress("cached", name=name)
                    else:
                        current = name
                        progress("download", name=name)
                    continue
            else:
                continue
            seen.add(canonical(name))
            progress("resolve", name=name, count=len(seen))
        if watcher:
            watcher.join()
    if proc.returncode:
        if reason:
            stage("error:" + reason)
        raise subprocess.CalledProcessError(proc.returncode, command)


def redirected(path):
    # A Windows directory junction is not a symlink on Python 3.10 / 3.11.
    info = path.lstat()
    return stat.S_ISLNK(info.st_mode) or bool(
        getattr(info, "st_file_attributes", 0) & stat.FILE_ATTRIBUTE_REPARSE_POINT
    )


def lock_installation(lock):
    if WINDOWS:
        import msvcrt

        lock.seek(0)
        msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
    else:
        import fcntl

        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)


def verified_wheel(directory):
    # Never use a filename or a URL supplied by the checksum manifest.
    stage("bundle")
    try:
        wheel = (directory / BUNDLED_WHEEL).read_bytes()
        expected = (directory / "SHA256SUMS").read_text(encoding="ascii").strip()
    except (FileNotFoundError, UnicodeError):
        sys.exit("Missing or invalid engine bundle")
    if expected != f"{hashlib.sha256(wheel).hexdigest()}  {BUNDLED_WHEEL}":
        sys.exit("Unexpected bundled wheel checksum")
    return wheel


def probe_venv(command, root, env, **kwargs):
    # A missing or invalid venv executable fails before a child can return a code.
    try:
        return subprocess.run(command, cwd=root, env=env, stdout=subprocess.PIPE, **kwargs)
    except OSError as exc:
        invalid = (errno.ENOENT, errno.ENOEXEC, getattr(errno, "ELOOP", -1))
        if exc.errno not in invalid and getattr(exc, "winerror", None) != 193:  # ERROR_BAD_EXE_FORMAT
            raise
        stage("error:venvPython")
        sys.exit(79)


def install(root, repair=False):
    # Keep the venv at its final path: console scripts have absolute shebangs.
    # Only the plugin's own, incomplete venv may be replaced on retry.
    venv = root / ".venv"
    python = venv / ("Scripts/python.exe" if WINDOWS else "bin/python")
    cli = venv / ("Scripts/pdf2zh_next.exe" if WINDOWS else "bin/pdf2zh_next")
    if venv.is_symlink() or (venv.exists() and redirected(venv)):
        sys.exit("Refusing a redirected environment")
    ready = root / ".ready"
    if not repair and ready.is_file() and python.is_file() and cli.is_file():
        return
    # Validate before replacing a failed install or downloading dependencies.
    payload = verified_wheel(ENGINE / "bundle")
    stage("venv")
    check_interpreter()
    owner = root / ".dsh-pdf2zh"
    if owner.is_symlink() or (owner.exists() and redirected(owner)):
        sys.exit("Not a managed venv")
    if ready.is_symlink() or (ready.exists() and redirected(ready)):
        sys.exit("Invalid ready marker")
    if venv.exists():
        if not owner.is_file() or not venv.is_dir():
            sys.exit("Not a managed venv")
        if ready.is_file():
            # Preserve even a broken, previously verified environment. Move it
            # first so an interrupted repair never leaves it marked disposable.
            backup = Path(tempfile.mkdtemp(prefix=".backup-", dir=root))
            venv.rename(backup / ".venv")
            try:
                ready.rename(backup / ".ready")
            except OSError:
                (backup / ".venv").rename(venv)
                raise
        else:
            shutil.rmtree(venv)
    ready.unlink(missing_ok=True)
    owner.touch()

    # Do not let a parent virtualenv or pip target redirect writes.
    env = {
        k: v for k, v in os.environ.items()
        if not k.startswith(("PIP_", "PYTHON"))
    }
    env.update(
        PIP_CONFIG_FILE=os.devnull, VIRTUAL_ENV=str(venv),
        GRADIO_ANALYTICS_ENABLED="False",
    )
    for key in ("PIP_INDEX_URL", "PIP_CERT", "PIP_PROXY"):
        if key in os.environ:
            env[key] = os.environ[key]

    # A partial ensurepip installation can import but lack the bundled wheel.
    # Try another Python only for bootstrap failures, never after pip starts.
    created = subprocess.run(
        [venv_executable(), "-I", "-X", "utf8", "-m", "venv", venv], cwd=root, env=env,
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, encoding="utf-8", errors="replace",
    )
    if created.returncode:
        reason = failure_reason(created.stdout)
        if reason in ("permissions", "disk"):
            stage("error:" + reason)
            sys.exit(1)
        if "ensurepip" in created.stdout.lower():
            stage("error:ensurepip")
        sys.exit(79)
    # A successful venv command does not guarantee its Python can start.
    # Reject only this candidate before any package downloads begin.
    probe = probe_venv(
        [python, "-I", "-X", "utf8", "-c", "import sysconfig; print(sysconfig.get_path('purelib'))"],
        root, env, encoding="utf-8",
    )
    if probe.returncode or not probe.stdout.strip():
        stage("error:venvPython")
        sys.exit(79)
    purelib = Path(probe.stdout.strip())
    if not purelib.resolve().is_relative_to(venv.resolve()):
        sys.exit("Expected isolated site-packages")

    pip = [python, "-I", "-u", "-X", "utf8", "-m", "pip", "--disable-pip-version-check",
           "--no-input", "--timeout", "120", "--retries", "5"]
    help_result = probe_venv([*pip, "install", "--help"], root, env)
    if help_result.returncode:
        stage("error:venvPip")
        sys.exit(79)
    if "--auto" in sys.argv[2:]:
        stage("probe")
        sources = runpy.run_path(str(ENGINE / "sources.py"))
        key, env["PIP_INDEX_URL"] = sources["choose_index"]()
        stage("index:" + key)
    stage("packages")
    options = ["--progress-bar", progress_bar(help_result.stdout), "--only-binary=:all:"]
    with tempfile.TemporaryDirectory(dir=venv) as temp:
        # Install the exact bytes checked above, not a second read of the plugin.
        wheel = Path(temp) / BUNDLED_WHEEL
        wheel.write_bytes(payload)
        run_pip(
            [*pip, "-vv", "install", *options, "--constraint", ENGINE / "constraints.txt", wheel],
            root, env, purelib,
        )

    if not purelib.resolve().is_relative_to(venv.resolve()):
        sys.exit("Expected isolated site-packages")
    stage("verify")
    subprocess.run(
        [python, "-I", "-X", "utf8", "-c",
         "import pymupdf; from pdf2zh_next import DSHSettings, do_translate_async_stream; "
         "from pdf2zh_next.translator.translator_impl.dsh import DSHTranslator"],
        cwd=root, env=env, check=True, stdout=sys.stderr,
    )
    ready.touch()


def main():
    if not (3, 10) <= sys.version_info[:2] <= (3, 13) or (WINDOWS and sys.maxsize < 2**32):
        stage("error:pythonVersion")
        sys.exit(78)  # Let the host try another interpreter.
    stage("directory")
    os.umask(0o077)
    directory = Path(sys.argv[1]).absolute()
    directory.mkdir(exist_ok=True, mode=0o700)
    info = directory.lstat()
    if not stat.S_ISDIR(info.st_mode) or redirected(directory):
        sys.exit("Expected a local engine directory")
    if not WINDOWS and (info.st_uid != os.getuid() or info.st_mode & 0o077):
        sys.exit("Expected a private engine directory")
    with (directory / ".install.lock").open("a+b") as lock:
        lock_installation(lock)
        install(directory, repair="--repair" in sys.argv[2:])


if __name__ == "__main__":
    try:
        main()
    except OSError as exc:
        if exc.errno == errno.ENOSPC:
            stage("error:disk")
        elif isinstance(exc, PermissionError) or exc.errno == errno.EROFS:
            stage("error:permissions")
        raise
