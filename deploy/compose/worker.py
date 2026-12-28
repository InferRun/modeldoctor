"""Single-slot worker for the existing ModelDoctor tool images."""
import collections
import json
import os
from pathlib import Path
import signal
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request

API = os.environ.get("WORKER_API", "http://api:3002")
TOKEN = os.environ.pop("COMPOSE_WORKER_TOKEN")
TOOL = os.environ["WORKER_TOOL"]
READY = Path("/tmp/modeldoctor-worker-ready")
HTTP = urllib.request.build_opener(urllib.request.ProxyHandler({}))


def post(route, data):
    request = urllib.request.Request(
        API + route, json.dumps(data).encode(),
        {"Authorization": "Bearer " + TOKEN, "Content-Type": "application/json"},
    )
    with HTTP.open(request, timeout=5) as response:
        result = json.load(response)
    READY.touch()
    return result


def stream(pipe, lines):
    for line in iter(lambda: pipe.readline(2048), b""):
        lines.append(line.decode(errors="replace").rstrip())


def execute(job, directory):
    for alias, content in job["files"].items():
        if Path(alias).name != alias or alias in ("", ".", ".."):
            raise ValueError("invalid input alias")
        (directory / alias).write_text(content)
    env = {**os.environ, **job["env"], "PYTHONPATH": os.getcwd() + os.pathsep + os.getenv("PYTHONPATH", "")}
    process = subprocess.Popen(
        [sys.executable, "-m", "runner"], cwd=directory, env=env,
        stdout=subprocess.PIPE, stderr=subprocess.STDOUT, start_new_session=True,
    )
    lines = collections.deque(maxlen=100)
    reader = threading.Thread(target=stream, args=(process.stdout, lines), daemon=True)
    reader.start()
    last = time.monotonic()
    try:
        while True:
            code = process.poll()
            if code is not None:
                reader.join(timeout=1)
            chunk = [lines.popleft() for _ in range(min(16, len(lines)))]
            try:
                state = post("/update", {"id": job["id"], "handle": job["handle"], "lines": chunk})
                last = time.monotonic()
                if state["stop"]:
                    return None
                if code is not None and not lines:
                    return code
            except (OSError, ValueError):
                if time.monotonic() - last > 30:
                    return None
            time.sleep(0.1 if lines else 1)
    finally:
        if process.poll() is None:
            os.killpg(process.pid, signal.SIGKILL)
            process.wait()


def main():
    while True:
        try:
            job = post("/claim", {"tool": TOOL})
            if not job:
                time.sleep(2)
                continue
            try:
                with tempfile.TemporaryDirectory() as work:
                    code = execute(job, Path(work))
            except Exception as exc:
                print("Worker error:", type(exc).__name__, flush=True)
                code = 125
            if code is not None:
                post("/update", {"id": job["id"], "handle": job["handle"], "exit": code})
        except (OSError, ValueError):
            time.sleep(2)


if __name__ == "__main__":
    main()
