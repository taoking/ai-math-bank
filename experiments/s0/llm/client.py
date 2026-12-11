"""Token Plan transport, bounded retry, and per-unit audit trail."""
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
from hashlib import sha256
from http.client import HTTPException
import json
from math import isfinite
import os
import re
from threading import Lock
from time import monotonic, sleep
from urllib.error import HTTPError, URLError
from urllib.request import HTTPRedirectHandler, Request, build_opener

from protocol import validate
from routes import validate_refs

MAX_ATTEMPTS = 3


def load_json(path):
    return json.loads(path.read_text(encoding="utf-8"))


def dump_json(path, value):
    tmp = path.with_suffix(path.suffix + ".tmp")
    tmp.write_text(json.dumps(value, ensure_ascii=False, indent=2, allow_nan=False) + "\n",
                   encoding="utf-8")
    tmp.replace(path)


def key_from(key_file):
    value = os.environ.get("TOKENHUB_API_KEY", "").strip()
    if not value and key_file:
        matches = re.findall(r"(?m)^\s*api_key:[ \t]*(\S+)[ \t]*$", key_file.read_text(encoding="utf-8"))
        if len(matches) == 1:
            value = matches[0]
    if not value:
        raise ValueError("需要 TOKENHUB_API_KEY 或带单一 api_key 行的 --key-file")
    return value


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


class Transport:
    def __init__(self, endpoint, key):
        if not endpoint.startswith("https://"):
            raise ValueError("API endpoint must be HTTPS")
        self.endpoint = endpoint
        self.key = key
        self.opener = build_opener(NoRedirect())

    def __call__(self, body):
        request = Request(self.endpoint, data=body, method="POST", headers={
            "Content-Type": "application/json", "Authorization": f"Bearer {self.key}",
        })
        try:
            with self.opener.open(request, timeout=155) as response:
                return response.status, response.headers, self.redact(response.read())
        except HTTPError as error:
            with error:
                return error.code, error.headers, self.redact(error.read())

    def redact(self, body):
        return body.replace(self.key.encode("utf-8"), b"[REDACTED]")


def retry_seconds(header, attempt):
    delay = 2 ** attempt
    if header:
        try:
            seconds = float(header)
        except ValueError:
            try:
                seconds = (parsedate_to_datetime(header) - datetime.now(timezone.utc)).total_seconds()
            except (TypeError, ValueError, OverflowError):
                return delay
        return max(delay, seconds) if isfinite(seconds) else delay
    return delay


class Cooldown:
    def __init__(self, clock=monotonic, pause=sleep):
        self.clock = clock
        self.pause = pause
        self.lock = Lock()
        self.until = 0

    def extend(self, seconds):
        with self.lock:
            self.until = max(self.until, self.clock() + seconds)

    def wait(self):
        while True:
            with self.lock:
                seconds = self.until - self.clock()
            if seconds <= 0:
                return
            self.pause(min(seconds, 30))


def usage_fields(usage):
    if not isinstance(usage, dict):
        return {}
    keys = ("prompt_tokens", "completion_tokens", "total_tokens")
    values = {field: usage[field] for field in keys
              if type(usage.get(field)) is int and usage[field] >= 0}
    for category, field in (("completion_tokens_details", "reasoning_tokens"),
                            ("prompt_tokens_details", "cached_tokens")):
        details = usage.get(category)
        if isinstance(details, dict) and type(details.get(field)) is int and details[field] >= 0:
            values[field] = details[field]
    return values


