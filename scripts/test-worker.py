"""Run the packaged worker with local fixtures instead of downloading layout models."""
from concurrent.futures import ThreadPoolExecutor
import os
import runpy
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

import pymupdf
from pdf2zh_next.translator.utils import get_translator


def warmup():
    print("A library log must not corrupt the event channel.")
    with pymupdf.open() as document:
        document.new_page()
        document.save("测试 paper.pdf")


async def layout(settings, source):
    translator = get_translator(settings)
    try:
        output = Path(settings.translation.output) / "result.pdf"
        # Each simultaneous model call must have its own pipe/HTTP exchange.
        with ThreadPoolExecutor(max_workers=4) as pool:
            replies = list(pool.map(translator.do_llm_translate, ["纸张 {v1}"] * 8))
        assert replies == ["译文"] * 8
        output.write_text(replies[0], encoding="utf-8")
    finally:
        translator.client.close()
    result = SimpleNamespace(mono_pdf_path=output, dual_pdf_path=None, auto_extracted_glossary_path=None)
    yield {"type": "finish", "translate_result": result}


with patch("babeldoc.assets.assets.generate_all_assets_file_list", return_value={}), patch(
    "babeldoc.assets.assets.warmup", warmup
), patch(
    "pdf2zh_next.high_level.do_translate_async_stream", layout
):
    runpy.run_path(os.environ["PDF2ZH_TEST_WORKER"], run_name="__main__")
