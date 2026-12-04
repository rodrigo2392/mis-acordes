"""Explicit online preparation for the throwaway solo/tab experiment.

Models and research audio stay in .local, never in the public application.
Run with the prototype Python environment; inference is a separate offline command.
"""
import argparse
from concurrent.futures import ThreadPoolExecutor
import hashlib
import io
import json
from pathlib import Path
import shutil
import urllib.request
import zipfile

ROOT = Path(__file__).resolve().parents[2]
LOCAL = ROOT / ".local/solo-prototype"
ASSETS = [
    ("models/solo.ckpt", "https://huggingface.co/LongshenOu/guitar-solo-segment-cls-mjn/resolve/9835a7a539d758e3d5832882fd50726218aba9cb/segment_guitar_cls_mjn.ckpt", "sha256", "e38ea669afe63917d20fa778f81a95634ce6eb72aec80cba1129783948dccfd1"),
    ("models/mert-config.json", "https://huggingface.co/m-a-p/MERT-v1-95M/resolve/12af15fef9d0ac838c3f475bfbbf26d2060dd4f5/config.json", None, None),
    ("models/guitar.safetensors", "https://huggingface.co/adefossez/HTDemucs-6s/resolve/3c5ee475be622df764938de97e4281a7b07ffa58/5c90dfd2.safetensors", "sha256", "d2a1745f0744721f6b8ca5bf469b67c651ea5ed1b52998cab033b2158609d411"),
]
DATA = [
    ("data/MedleyDB_Sample.tar.gz", "https://zenodo.org/api/records/1438309/files/MedleyDB_Sample.tar.gz/content", "md5", "dbb5b4ff5122233915d04cab4486ead1"),
    ("data/annotation.zip", "https://zenodo.org/records/3371780/files/annotation.zip?download=1", "md5", "b39b78e63d3446f2e54ddb7a54df9b10"),
]


class RemoteZip(io.RawIOBase):
    """Read only selected research recordings using verified HTTP byte ranges."""
    def __init__(self, url, size):
        self.url, self.size, self.position = url, size, 0

    def seekable(self):
        return True

    def seek(self, offset, whence=0):
        self.position = offset + (self.position if whence == 1 else self.size if whence == 2 else 0)
        return self.position

    def tell(self):
        return self.position

    def read(self, count=-1):
        count = min(self.size - self.position, count if count >= 0 else self.size)
        if count <= 0:
            return b""
        request = urllib.request.Request(self.url, headers={"Range": f"bytes={self.position}-{self.position + count - 1}"})
        with urllib.request.urlopen(request, timeout=60) as response:
            if response.status != 206 or not response.headers.get("Content-Range", "").startswith(f"bytes {self.position}-"):
                raise ValueError("Server did not honor byte range")
            data = response.read(count)
        if len(data) != count:
            raise ValueError("Incomplete HTTP byte range")
        self.position += len(data)
        return data


def guitarset_subset():
    url = "https://zenodo.org/api/records/3371780/files/audio_mono-mic.zip/content"
    with zipfile.ZipFile(RemoteZip(url, 656927981)) as archive:
        # Two styles, different players; solo and comp provide a useful stress comparison.
        chosen = []
        for prefix in ["00_BN1", "01_Rock1", "02_Jazz1"]:
            for style in ["solo", "comp"]:
                matches = [n for n in archive.namelist() if Path(n).name.startswith(prefix) and n.endswith(f"{style}_mic.wav")]
                if matches:
                    chosen.append(matches[0])
        if len(chosen) < 4:
            raise ValueError(f"Unexpected GuitarSet archive: {archive.namelist()[:5]}")
        for name in chosen:
            target = LOCAL / "data/guitarset" / Path(name).name
            target.parent.mkdir(parents=True, exist_ok=True)
            if not target.exists():
                target.write_bytes(archive.read(name))  # zipfile validates member CRC.
            print(f"Ready GuitarSet {target.name}", flush=True)


def ranged_download(url, target, size):
    """Bound each request; Zenodo's full response can stall behind proxies."""
    block = 8 * 1024 * 1024
    def fetch(start):
        reader = RemoteZip(url, size)
        reader.seek(start)
        return start, reader.read(min(block, size - start))
    with target.open("wb") as out:
        out.truncate(size)
        with ThreadPoolExecutor(max_workers=4) as pool:
            for start, data in pool.map(fetch, range(0, size, block)):
                out.seek(start)
                out.write(data)


def digest(path, algorithm="sha256"):
    with Path(path).open("rb") as stream:
        return hashlib.file_digest(stream, algorithm).hexdigest()


def download(asset):
    name, url, algorithm, expected = asset
    target = LOCAL / name
    target.parent.mkdir(parents=True, exist_ok=True)
    if not target.exists() or (expected and digest(target, algorithm) != expected):
        temporary = target.with_suffix(target.suffix + ".partial")
        print(f"Downloading {name}", flush=True)
        if name.endswith("MedleyDB_Sample.tar.gz"):
            ranged_download(url, temporary, 415502011)
        else:
            with urllib.request.urlopen(url, timeout=90) as source, temporary.open("wb") as output:
                shutil.copyfileobj(source, output, 1024 * 1024)
        if expected and digest(temporary, algorithm) != expected:
            raise ValueError(f"Checksum mismatch: {name}")
        temporary.replace(target)
    print(f"Ready {name}: {target.stat().st_size} bytes", flush=True)
    return {"path": name, "url": url, "sha256": digest(target), "bytes": target.stat().st_size}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--data", action="store_true", help="Also download public research recordings")
    args = parser.parse_args()
    with ThreadPoolExecutor(max_workers=4) as pool:
        assets = list(pool.map(download, ASSETS + (DATA if args.data else [])))
    import torch
    from collections import OrderedDict
    from safetensors.torch import save_file
    # Map the checkpoint's config container to a built-in inert mapping. No arbitrary
    # pickle objects or remote Python code are executed, and optimizer state is discarded.
    converted = LOCAL / "models/solo.safetensors"
    if not converted.exists():
        with torch.serialization.safe_globals([(OrderedDict, "mlconfig.config.Config")]):
            checkpoint = torch.load(LOCAL / "models/solo.ckpt", map_location="cpu", weights_only=True)
        save_file({k.removeprefix("model."): v.contiguous() for k, v in checkpoint["state_dict"].items()}, converted)
    assets.append({"path": "models/solo.safetensors", "sha256": digest(converted), "source": "weights_only conversion of verified upstream checkpoint"})
    # The official wheel contains the small ONNX model; no TensorFlow is installed.
    import importlib.util
    package = Path(importlib.util.find_spec("basic_pitch").origin).parent
    onnx = package / "saved_models/icassp_2022/nmp.onnx"
    if not onnx.is_file():
        raise FileNotFoundError(onnx)
    shutil.copyfile(onnx, LOCAL / "models/basic-pitch.onnx")
    assets.append({"path": "models/basic-pitch.onnx", "sha256": digest(onnx), "source": "basic-pitch==0.4.0 official wheel"})
    if args.data:
        guitarset_subset()
    (LOCAL / "manifest.json").write_text(json.dumps({"schema_version": 1, "assets": assets,
        "notice": "Local research only. No audio or model weights are redistributed. Code and weight licenses are separate."}, indent=2), encoding="utf-8")
