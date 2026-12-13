import argparse
import ast
from concurrent.futures import ThreadPoolExecutor
import hashlib
import hmac
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import io
import json
import os
from pathlib import Path
import secrets
import shutil
import struct
import subprocess
import tempfile
import threading
import time
import wave

ROOT = "/tomori/zonos/v1"
MAX_UPLOAD = 10 * 1024 * 1024
MAX_FRAMES = 900
MAX_JOBS = 16


def encode(audio):
    with tempfile.TemporaryDirectory() as directory:
        wav = Path(directory, "reference.wav")
        codes = Path(directory, "reference.npy")
        with wave.open(io.BytesIO(audio)) as source, wave.open(str(wav), "wb") as target:
            target.setparams(source.getparams())
            target.writeframes(source.readframes(min(source.getnframes(), source.getframerate() * 60)))
        subprocess.run([
            "zac-encoder-cli", str(args.encoder_dir / "zac-encoder.gguf"),
            str(args.encoder_dir / "ssl-teacher.gguf"), "--audio", str(wav), str(codes),
            "--" + args.device,
        ], check=True, timeout=300)
        with codes.open("rb") as source:
            if source.read(8) != b"\x93NUMPY\x01\x00":
                raise ValueError("Unexpected encoder output")
            header = ast.literal_eval(source.read(struct.unpack("<H", source.read(2))[0]).decode("ascii").strip())
            frames, width = header["shape"]
            if header["descr"] != "<i4" or header["fortran_order"] or width != 10 or not 1 <= frames <= MAX_FRAMES + 1:
                raise ValueError("Unexpected reference shape")
            rows = list(struct.iter_unpack("<10i", source.read(min(frames, MAX_FRAMES) * 40)))
            if len(rows) != min(frames, MAX_FRAMES) or any(not 0 <= code < 4096 for row in rows for code in row):
                raise ValueError("Invalid reference codes")
            return rows


class Handler(BaseHTTPRequestHandler):
    def setup(self):
        super().setup()
        self.connection.settimeout(25)

    def log_request(self, code="-", size="-"):
        pass

    def reply(self, status, body):
        data = json.dumps(body, separators=(",", ":")).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-store")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def authorized(self):
        supplied = self.headers.get("Authorization", "").encode()
        if hmac.compare_digest(supplied, authorization):
            return True
        self.reply(401, {"error": "Unauthorized"})
        return False

    def do_POST(self):
        if not self.authorized():
            return
        if self.path != ROOT + "/references":
            return self.reply(404, {})
        try:
            size = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            return self.reply(400, {})
        if not 0 < size <= MAX_UPLOAD:
            return self.reply(413, {})
        if self.headers.get_content_type() != "audio/wav":
            return self.reply(415, {})
        audio = self.rfile.read(size)
        try:
            with wave.open(io.BytesIO(audio)) as source:
                if (len(audio) != size or source.getcomptype() != "NONE" or source.getnchannels() != 1
                        or source.getsampwidth() != 2 or not 8000 <= source.getframerate() <= 48000
                        or source.getnframes() <= 0
                        or len(source.readframes(source.getnframes())) != source.getnframes() * 2):
                    return self.reply(422, {})
        except (EOFError, wave.Error, ValueError):
            return self.reply(422, {})
        job = hmac.new(job_secret, audio, hashlib.sha256).hexdigest()
        with lock:
            for key, (future, started) in list(jobs.items()):
                if future.done() and (future.exception() or time.monotonic() - started > 600):
                    del jobs[key]
            if job not in jobs:
                if any(not future.done() for future, _ in jobs.values()):
                    return self.reply(429, {"error": "Encoder busy"})
                if len(jobs) >= MAX_JOBS:
                    del jobs[next(iter(jobs))]
                jobs[job] = (pool.submit(encode, audio), time.monotonic())
        self.reply(202, {"job": job})

    def do_GET(self):
        if not self.authorized():
            return
        if self.path == ROOT:
            return self.reply(200, {"protocol": "zonos-reference-v1"})
        prefix = ROOT + "/references/"
        with lock:
            entry = jobs.get(self.path[len(prefix):]) if self.path.startswith(prefix) else None
        if not entry or time.monotonic() - entry[1] > 600:
            return self.reply(404, {})
        future = entry[0]
        if not future.done():
            return self.reply(202, {})
        if future.exception():
            return self.reply(500, {"error": "Reference encoding failed"})
        self.reply(200, {"codes": future.result()})


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--encoder-dir", type=Path, required=True)
    parser.add_argument("--device", choices=["cpu", "gpu"], default="cpu")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=1920)
    args = parser.parse_args()
    if not shutil.which("zac-encoder-cli"):
        parser.error("zac-encoder-cli must be on PATH")
    for name in ("zac-encoder.gguf", "ssl-teacher.gguf"):
        if not (args.encoder_dir / name).is_file():
            parser.error(f"Missing encoder file: {args.encoder_dir / name}")
    token = os.environ.get("ZONOS_HELPER_TOKEN")
    if not token:
        parser.error("Set ZONOS_HELPER_TOKEN to the speech connection's bearer token")
    authorization = ("Bearer " + token).encode()
    job_secret = secrets.token_bytes(32)
    jobs = {}
    lock = threading.Lock()
    pool = ThreadPoolExecutor(max_workers=1)
    ThreadingHTTPServer((args.host, args.port), Handler).serve_forever()
