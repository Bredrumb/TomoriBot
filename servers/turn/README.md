# TomoriBot turn detection server

This optional server listens for the end of a turn in Discord voice chat. It loads one model at
startup and downloads its pinned files from Hugging Face on first use.

| Model | `TOMORI_TURN_MODEL` | Hardware | License |
| --- | --- | --- | --- |
| VoxTurn v1 (default) | `voxturn-v1` | NVIDIA Ampere or newer with CUDA 12.8 support and BF16 | [CC BY-NC 4.0](https://huggingface.co/AustinXiao/voxturn/blob/fe3d4a319c4e74279544188bd0e8292325852dbc/LICENSE). Non-commercial use only. |
| Smart Turn v3.2 | `smart-turn-v3.2` | x86-64 CPU. The INT8 model download is about 9 MB. | [BSD-2-Clause](https://huggingface.co/pipecat-ai/smart-turn-v3) |

Use Smart Turn for commercial installations or CPU-only hosts. To switch models, stop the server,
set `TOMORI_TURN_MODEL` and start it again.

On Windows 11 with a Ryzen 7 7800X3D and an RTX 4070 Ti SUPER, VoxTurn took 130 ms at p50 and
153 ms at p95. Smart Turn on the same host's CPU took 57 ms at p50 and 66 ms at p95. These are local
HTTP round trips from 120 sequential requests per model after warm-up. TomoriBot allows 200 ms.

## Setup on Windows

Install Python 3.12. Run these commands from the TomoriBot repository root.

```powershell
py -3.12 -m venv servers\turn\.venv
servers\turn\.venv\Scripts\python.exe -m pip install -r servers\turn\requirements.txt
```

For VoxTurn, install the CUDA dependencies.

```powershell
servers\turn\.venv\Scripts\python.exe -m pip install "torch==2.11.0" --index-url https://download.pytorch.org/whl/cu128
servers\turn\.venv\Scripts\python.exe -m pip install "peft==0.22.0"
```

For Smart Turn, run `$env:TOMORI_TURN_MODEL = "smart-turn-v3.2"` in this terminal.

```powershell
servers\turn\.venv\Scripts\python.exe -X utf8 servers\turn\turn_server.py
```

## Setup on Linux

Install Python 3.12 with venv support. Run these commands from the TomoriBot repository root.

```bash
python3.12 -m venv servers/turn/.venv
servers/turn/.venv/bin/python -m pip install -r servers/turn/requirements.txt
```

For VoxTurn, install the CUDA dependencies.

```bash
servers/turn/.venv/bin/python -m pip install "torch==2.11.0" --index-url https://download.pytorch.org/whl/cu128
servers/turn/.venv/bin/python -m pip install "peft==0.22.0"
```

For Smart Turn, run `export TOMORI_TURN_MODEL=smart-turn-v3.2` in this shell.

```bash
servers/turn/.venv/bin/python -X utf8 servers/turn/turn_server.py
```

## Connect TomoriBot

Query `http://127.0.0.1:8023/health` after startup. When it returns 200, set
`VOICE_TURN_DETECTOR_BASE_URL=http://127.0.0.1:8023` in the bot's environment and restart the bot.

Use `TOMORI_TURN_HOST` and `TOMORI_TURN_PORT` to change the server's bind address. The defaults are
`127.0.0.1` and `8023`. The server handles live voice audio without authentication. Keep it on
loopback when the bot and server share a host, or restrict access to a private network the bot can
reach.

## HTTP contract

- `GET /health` returns `{"status":"ok","model":"<name>"}` after the model loads.
- `POST /v1/turn` accepts `application/octet-stream` with raw little-endian PCM16 mono at 16 kHz.
  Send up to eight seconds and end the clip within 200 ms of the last speech packet. Invalid
  payloads return HTTP 400. The server left-pads short clips with zeros.
- The response is `{"probability":number}`. A score above 0.5 means the model judged the turn
  complete. The server maps VoxTurn's 0.8 cut to 0.5. Smart Turn already uses 0.5.
