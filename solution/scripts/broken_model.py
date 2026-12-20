"""A language model server that answers nonsense, to test the assistant against malformed replies.

  python scripts/broken_model.py 18999 [address]

The address is 127.0.0.1 by default. On Linux a container cannot reach it: give the address of the Docker bridge.
Prints one line for each nonsense reply, so that the test knows the assistant really asked.
Same routes as Ollama. /api/chat returns text that is not the JSON asked for; embeddings have the right shape,
so only the chat model is broken. Used by scripts/test-faults.sh. Standard library only.
"""
from __future__ import annotations

import json
import os
import sys
import urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

REAL = os.environ.get("REAL_OLLAMA_URL", "http://127.0.0.1:11434")


class Handler(BaseHTTPRequestHandler):
    def _reply(self, body: bytes) -> None:
        self.send_response(200)
        self.send_header("content-type", "application/json")
        self.send_header("content-length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _forward(self, data: bytes | None) -> None:
        request = urllib.request.Request(REAL + self.path, data=data, headers={"content-type": "application/json"})
        with urllib.request.urlopen(request, timeout=60) as response:
            self._reply(response.read())

    def do_GET(self) -> None:
        self._forward(None)

    def do_POST(self) -> None:
        data = self.rfile.read(int(self.headers.get("content-length", 0)))
        if self.path != "/api/chat":
            return self._forward(data)
        model = json.loads(data).get("model", "")
        print("nonsense sent", flush=True)
        self._reply(json.dumps({"model": model, "created_at": "2026-12-01T00:00:00Z", "done": True, "done_reason": "stop",
                                "message": {"role": "assistant", "content": "{\"route\": \"??\", oops"}}).encode())

    def log_message(self, *_: object) -> None:
        pass


if __name__ == "__main__":
    ThreadingHTTPServer((sys.argv[2] if len(sys.argv) > 2 else "127.0.0.1", int(sys.argv[1])), Handler).serve_forever()
