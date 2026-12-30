"""Install the DSH adapter in a private venv. stdout is the panel's stage stream."""

import errno
import hashlib
import json
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess
import sys
import tempfile
from threading import Thread

WINDOWS = os.name == "nt"
ENGINE = Path(__file__).resolve().parent
PIN = json.loads((ENGINE / "upstream.json").read_text())
VERSION = PIN["version"]
PATCH = ENGINE / "pdf2zh-next.patch"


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


def check_interpreter():
    # Finding a module is not enough: Windows may be missing its backing DLL.
    for module, reason in (("ssl", "pythonSsl"), ("sqlite3", "pythonSqlite"),
                           ("venv", "venv"), ("ensurepip", "venv")):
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
            # the verbose probe locally, never log its URLs or credentials.
            if "-vv" not in command:
                sys.stderr.write(raw)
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


def install(root):
    stage("patch")
    if hashlib.sha256(PATCH.read_bytes()).hexdigest() != PIN["patchSha256"]:
        sys.exit("Unexpected adapter checksum")
    stage("git")
    if not shutil.which("git"):
        sys.exit("Git is required to apply the bundled adapter.")
    stage("venv")
    check_interpreter()

    # Keep the venv at its final path: console scripts have absolute shebangs.
    # Only the plugin's own, incomplete venv may be replaced on retry.
    venv = root / ".venv"
    python = venv / ("Scripts/python.exe" if WINDOWS else "bin/python")
    cli = venv / ("Scripts/pdf2zh_next.exe" if WINDOWS else "bin/pdf2zh_next")
    if venv.exists() and redirected(venv):
        sys.exit("Refusing a redirected environment")
    ready = root / ".ready"
    if ready.is_file() and python.is_file() and cli.is_file():
        return
    ready.unlink(missing_ok=True)
    owner = root / ".dsh-pdf2zh"
    if venv.exists():
        if not owner.is_file() or redirected(owner):
            sys.exit("Not a managed venv")
        shutil.rmtree(venv)
    owner.touch()

    # Do not let a parent virtualenv, pip target or Git worktree redirect writes.
    env = {
        k: v for k, v in os.environ.items()
        if not k.startswith(("PIP_", "GIT_", "PYTHON"))
    }
    env.update(
        PIP_CONFIG_FILE=os.devnull, VIRTUAL_ENV=str(venv),
        GIT_CEILING_DIRECTORIES=str(root), GRADIO_ANALYTICS_ENABLED="False",
    )
    for key in ("PIP_INDEX_URL", "PIP_CERT", "PIP_PROXY"):
        if key in os.environ:
            env[key] = os.environ[key]

    def run(*args, cwd=root):
        subprocess.run(args, cwd=cwd, env=env, check=True, stdout=sys.stderr)

    # A partial ensurepip installation can import but lack the bundled wheel.
    # Try another Python only for bootstrap failures, never after pip starts.
    created = subprocess.run(
        [sys.executable, "-I", "-X", "utf8", "-m", "venv", venv], cwd=root, env=env,
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, encoding="utf-8", errors="replace",
    )
    if created.returncode:
        reason = failure_reason(created.stdout)
        if reason in ("permissions", "disk"):
            stage("error:" + reason)
            sys.exit(1)
        sys.exit(79)
    purelib = Path(subprocess.check_output(
        [python, "-I", "-X", "utf8", "-c", "import sysconfig; print(sysconfig.get_path('purelib'))"],
        env=env, encoding="utf-8",
    ).strip())
    if not purelib.resolve().is_relative_to(venv.resolve()):
        sys.exit("Expected isolated site-packages")

    pip = [python, "-I", "-u", "-X", "utf8", "-m", "pip", "--disable-pip-version-check",
           "--no-input", "--timeout", "120", "--retries", "5"]
    help_result = subprocess.run(
        [*pip, "install", "--help"], cwd=root, env=env, stdout=subprocess.PIPE,
    )
    if help_result.returncode:
        sys.exit(79)
    stage("packages")
    options = ["--progress-bar", progress_bar(help_result.stdout), "--only-binary=:all:"]
    with tempfile.TemporaryDirectory(dir=venv) as temp:
        run_pip(
            [*pip, "-vv", "download", *options, "--no-deps", "-d", temp, f"pdf2zh-next=={VERSION}"],
            root, env, purelib,
        )
        wheel = Path(temp) / f"pdf2zh_next-{VERSION}-py3-none-any.whl"
        if hashlib.sha256(wheel.read_bytes()).hexdigest() != PIN["wheelSha256"]:
            sys.exit("Unexpected pdf2zh-next wheel checksum")
        stage("packages")
        run_pip(
            [*pip, "install", *options, "--constraint", ENGINE / "constraints.txt", wheel],
            root, env, purelib,
        )

    stage("patch")
    if not purelib.resolve().is_relative_to(venv.resolve()):
        sys.exit("Expected isolated site-packages")
    run("git", "-c", "core.autocrlf=false", "apply", "--include=pdf2zh_next/*", PATCH, cwd=purelib)
    stage("verify")
    run(
        python, "-I", "-X", "utf8", "-c",
        "import pymupdf; from pdf2zh_next import DSHSettings, do_translate_async_stream; "
        "from pdf2zh_next.translator.translator_impl.dsh import DSHTranslator",
    )
    ready.touch()


def main():
    if not (3, 10) <= sys.version_info[:2] <= (3, 13) or (WINDOWS and sys.maxsize < 2**32):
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
        install(directory)


if __name__ == "__main__":
    try:
        main()
    except OSError as exc:
        if exc.errno == errno.ENOSPC:
            stage("error:disk")
        elif isinstance(exc, PermissionError) or exc.errno == errno.EROFS:
            stage("error:permissions")
        raise
