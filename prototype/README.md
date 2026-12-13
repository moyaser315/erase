# erase-proto

Python prototype of erase.

```sh
uv run erase-proto                 # Streamlit app (or: uv run streamlit run src/erase_proto/ui/app.py)
uv run ruff check . && uv run black --check . && uv run mypy
uv run pytest                      # tests (ERASE_MODEL_TESTS=1 to include tests that download the model)
uv run erase-proto delete --help   # delete a selection from X, dry run by default
uv run python scripts/make_golden.py
```

Deleting from X works through your own X developer app (paid per request, the default) or through the X website in a browser window you sign in to yourself (free, against X's terms). The browser method needs Chromium once: `uv run playwright install chromium` (about 150 MB). Both are dry runs until you turn on Execute and type the confirmation.

The first embedding run downloads `intfloat/multilingual-e5-small` from Hugging Face. If that download stalls, retry with `HF_HUB_DISABLE_XET=1`.

The Load screen takes a path to the archive zip or folder, or an uploaded zip. From an upload only the data files the app reads (posts, likes, account, deleted posts) are extracted, into the owner-only `~/.erase/uploads/`; media, direct messages and other personal files are never unpacked.

Settings come from environment variables, one per field: `ERASE_<GROUP>__<FIELD>`, for example `ERASE_PATHS__CACHE_DIR=/tmp/cache` or `ERASE_SCORING__TAU=0.25`. Algorithm defaults come from `resources/defaults.json`.
