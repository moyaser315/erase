import math
from collections.abc import Callable, Iterator, Sequence
from concurrent.futures import ThreadPoolExecutor, as_completed
from typing import TypeVar

from erase_proto.schemas.categories import LlmEstimate, LlmPrices
from erase_proto.schemas.llm import LlmConnection
from erase_proto.schemas.settings import LlmSettings

T = TypeVar("T")
R = TypeVar("R")


class LlmRunService:
    """Shared mechanics of LLM runs: bounded parallel requests and the estimate shown before a run."""

    @staticmethod
    def completed(fn: Callable[[T], R], items: Sequence[T], concurrency: int) -> Iterator[tuple[int, R]]:
        """(index, result) as each call finishes, at most `concurrency` in flight. Results are yielded in the
        caller's thread, so it can save progress and update the UI. An exception stops the run."""
        if concurrency <= 1:
            for i, item in enumerate(items):
                yield i, fn(item)
            return
        with ThreadPoolExecutor(max_workers=concurrency) as pool:
            futures = {pool.submit(fn, item): i for i, item in enumerate(items)}
            try:
                for future in as_completed(futures):
                    yield futures[future], future.result()
            finally:
                for future in futures:
                    future.cancel()

    @staticmethod
    def one_line(text: str) -> str:
        """Text with every run of whitespace, newlines included, as one space: one post per prompt line."""
        return " ".join(text.split())

    @staticmethod
    def estimate(
        connection: LlmConnection,
        requests: int,
        posts: int,
        post_chars: int,
        prompt_chars: int,
        output_tokens: int,
        llm: LlmSettings,
        prices: LlmPrices,
    ) -> LlmEstimate:
        """Token counts from characters, and a cost when both prices are known."""
        input_tokens = math.ceil((post_chars + prompt_chars) / llm.chars_per_token)
        cost = None
        if prices.input_usd_per_mtok is not None and prices.output_usd_per_mtok is not None:
            cost = (input_tokens * prices.input_usd_per_mtok + output_tokens * prices.output_usd_per_mtok) / 1e6
        return LlmEstimate(
            host=connection.host,
            local=connection.local,
            requests=requests,
            posts=posts,
            characters=post_chars,
            input_tokens=input_tokens,
            output_tokens=output_tokens,
            cost_usd=cost,
        )
