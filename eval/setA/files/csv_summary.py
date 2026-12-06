import csv
from collections import defaultdict
from pathlib import Path
from statistics import mean


def read_rows(path: Path) -> list[dict[str, str]]:
    with path.open(newline="", encoding="utf-8") as handle:
        return list(csv.DictReader(handle))


def to_number(value: str) -> float | None:
    try:
        return float(value.replace(",", ""))
    except ValueError:
        return None


def summarise(rows: list[dict[str, str]], group_by: str, value_column: str) -> dict[str, dict[str, float]]:
    groups: dict[str, list[float]] = defaultdict(list)
    for row in rows:
        number = to_number(row.get(value_column) or "")
        if number is not None:
            groups[row.get(group_by) or "unknown"].append(number)

    summary: dict[str, dict[str, float]] = {}
    for key, values in groups.items():
        summary[key] = {
            "count": len(values),
            "total": round(sum(values), 2),
            "mean": round(mean(values), 2),
            "max": max(values),
        }
    return summary


def write_summary(summary: dict[str, dict[str, float]], path: Path) -> None:
    with path.open("w", newline="", encoding="utf-8") as handle:
        writer = csv.writer(handle)
        writer.writerow(["group", "count", "total", "mean", "max"])
        for key in sorted(summary):
            stats = summary[key]
            writer.writerow([key, stats["count"], stats["total"], stats["mean"], stats["max"]])


def main(source: str, target: str, group_by: str, value_column: str) -> int:
    rows = read_rows(Path(source))
    summary = summarise(rows, group_by, value_column)
    write_summary(summary, Path(target))
    return len(summary)
