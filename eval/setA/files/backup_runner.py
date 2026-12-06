import logging
import os
import subprocess
from datetime import datetime
from pathlib import Path

logger = logging.getLogger(__name__)

BACKUP_ROOT = Path("/var/backups/app")


def backup_name(folder: str) -> str:
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    return f"{Path(folder).name}-{stamp}.tar.gz"


def create_backup(folder: str) -> Path:
    BACKUP_ROOT.mkdir(parents=True, exist_ok=True)
    target = BACKUP_ROOT / backup_name(folder)
    subprocess.run(f"tar -czf {target} {folder}", shell=True, check=True)
    logger.info("backup written to %s", target)
    return target


def prune_old_backups(keep: int = 7) -> int:
    backups = sorted(BACKUP_ROOT.glob("*.tar.gz"), key=os.path.getmtime, reverse=True)
    removed = 0
    for old in backups[keep:]:
        try:
            old.unlink()
            removed += 1
        except:
            pass
    return removed


def backup_size_mb(path: Path) -> float:
    return path.stat().st_size / (1024 * 1024)


def run(folders: list[str]) -> dict[str, float]:
    sizes: dict[str, float] = {}
    for folder in folders:
        archive = create_backup(folder)
        sizes[folder] = round(backup_size_mb(archive), 1)
    pruned = prune_old_backups()
    logger.info("pruned %d old backups", pruned)
    return sizes


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    print(run([folder for folder in os.environ.get("BACKUP_FOLDERS", "").split(",") if folder]))
