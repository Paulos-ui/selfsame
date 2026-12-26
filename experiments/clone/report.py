"""Compare what source, clone and separate machine produced. Exit 1 if a control failed or data is missing."""
import json
import sys
from collections import defaultdict
from pathlib import Path

KERNEL = "kernel urandom"


def read(path):
    values = defaultdict(list)
    for line in path.read_text(encoding="utf-8").splitlines():
        label, tab, value = line.partition("\t")
        if not tab or not value.strip():
            raise ValueError(f"{path}: not a drawn value: {line!r}")
        values[label].append(value.strip())
    if not values:
        raise ValueError(f"{path}: empty")
    return values


def compare(folder):
    source, clone, separate = (read(folder / f"{n}.tsv") for n in ("source", "clone", "separate"))
    if not source.keys() == clone.keys() == separate.keys():
        raise ValueError(f"{folder}: the machines answered with different labels")
    if KERNEL not in source:
        raise ValueError(f"{folder}: the kernel control is missing")
    return [
        {
            "app": folder.name,
            "value": label,
            "drawn": len(source[label]),
            "shared_with_clone": len(set(source[label]) & set(clone[label])),
            "shared_with_separate": len(set(source[label]) & set(separate[label])),
            "example": next((v for v in source[label] if v in clone[label]), None),
        }
        for label in source
    ]


def main(out):
    out = Path(out)
    rows = [row for f in sorted(out.iterdir()) if f.is_dir() for row in compare(f)]
    if not rows:
        raise ValueError(f"{out}: no cases")
    broken = [r for r in rows if r["shared_with_separate"] or (r["value"] == KERNEL and r["shared_with_clone"])]
    repeated = [r for r in rows if r["value"] != KERNEL and r["shared_with_clone"]]
    verdict = "INVALID" if broken else "PROVEN" if repeated else "NOT PROVEN"
    text = ["| App | Value | Drawn | Same in clone | Same in separate machine |", "|---|---|---|---|---|"]
    text += [f"| {r['app']} | `{r['value']}` | {r['drawn']} | {r['shared_with_clone']} | {r['shared_with_separate']} |" for r in rows]
    text.append(f"\n**{verdict}**: {len(repeated)} of {sum(r['value'] != KERNEL for r in rows)} app values repeated in a clone.")
    (out / "report.json").write_text(json.dumps({"verdict": verdict, "rows": rows}, indent=2), encoding="utf-8")
    (out / "report.md").write_text("\n".join(text) + "\n", encoding="utf-8")
    print("\n".join(text))
    return 1 if broken else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1]))
