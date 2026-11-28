"""
Model work runs on one background thread, so the server keeps answering other requests
(such as /health) while an image is read. One at a time also keeps memory low.
"""

import asyncio
import functools
from concurrent.futures import ThreadPoolExecutor

_pool = ThreadPoolExecutor(max_workers=1, thread_name_prefix="model")


async def run_model(fn, *args, **kwargs):
    return await asyncio.get_running_loop().run_in_executor(_pool, functools.partial(fn, *args, **kwargs))
