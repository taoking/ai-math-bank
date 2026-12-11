"""Run S0b from local Word streams and original PDF pages."""
from argparse import ArgumentParser
from concurrent.futures import ThreadPoolExecutor, as_completed
from hashlib import file_digest
from itertools import zip_longest
import json
import os
from pathlib import Path
import re
import subprocess
import sys
from time import monotonic

from client import Cooldown, Transport, decode_answer, dump_json, execute, key_from, load_json
from routes import Job, assemble_pdf, assemble_word, pdf_jobs, word_jobs

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent


def hash_file(path):
    with path.open("rb") as source:
        return file_digest(source, "sha256").hexdigest()


def samples_at(directory, config, with_word):
    samples = {}
    for sample in config["pdf_pages"]:
        doc, pdf = (directory / f"{sample}.{extension}" for extension in ("doc", "pdf"))
        if not doc.is_file() or not pdf.is_file():
            raise ValueError(f"缺少同名 DOC/PDF：{sample}")
        stream_path = ROOT / "out" / sample / "content-stream.json"
        if with_word:
            env = {name: value for name, value in os.environ.items() if name != "TOKENHUB_API_KEY"}
            subprocess.run([sys.executable, ROOT / "run_word.py", doc], check=True, env=env)
        if not stream_path.exists():
            raise ValueError(f"缺少 Word 内容流：{sample}，先按 README 跑 Word 或加 --with-word")
        stream = load_json(stream_path)
        if stream["source"]["sha256"] != hash_file(doc):
            raise ValueError(f"Word 内容流与指定 DOC 的 SHA-256 不同：{sample}")
        samples[sample] = (stream, pdf)
    return samples


def job_groups(config, samples, path, smoke):
    names = list(samples)[:1] if smoke else list(samples)
    runs = []
    for sample in names:
        stream, pdf = samples[sample]
        pictures = path / f"images-{config['dpi']}-{config['previous_page_fraction']}-{hash_file(pdf)[:12]}"
        runs.extend([word_jobs(sample, stream, config, smoke),
                     pdf_jobs(sample, pdf, pictures, config, smoke)])
    return (job for cycle in zip_longest(*runs) for job in cycle if job is not None)


def batch(config, samples, path, transport, smoke=False, allowed=None):
    jobs = job_groups(config, samples, path, smoke)
    cooldown = Cooldown()
    results = []
    wall_start = monotonic()
    with ThreadPoolExecutor(max_workers=config["parallelism"]) as pool:
        files = {}
        for job in jobs:
            for model in config["models"]:
                if allowed is not None and (model["id"], job.route) not in allowed:
                    continue
                folder = path / ("smoke" if smoke else "full") / model["id"]
                call = pool.submit(execute, job, model, samples[job.sample][0],
                                   config, folder, transport, cooldown)
                files[call] = (job, model["id"])
        for index, call in enumerate(as_completed(files), 1):
            job, model = files[call]
            result = call.result()
            results.append((job, model, result))
            statuses = ",".join(a["status"] for a in result["attempts"])
            count = len(result["questions"]) if result["questions"] is not None else "-"
            print(f"{index}/{len(files)} {model} {job.name} {statuses} questions={count}", flush=True)
    return results, round(monotonic() - wall_start, 3)


def batch_outputs(path, samples, config, results):
    report = []
    pdf_hashes = {sample: hash_file(pdf) for sample, (_, pdf) in samples.items()}
    for job, model, result in results:
        folder = path / "full" / model
        chosen = None
        for attempt in result["attempts"]:
            replay = {"status": attempt["status"], "schema_ok": None}
            if attempt["http"] == 200 and attempt.get("raw_file"):
                questions = decode_answer((folder / attempt["raw_file"]).read_bytes(),
                                          job, samples[job.sample][0], replay)
                if chosen is None and questions is not None:
                    chosen = questions
            report.append({
                **{key: result[key] for key in ("service", "model", "sample", "route", "unit")},
                **attempt, "replay_schema_ok": replay["schema_ok"], "replay_status": replay["status"],
                "replay_diagnostic": replay.get("diagnostic"),
            })
        result["questions"] = chosen
    for model in config["models"]:
        calls = [(job, result) for job, model_id, result in results if model_id == model["id"]]
        for sample, (stream, _) in samples.items():
            for route in ("A", "B"):
                units = sorted([(job, result) for job, result in calls
                                if job.sample == sample and job.route == route], key=lambda item: item[0].unit)
                if route == "A":
                    questions = [assemble_word(q, job, stream)
                                 for job, result in units for q in result["questions"] or []
                                 if job.focus[0] <= q["paragraphs"][0] <= job.focus[1]]
                else:
                    questions = assemble_pdf({job.unit: result["questions"] for job, result in units
                                              if result["questions"] is not None})
                for question in questions:
                    source = stream["source"]["sha256"] if route == "A" else pdf_hashes[sample]
                    extension = "doc" if route == "A" else "pdf"
                    question.update(sample=sample, source_sha256=source, source_filename=f"{sample}.{extension}",
                                    model=model["id"], route=route)
                folder = path / "assembled" / model["id"]
                folder.mkdir(parents=True, exist_ok=True)
                dump_json(folder / f"slices-{sample}-{route}.json", questions)
    report.sort(key=lambda record: record["started_utc"])
    (path / "calls.jsonl").write_text("".join(json.dumps(a, ensure_ascii=False) + "\n" for a in report),
                                     encoding="utf-8")


