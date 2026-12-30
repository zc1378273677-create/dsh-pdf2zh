"""Install the DSH adapter in a private venv. stdout is the panel's stage stream."""

import hashlib
import importlib.util
import json
import os
from pathlib import Path
import shutil
import stat
import subprocess
import sys
import tempfile

WINDOWS = os.name == "nt"
ENGINE = Path(__file__).resolve().parent
PIN = json.loads((ENGINE / "upstream.json").read_text())
VERSION = PIN["version"]
PATCH = ENGINE / "pdf2zh-next.patch"


def stage(name):
    print(name, flush=True)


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
    if not all(importlib.util.find_spec(mod) for mod in ("venv", "ensurepip")):
        sys.exit(79)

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

    run(sys.executable, "-I", "-m", "venv", venv)
    stage("packages")
    pip = [python, "-I", "-m", "pip", "--disable-pip-version-check", "--no-input"]
    with tempfile.TemporaryDirectory(dir=venv) as temp:
        run(
            *pip, "download", "--no-deps", "--only-binary=:all:",
            "-d", temp, f"pdf2zh-next=={VERSION}",
        )
        wheel = Path(temp) / f"pdf2zh_next-{VERSION}-py3-none-any.whl"
        if hashlib.sha256(wheel.read_bytes()).hexdigest() != PIN["wheelSha256"]:
            sys.exit("Unexpected pdf2zh-next wheel checksum")
        run(
            *pip, "install", "--only-binary=:all:",
            "--constraint", ENGINE / "constraints.txt", wheel,
        )

    stage("patch")
    purelib = subprocess.check_output(
        [python, "-I", "-X", "utf8", "-c", "import sysconfig; print(sysconfig.get_path('purelib'))"],
        env=env, encoding="utf-8",
    ).strip()
    if not Path(purelib).resolve().is_relative_to(venv.resolve()):
        sys.exit("Expected isolated site-packages")
    run("git", "-c", "core.autocrlf=false", "apply", "--include=pdf2zh_next/*", PATCH, cwd=purelib)
    stage("verify")
    run(
        python, "-I", "-X", "utf8", "-c",
        "import pymupdf; from pdf2zh_next import DSHSettings, do_translate_async_stream; "
        "from pdf2zh_next.translator.translator_impl.dsh import DSHTranslator",
    )
    ready.touch()


if __name__ == "__main__":
    if not (3, 10) <= sys.version_info[:2] <= (3, 13):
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
