"""Export a board without opening a window: a PNG still, a PNG sequence, or an MP4 loop.

  python3 tools/export_board.py --spec examples/board.json --still out/board.png
  python3 tools/export_board.py --spec examples/board.json --loop out/board.mp4
  python3 tools/export_board.py --spec examples/board.json --frames out/frames

Needs Playwright with its Chromium. --loop also needs ffmpeg. The page loads three.js
from jsDelivr and fonts from Google Fonts, so it needs an internet connection.
"""
import argparse
import base64
import functools
import http.server
import json
import subprocess
import sys
import tempfile
import threading
from pathlib import Path

from playwright.sync_api import Error as PlaywrightError
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent


class QuietHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass


def serve_repo():
    handler = functools.partial(QuietHandler, directory=str(ROOT))
    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server


def save_png(page, path, time_sec, width):
    data_url = page.evaluate("([t, w]) => window.dynamik.renderPng(t, w)", [time_sec, width])
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(base64.b64decode(data_url.split(",", 1)[1]))


def save_frames(page, folder, width):
    info = page.evaluate("() => window.dynamik.loopInfo()")
    for i in range(info["totalFrames"]):
        # The middle of each frame, so rounding never lands on its neighbour
        save_png(page, folder / f"{i + 1:04d}.png", (i + 0.5) / info["fps"], width)
    return info


def encode_mp4(folder, fps, path):
    path.parent.mkdir(parents=True, exist_ok=True)
    subprocess.run(
        ["ffmpeg", "-y", "-loglevel", "error", "-framerate", str(fps), "-i", str(folder / "%04d.png"),
         "-c:v", "libx264", "-crf", "20", "-pix_fmt", "yuv420p", "-movflags", "+faststart", str(path)],
        check=True,
    )


def main():
    p = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    p.add_argument("--spec", type=Path, help="board JSON (default: the board the app opens with)")
    p.add_argument("--still", type=Path, help="write one PNG here")
    p.add_argument("--time", type=float, help="seconds into the loop for --still (default: the spec's elapsed)")
    p.add_argument("--frames", type=Path, help="write one loop as 0001.png, 0002.png, ... in this folder")
    p.add_argument("--loop", type=Path, help="write one loop as an MP4 here")
    p.add_argument("--width", type=int, default=1420, help="pixels, height is width / 1.42 (default: 1420)")
    args = p.parse_args()
    if not (args.still or args.frames or args.loop):
        p.error("give at least one of --still, --frames, --loop")
    if args.loop and (args.width % 2 or round(args.width / 1.42) % 2):
        p.error("--loop needs an even width and height, for example --width 1420 or --width 2840")

    spec = json.loads(args.spec.read_text("utf-8")) if args.spec else {"state": {}}
    server = serve_repo()
    with sync_playwright() as pw:
        browser = pw.chromium.launch(args=["--use-angle=swiftshader", "--enable-unsafe-swiftshader"])
        page = browser.new_page()
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.on("console", lambda m: m.type in ("error", "warning") and "GPU stall" not in m.text
                and print(f"page {m.type}: {m.text}", file=sys.stderr))
        page.goto(f"http://127.0.0.1:{server.server_port}/")
        try:
            page.wait_for_function("() => window.dynamik", timeout=20000)
            page.evaluate("() => window.dynamik.ready")
            page.evaluate("(spec) => window.dynamik.load(spec)", spec)
        except PlaywrightError as e:
            sys.exit("\n".join([e.message, *errors]))
        if not page.evaluate("async () => (await document.fonts.load('900 100px \"Barlow Condensed\"')).length > 0"):
            sys.exit("Web fonts did not load, the type would be wrong. Check the internet connection.")

        if args.still:
            # The page is already playing, so its own position depends on how long loading took
            time_sec = spec["state"].get("elapsed", 0) if args.time is None else args.time
            save_png(page, args.still, time_sec, args.width)
            print(f"still {args.still}")
        if args.frames:
            info = save_frames(page, args.frames, args.width)
            print(f"frames {args.frames} ({info['totalFrames']} at {info['fps']} fps)")
        if args.loop:
            with tempfile.TemporaryDirectory() as tmp:
                folder = args.frames or Path(tmp)
                info = info if args.frames else save_frames(page, folder, args.width)
                encode_mp4(folder, info["fps"], args.loop)
            print(f"loop {args.loop} ({info['totalFrames']} frames at {info['fps']} fps)")
        browser.close()
    server.shutdown()
    if errors:
        sys.exit("page errors: " + "; ".join(errors))


if __name__ == "__main__":
    main()
