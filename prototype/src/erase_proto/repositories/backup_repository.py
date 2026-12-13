from pathlib import Path

from erase_proto.repositories.private_files import PrivateFiles


class BackupRepository:
    """Writes the backup made before a deletion run's first request. Folders and files are owner-only."""

    @staticmethod
    def write(folder: Path, filtered_archive: str, tweet_files: dict[str, bytes]) -> Path:
        """<folder>/selected/data/tweets.js (the selected posts as an archive) and <folder>/original/<tweets files>."""
        PrivateFiles.ensure_dir(folder.parent)
        folder.mkdir()  # a new folder per run: an existing backup is never overwritten
        PrivateFiles.ensure_dir(folder)
        PrivateFiles.write_text(folder / "selected" / "data" / "tweets.js", filtered_archive)
        for name, data in tweet_files.items():
            PrivateFiles.write_bytes(folder / "original" / Path(name).name, data)
        return folder