def read_batch(path, models):
    for model in models:
        folder = path / "full" / model["id"]
        for file in sorted(folder.glob("*.json")):
            result = load_json(file)
            job = Job(result["route"], result["sample"], result["unit"], [],
                      tuple(result["focus"]), tuple(result["visible"]))
            yield job, model["id"], result


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("--sample-dir", required=True, type=Path)
    parser.add_argument("--key-file", type=Path)
    parser.add_argument("--run-id", default="t006-formal")
    parser.add_argument("--with-word", action="store_true")
    parser.add_argument("--phase", choices=("smoke", "all", "replay"), default="all")
    args = parser.parse_args()
    if not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9_-]*", args.run_id):
        parser.error("无效的 --run-id")
    config = load_json(HERE / "config.json")
    if not 1 <= config["parallelism"] <= 2:
        parser.error("并发必须在 1 到 2 之间")
    try:
        samples = samples_at(args.sample_dir.resolve(), config, args.with_word)
        path = ROOT / "out" / "llm" / args.run_id
        if args.phase == "replay":
            manifest = load_json(path / "manifest.json")
            for sample, (stream, pdf) in samples.items():
                hashes = manifest["samples"][sample]
                if hashes["doc_sha256"] != stream["source"]["sha256"] or hashes["pdf_sha256"] != hash_file(pdf):
                    raise ValueError(f"复算样本与原始运行不同：{sample}")
            measured_config = manifest.get("config", config)
            results = list(read_batch(path, measured_config["models"]))
            batch_outputs(path, samples, measured_config, results)
            print(f"已离线复算 {len(results)} 个请求单元")
            return 0
        transport = Transport(config["endpoint"], key_from(args.key_file))
        path.mkdir(parents=True, exist_ok=True)
        smoke, smoke_wall = batch(config, samples, path, transport, smoke=True)
        allowed = {(model, job.route) for job, model, run in smoke if run["questions"]}
        dump_json(path / "smoke.json", {
            "wall_seconds": smoke_wall, "passed": sorted(allowed),
            "planned": len(smoke), "attempts": sum(len(run["attempts"]) for _, _, run in smoke),
        })
        if args.phase == "smoke":
            return 0 if len(allowed) == len(smoke) else 1
        if not allowed:
            raise ValueError("所有模型的七年级试通未通过，未启动全量")
        results, wall = batch(config, samples, path, transport, allowed=allowed)
        batch_outputs(path, samples, config, results)
        manifest = {
            "runner_wall_seconds": wall, "planned_model_routes": len(smoke), "config": config,
            "attempted_units": len(results),
            "started_model_routes": sorted(allowed),
            "samples": {sample: {"doc_sha256": stream["source"]["sha256"], "pdf_sha256": hash_file(pdf),
                                 "pdf_pages": config["pdf_pages"][sample]}
                        for sample, (stream, pdf) in samples.items()},
        }
        dump_json(path / "manifest.json", manifest)
        failed = sum(result["questions"] is None for _, _, result in results)
        print(f"全量已结束，{len(results) - failed}/{len(results)} 个已调用单元可组装，其余见调用日志")
        return 0
    except (OSError, ValueError, subprocess.CalledProcessError) as error:
        print(error, file=sys.stderr)
        return 1


if __name__ == "__main__":
    sys.exit(main())
