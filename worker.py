"""Persistent local worker for the native DSH panel. No HTTP listener or CLI config."""

import asyncio
import json
import os
import runpy
import sys
from pathlib import Path

# A Windows venv launcher does not reliably inherit fd 3. Reserve the stdout
# pipe before any library can log, including from native code. Spawned Python
# multiprocessing children must not acquire a protocol writer of their own.
if __name__ == "__main__" and sys.platform == "win32":
    channel_fd = os.dup(1)
    os.dup2(2, 1)
else:
    channel_fd = 3

# Fixed startup exit codes are decoded by studio.js. Do not expose traceback
# text, model URLs, account information or local paths in the host log.
def startup_code(error, fallback):
    message = str(error).lower()
    if isinstance(error, PermissionError) or "unable to open database file" in message or "readonly database" in message:
        return 83
    if isinstance(error, (TimeoutError, ConnectionError)) or "timed out" in message:
        return 84
    return fallback


try:
    import pymupdf
    from babeldoc.assets.assets import warmup
    from pdf2zh_next.config.model import SettingsModel
    from pdf2zh_next.config.translate_engine_model import DSHSettings
    from pdf2zh_next.high_level import do_translate_async_stream
except Exception as exc:
    if __name__ != "__main__":
        raise
    sys.exit(startup_code(exc, 81))


def settings_for(options, directory):
    concurrency = options.get("concurrency", 1)
    qps = options.get("qps") or concurrency
    return SettingsModel(
        translate_engine_settings=DSHSettings(
            dsh_provider=options.get("provider", "openai-codex"),
            dsh_model=options["model"],
        ),
        translation={
            "output": str(directory),
            "lang_in": options["from"],
            "lang_out": options["to"],
            "qps": qps,
            "term_qps": qps,
            "pool_max_workers": concurrency,
            "term_pool_max_workers": concurrency,
            "no_auto_extract_glossary": not options["glossary"],
            "save_auto_extracted_glossary": options["glossary"],
            "ignore_cache": options["ignoreCache"],
        },
        pdf={
            "pages": options["pages"] or None,
            "only_include_translated_page": bool(options["pages"]),
            "no_mono": not options["mono"],
            "no_dual": not options["dual"],
            "use_alternating_pages_dual": options["alternating"],
            "translate_table_text": options["tables"],
            "auto_enable_ocr_workaround": options["ocr"],
        },
        report_interval=0.4,
    )


def failure(message):
    # Do not forward document text or the provider's raw response into DSH.
    message = message.lower()
    if "scanned" in message:
        return "scan"
    if any(
        term in message for term in ("codex", "openai", "quota", "dsh", "401", "429")
    ):
        return "provider"
    return "translation"


async def translate(job, emit):
    source, directory = Path(job["source"]), Path(job["directory"])
    options = job["options"]
    try:
        with pymupdf.open(source) as pdf:
            if pdf.needs_pass or not pdf.page_count:
                return {"error": "pdf"}
            pages = pdf.page_count
    except (RuntimeError, ValueError):
        return {"error": "pdf"}
    settings = settings_for(options, directory)
    if any(end > pages for _, end in settings.parse_pages() or []):
        return {"error": "pages"}
    directory.mkdir(parents=True, mode=0o700, exist_ok=True)
    emit({"type": "progress", "pages": pages, "progress": 0, "stage": "prepare"})
    async for event in do_translate_async_stream(settings, source):
        kind = event["type"]
        if kind.startswith("progress_"):
            emit(
                {
                    "type": "progress",
                    "progress": min(99, int(event["overall_progress"])),
                    "stage": str(event["stage"])[:100],
                }
            )
        elif kind == "error":
            return {"error": failure(str(event.get("error", "")))}
        elif kind == "finish":
            result = event["translate_result"]
            outputs = []
            for key, path, dest in (
                ("mono", result.mono_pdf_path, "mono.pdf"),
                ("dual", result.dual_pdf_path, "dual.pdf"),
                ("glossary", result.auto_extracted_glossary_path, "glossary.csv"),
            ):
                if not options[key] or not path:
                    continue
                path = Path(path)
                if path.resolve().parent == directory.resolve() and path.is_file():
                    path.replace(directory / dest)
                    outputs.append(key)
            if not {"mono", "dual"}.intersection(outputs):
                return {"error": "translation"}
            usage = event.get("token_usage") or {}
            tokens = sum(part.get("total", 0) for part in usage.values())
            return {"outputs": outputs, "tokens": tokens}
    return {"error": "translation"}


def main():
    # Dedicated protocol descriptor: library logging on stdout cannot corrupt it.
    with os.fdopen(channel_fd, "w", encoding="utf-8", buffering=1) as channel:

        def emit(data):
            print(json.dumps(data), file=channel, flush=True)

        try:
            sources = runpy.run_path(str(Path(__file__).with_name("engine") / "sources.py"))
            sources["prepare_assets"](emit)
            warmup()
        except Exception as exc:
            sys.exit(startup_code(exc, 82))
        emit({"type": "ready"})
        for line in sys.stdin.buffer:
            job = json.loads(line)
            try:
                result = asyncio.run(translate(job, emit))
            except Exception as exc:
                result = {"error": failure(str(exc))}
            emit({"type": "finish", **result})


if __name__ == "__main__":
    main()