def decode_answer(raw, job, stream, record):
    record["schema_ok"] = False
    record["status"] = "schema"
    record["diagnostic"] = "invalid-envelope-or-json"
    try:
        envelope = json.loads(raw)
        if isinstance(envelope, dict):
            record["usage"] = usage_fields(envelope.get("usage"))
            for field, source in (("response_model", "model"), ("response_version", "system_fingerprint")):
                value = envelope.get(source)
                if isinstance(value, str) and re.fullmatch(r"[A-Za-z0-9./:_-]{1,128}", value):
                    record[field] = value
        choice = envelope["choices"][0]
        finish = choice.get("finish_reason")
        if finish in {"stop", "length", "content_filter", "tool_calls"}:
            record["finish_reason"] = finish
        questions = validate(choice["message"]["content"], job.route)
    except (KeyError, IndexError, TypeError, ValueError, AttributeError) as error:
        if isinstance(error, ValueError) and re.fullmatch(r"[a-zA-Z]+@[\w.]+", str(error)):
            record["diagnostic"] = str(error)
    else:
        record["schema_ok"] = True
        record["status"] = "references"
        try:
            validate_refs(questions, job, stream)
        except ValueError as error:
            record["diagnostic"] = str(error)
        else:
            record.pop("diagnostic", None)
            record["status"] = "ok"
            return questions
    return None


def execute(job, model, stream, config, folder, transport, cooldown, pause=sleep):
    folder.mkdir(parents=True, exist_ok=True)
    path = folder / f"{job.name}.json"
    fixed = {
        "model": model["id"], "messages": job.messages, "temperature": 0,
        "max_tokens": config["max_tokens"][job.route], **model.get("request", {}),
    }
    request_bytes = json.dumps(fixed, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    digest = sha256(config["endpoint"].encode("utf-8") + request_bytes).hexdigest()
    result = load_json(path) if path.exists() else {
        "request_sha256": digest, "service": config["service"], "model": model["id"],
        "sample": job.sample, "route": job.route, "unit": job.unit,
        "focus": job.focus, "visible": job.visible, "attempts": [], "questions": None,
    }
    if result["request_sha256"] != digest:
        raise ValueError("请求配置或原件已变动，请使用新的 --run-id")
    if result.get("finished"):
        return result

    attempts = result["attempts"]
    for attempt in range(len(attempts) + 1, MAX_ATTEMPTS + 1):
        if any(log["status"] in {"schema", "references"} for log in attempts):
            issue = next(log["diagnostic"] for log in attempts if log["status"] in {"schema", "references"})
            corrective = {"role": "user", "content": f"上一份输出未通过校验（{issue}）。请只输出一个完整 JSON 对象，"
                          "严格使用规定字段、数据类型和有效引用。按顺序检查所有范围、图片坐标、括号和转义。"}
            body = json.dumps({**fixed, "messages": [*job.messages, corrective]},
                              ensure_ascii=False, separators=(",", ":")).encode("utf-8")
        else:
            body = request_bytes
        cooldown.wait()
        started = monotonic()
        record = {"attempt": attempt, "started_utc": datetime.now(timezone.utc).isoformat(),
                  "http": None, "usage": {}, "schema_ok": None, "response_model": None,
                  "response_version": None, "finish_reason": None}
        headers = {}
        try:
            http, headers, raw = transport(body)
        except (URLError, TimeoutError, ConnectionError, HTTPException) as error:
            record["elapsed_seconds"] = round(monotonic() - started, 4)
            record["status"] = "transport"
            record["transport_type"] = type(error.reason if isinstance(error, URLError) else error).__name__
        else:
            record.update(http=http, elapsed_seconds=round(monotonic() - started, 4))
            raw_path = folder / f"{job.name}-try-{attempt}.raw"
            raw_path.write_bytes(raw)
            record["raw_file"] = raw_path.name
            record["status"] = f"http-{http}"
            if http == 200:
                questions = decode_answer(raw, job, stream, record)
                if questions is not None:
                    result["questions"] = questions
        attempts.append(record)
        invalid = record["status"] in {"schema", "references"}
        can_retry = (invalid and sum(log["status"] in {"schema", "references"} for log in attempts) == 1
                     or record["status"] == "transport"
                     or record["http"] in {408, 429}
                     or record["http"] is not None and 500 <= record["http"] < 600)
        result["finished"] = not can_retry or attempt == MAX_ATTEMPTS
        delay = retry_seconds(headers.get("Retry-After"), attempt) if record["http"] == 429 else 0
        if delay:
            cooldown.extend(delay)
            record["cooldown_seconds"] = delay
        dump_json(path, result)
        if result["finished"]:
            break
        if not invalid and not delay:
            pause(2 ** attempt)
    return result
