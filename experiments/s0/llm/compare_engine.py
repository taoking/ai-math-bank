"""Compare grade-seven B transcriptions and stored MinerU output using engine_match.py."""
from argparse import ArgumentParser
import os
from pathlib import Path
import re
import subprocess
import sys

from client import load_json
from routes import question_parts
from run import HERE, ROOT

SAMPLE = "7期中药卷--2026年"


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("--run-id", default="t006-formal")
    parser.add_argument("--engine-script", required=True, type=Path)
    parser.add_argument("--mineru-markdown", required=True, type=Path)
    args = parser.parse_args()
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_-]*", args.run_id):
        parser.error("无效的 --run-id")
    path = ROOT / "out" / "llm" / args.run_id
    manifest = load_json(path / "manifest.json")
    config = manifest["config"] if "config" in manifest else load_json(HERE / "config.json")
    output = path / "engine-match"
    output.mkdir(exist_ok=True)
    truth = ROOT / "results" / f"formulas-{SAMPLE}.csv"
    env = {name: value for name, value in os.environ.items() if name not in {"LOOSE", "TOKENHUB_API_KEY"}}
    sources = {}
    for model in config["models"]:
        model_id = model["id"]
        questions = load_json(path / "assembled" / model_id / f"slices-{SAMPLE}-B.json")
        text = output / f"{SAMPLE}-B-{model_id}.md"
        text.write_text("\n".join(part for q in questions for part in question_parts(q)) + "\n",
                        encoding="utf-8")
        sources[model_id] = text
    sources["MinerU"] = args.mineru_markdown
    for name, text in sources.items():
        print(name, flush=True)
        misses = output / f"{SAMPLE}-{name}-misses.json"
        subprocess.run([sys.executable, args.engine_script, truth, text, misses], env=env, check=True)


if __name__ == "__main__":
    main()
