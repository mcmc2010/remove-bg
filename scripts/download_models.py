#!/usr/bin/env python3
"""Download the ONNX models used by the Node backend into server/models.

Only the Python standard library is used, so no virtualenv is required.

Usage:
    python3 scripts/download_models.py
    python3 scripts/download_models.py --force
    python3 scripts/download_models.py --model Xenova/modnet
    HF_ENDPOINT=https://hf-mirror.com python3 scripts/download_models.py
"""

import argparse
import os
import ssl
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_DEST = ROOT / "server" / "models"
DEFAULT_ENDPOINT = "https://huggingface.co"
USER_AGENT = "remove-bg-model-downloader/1.0"

# Files required by transformers.js to load each model from a local directory.
# The Node backend reads these from `server/models` by default.
MODELS = {
    "briaai/RMBG-1.4": (
        "config.json",
        "preprocessor_config.json",
        "onnx/model.onnx",
        "onnx/model_quantized.onnx",
    ),
    "Xenova/modnet": (
        "config.json",
        "preprocessor_config.json",
        "onnx/model.onnx",
    ),
}

# Optional high-quality model. It is large and only runs on WebGPU, so it is
# not downloaded by default. Use --model briaai/RMBG-2.0 to fetch it.
OPTIONAL_MODELS = {
    "briaai/RMBG-2.0": (
        "config.json",
        "preprocessor_config.json",
        "onnx/model_fp16.onnx",
    ),
}

ALL_MODELS = {**MODELS, **OPTIONAL_MODELS}


def configure_ssl() -> None:
    """Use the system CA bundle on macOS python.org builds, which ship without one."""
    if os.environ.get("SSL_CERT_FILE"):
        return
    default_paths = ssl.get_default_verify_paths()
    if default_paths.cafile and Path(default_paths.cafile).exists():
        return
    for candidate in (
        "/etc/ssl/cert.pem",
        "/opt/homebrew/etc/ca-certificates/cert.pem",
        "/usr/local/etc/ca-certificates/cert.pem",
    ):
        if Path(candidate).exists():
            os.environ["SSL_CERT_FILE"] = candidate
            return


def human_size(num_bytes: float) -> str:
    for unit in ("B", "KB", "MB", "GB"):
        if num_bytes < 1024 or unit == "GB":
            return f"{num_bytes:.1f} {unit}" if unit != "B" else f"{int(num_bytes)} B"
        num_bytes /= 1024
    return f"{num_bytes:.1f} GB"


def show_progress(label: str, done: int, total: int | None) -> None:
    if total:
        percent = int(done * 100 / total)
        line = f"\r  {label}: {percent:3d}%  {human_size(done)} / {human_size(total)}"
    else:
        line = f"\r  {label}: {human_size(done)}"
    sys.stdout.write(line)
    sys.stdout.flush()


def download(
    url: str,
    dest: Path,
    token: str | None = None,
    force: bool = False,
    retries: int = 3,
) -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)

    if dest.exists() and dest.stat().st_size > 0 and not force:
        print(f"  skip  {dest.name} ({human_size(dest.stat().st_size)})")
        return

    part = dest.with_suffix(dest.suffix + ".part")
    attempt = 0

    while attempt < retries:
        attempt += 1
        try:
            offset = part.stat().st_size if part.exists() else 0
            headers = {"User-Agent": USER_AGENT}
            if token:
                headers["Authorization"] = f"Bearer {token}"
            if offset:
                headers["Range"] = f"bytes={offset}-"

            request = urllib.request.Request(url, headers=headers)
            with urllib.request.urlopen(request, timeout=60) as response:
                status = response.status

                if status == 206:
                    content_range = response.headers.get("Content-Range", "")
                    total = int(content_range.rsplit("/", 1)[-1]) if "/" in content_range else None
                    mode = "ab"
                    done = offset
                else:
                    # The server ignored the Range header; start over.
                    offset = 0
                    total = int(response.headers["Content-Length"]) if response.headers.get("Content-Length") else None
                    mode = "wb"
                    done = 0

                show_progress(dest.name, done, total)
                with open(part, mode) as output:
                    while True:
                        chunk = response.read(1024 * 1024)
                        if not chunk:
                            break
                        output.write(chunk)
                        done += len(chunk)
                        show_progress(dest.name, done, total)
                sys.stdout.write("\n")

                if total is not None and done != total:
                    raise IOError(f"incomplete download ({done} of {total} bytes)")

            os.replace(part, dest)
            return
        except urllib.error.HTTPError as error:
            if error.code == 416 and part.exists():
                # The partial file is not a valid range (e.g. the remote file changed).
                part.unlink()
            if attempt >= retries:
                raise
        except (urllib.error.URLError, TimeoutError, OSError) as error:
            sys.stdout.write("\n")
            if attempt >= retries:
                raise
            wait = attempt * 2
            print(f"  retry {attempt}/{retries - 1} in {wait}s: {error}")
            time.sleep(wait)


def main() -> int:
    parser = argparse.ArgumentParser(description="Download the app's local ONNX models.")
    parser.add_argument("--dest", type=Path, default=DEFAULT_DEST, help=f"target directory (default: {DEFAULT_DEST})")
    parser.add_argument(
        "--endpoint",
        default=os.environ.get("HF_ENDPOINT", DEFAULT_ENDPOINT),
        help="Hugging Face endpoint, e.g. https://hf-mirror.com (default: HF_ENDPOINT or huggingface.co)",
    )
    parser.add_argument("--token", default=os.environ.get("HF_TOKEN"), help="optional Hugging Face token (default: HF_TOKEN)")
    parser.add_argument("--force", action="store_true", help="download even if the file already exists")
    parser.add_argument("--model", action="append", metavar="REPO", help="only download this model (repeatable, e.g. briaai/RMBG-2.0)")
    parser.add_argument("--dry-run", action="store_true", help="print what would be downloaded")
    args = parser.parse_args()
    configure_ssl()

    endpoint = args.endpoint.rstrip("/")
    selected = MODELS
    if args.model:
        unknown = sorted(set(args.model) - set(ALL_MODELS))
        if unknown:
            parser.error(f"unknown model(s): {', '.join(unknown)}")
        selected = {repo: files for repo, files in ALL_MODELS.items() if repo in args.model}

    failed = []
    for repo, files in selected.items():
        print(f"\n{repo}")
        for relative_path in files:
            url = f"{endpoint}/{repo}/resolve/main/{relative_path}"
            dest = args.dest / repo / relative_path
            if args.dry_run:
                print(f"  {url}\n    -> {dest}")
                continue
            try:
                download(url, dest, token=args.token, force=args.force)
            except KeyboardInterrupt:
                print("\nInterrupted; run again to resume the .part file.")
                return 130
            except Exception as error:  # noqa: BLE001 - report and continue with other files
                print(f"  FAIL  {relative_path}: {error}")
                failed.append(relative_path)

    if failed:
        print(f"\n{len(failed)} file(s) failed.")
        return 1

    print("\nDone." if not args.dry_run else "\nDry run complete.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
