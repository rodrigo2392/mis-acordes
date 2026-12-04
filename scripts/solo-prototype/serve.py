"""Serve the local experimental results on loopback only, without opening a window."""
import argparse
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import html
import json
from pathlib import Path
import re
from urllib.parse import quote

ROOT = Path(__file__).resolve().parents[2]
RESULTS = ROOT / ".local/solo-prototype/results"


class AudioHandler(SimpleHTTPRequestHandler):
    """Support actual audio seeks instead of serving every Range request as HTTP 200."""
    def send_head(self):
        self.remaining = None
        path = Path(self.translate_path(self.path))
        header = self.headers.get("Range")
        if not header or not path.is_file():
            return super().send_head()
        match = re.fullmatch(r"bytes=(\d*)-(\d*)", header)
        size = path.stat().st_size
        if not match or not any(match.groups()):
            self.send_error(416)
            return None
        a, b = match.groups()
        start = int(a) if a else max(0, size - int(b))
        end = min(size - 1, int(b)) if b and a else size - 1
        if start > end or start >= size:
            self.send_error(416)
            return None
        stream = path.open("rb")
        stream.seek(start)
        self.remaining = end - start + 1
        self.send_response(206)
        self.send_header("Content-Type", self.guess_type(str(path)))
        self.send_header("Content-Length", str(self.remaining))
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
        self.end_headers()
        return stream

    def copyfile(self, source, outputfile):
        try:
            if self.remaining is None:
                return super().copyfile(source, outputfile)
            while self.remaining > 0:
                chunk = source.read(min(self.remaining, 256 * 1024))
                if not chunk:
                    break
                outputfile.write(chunk)
                self.remaining -= len(chunk)
        except (BrokenPipeError, ConnectionResetError):
            pass  # Browsers cancel buffered audio requests when seeking or changing tracks.


def refresh():
    template = Path(__file__).with_name("viewer.html").read_text(encoding="utf-8")
    items = []
    def order(path):
        source = json.loads(path.read_text(encoding="utf-8"))["source"]
        has_title = (RESULTS.parent / "data/rock" / Path(source).with_suffix(".info.json").name).exists()
        return (not has_title, path.parent.name)
    for path in sorted(RESULTS.glob("*/result.json"), key=order):
        result = json.loads(path.read_text(encoding="utf-8"))
        title = result.get("title", result["source"])
        info_path = RESULTS.parent / "data/rock" / Path(result["source"]).with_suffix(".info.json").name
        if info_path.exists():
            info = json.loads(info_path.read_text(encoding="utf-8"))
            title = f'{info.get("artist") or info.get("channel", "")} · {info.get("track") or info.get("title", title)}'.strip(" ·")
            result["title"] = title
        (path.parent / "index.html").write_text(template.replace("/*RESULT_JSON*/", json.dumps(result, ensure_ascii=False).replace("<", "\\u003c")), encoding="utf-8")
        href = quote(path.parent.name) + "/index.html"
        mode = "Automática" if result["range_source"] == "automatic_detection" else "Tramo manual de validación"
        items.append(f'<tr><td><a href="{href}">{html.escape(title)}</a></td><td>{mode}</td><td>{result["duration_ms"]/1000:.1f} s</td><td>{len(result["detected_regions"])}</td><td>{len(result["notes"])}</td></tr>')
    content = '<!doctype html><html lang="es"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Solos y tablaturas · Mis Acordes</title><style>body{max-width:1200px;margin:32px auto;padding:0 20px;font:17px/1.55 "Segoe UI",sans-serif;color:#172737;background:#f6f4ed}h1{font-size:28px}table{border-collapse:collapse;width:100%;background:white}td,th{padding:10px;text-align:left;border-bottom:1px solid #c7d1dc}a{color:#0757a6}small{color:#526372}</style><h1>Solos y tablaturas · Prototipo local</h1><p>Grabaciones reales, resultados experimentales. Abre una canción para escuchar, seguir las notas y corregir su posición o sus tiempos.</p><p><small>Los resultados con tramo manual evalúan la transcripción por separado. Los candidatos del detector permanecen visibles en azul. Las otras canciones usan detección automática; algunas son controles sin notas generadas.</small></p><table><thead><tr><th>Grabación</th><th>Tramo elegido</th><th>Duración</th><th>Candidatos</th><th>Notas</th></tr></thead><tbody>' + ''.join(items) + '</tbody></table><p>Las correcciones se descargan en JSON. El audio y los modelos permanecen en este equipo.</p></html>'
    RESULTS.mkdir(parents=True, exist_ok=True)
    (RESULTS / "index.html").write_text(content, encoding="utf-8")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8793)
    parser.add_argument("--refresh-only", action="store_true")
    args = parser.parse_args()
    refresh()
    if not args.refresh_only:
        print(f"Prototipo: http://127.0.0.1:{args.port}/", flush=True)
        ThreadingHTTPServer(("127.0.0.1", args.port), partial(AudioHandler, directory=str(RESULTS))).serve_forever()
