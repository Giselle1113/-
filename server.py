from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse, unquote
import json
import base64
import math
import re
import threading
import uuid
import hashlib
import time

ROOT = Path(__file__).resolve().parent
DATA_FILE = ROOT / "markers.json"
BOUNTY_FILE = ROOT / "bounties.json"
LOCK = threading.Lock()
PORT = 8765
REQUIRED = ("itemName", "category", "dropAt", "foundAt", "photoUrl")


def read_rows():
    if not DATA_FILE.exists():
        return []
    try:
        data = json.loads(DATA_FILE.read_text(encoding="utf-8"))
        return data if isinstance(data, list) else []
    except (OSError, json.JSONDecodeError):
        return []


def write_rows(rows):
    temp = DATA_FILE.with_suffix(".tmp")
    temp.write_text(json.dumps(rows, ensure_ascii=False, indent=2), encoding="utf-8")
    temp.replace(DATA_FILE)


def read_bounties():
    if not BOUNTY_FILE.exists():
        return []
    try:
        data = json.loads(BOUNTY_FILE.read_text(encoding="utf-8"))
        return data if isinstance(data, list) else []
    except (OSError, json.JSONDecodeError):
        return []


def write_bounties(rows):
    temp = BOUNTY_FILE.with_suffix(".tmp")
    temp.write_text(json.dumps(rows, ensure_ascii=False, indent=2), encoding="utf-8")
    temp.replace(BOUNTY_FILE)


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(ROOT), **kwargs)

    def end_headers(self):
        self.send_header("Cache-Control", "no-store, no-cache, must-revalidate")
        super().end_headers()

    def send_json(self, status, payload):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def read_json(self):
        size = int(self.headers.get("Content-Length", "0"))
        if size < 1 or size > 5_500_000:
            raise ValueError("invalid request size")
        value = json.loads(self.rfile.read(size).decode("utf-8"))
        if not isinstance(value, dict):
            raise ValueError("JSON object required")
        return value

    def do_GET(self):
        path = urlparse(self.path).path
        if path == "/api/markers":
            token = self.headers.get("X-Owner-Token", "")
            with LOCK:
                rows = read_rows()
                # Only tell this browser which records it can manage. Never send
                # the private owner credential back to other browsers.
                visible = []
                for item in rows:
                    row = {key: value for key, value in item.items() if key not in ("ownerId", "ownerTokenHash")}
                    owner_hash = item.get("ownerTokenHash")
                    if owner_hash:
                        row["canEdit"] = bool(token) and hashlib.sha256(token.encode()).hexdigest() == owner_hash
                    else:
                        # Backward compatibility for markers created by the older version.
                        row["canEdit"] = bool(token) and token == item.get("ownerId")
                    visible.append(row)
            return self.send_json(200, visible)
        if path == "/api/bounties":
            token = self.headers.get("X-Owner-Token", "")
            with LOCK:
                rows = read_bounties()
                visible = []
                for item in rows:
                    row = {key: value for key, value in item.items() if key != "ownerTokenHash"}
                    row["canEdit"] = bool(token) and hashlib.sha256(token.encode()).hexdigest() == item.get("ownerTokenHash")
                    visible.append(row)
            return self.send_json(200, visible)
        if path.lower().endswith((".py", ".ps1", ".txt", ".json", ".tmp")):
            return self.send_error(404)
        return super().do_GET()

    def do_POST(self):
        path = urlparse(self.path).path
        if path == "/api/photos":
            try:
                value = self.read_json()
                data_url = str(value.get("dataUrl", ""))
                match = re.fullmatch(r"data:(image/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)", data_url)
                if not match:
                    return self.send_json(400, {"error": "请选择 JPG、PNG 或 WebP 图片"})
                mime, encoded = match.groups()
                image = base64.b64decode(encoded, validate=True)
                if not image or len(image) > 4_000_000:
                    return self.send_json(413, {"error": "图片压缩后仍过大，请选择较小的照片"})
                extension = {"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp"}[mime]
                uploads = ROOT / "uploads"
                uploads.mkdir(exist_ok=True)
                filename = f"{uuid.uuid4().hex}.{extension}"
                (uploads / filename).write_bytes(image)
                return self.send_json(201, {"photoUrl": f"/uploads/{filename}"})
            except (ValueError, KeyError, json.JSONDecodeError):
                return self.send_json(400, {"error": "图片上传失败，请重新选择"})
        if path == "/api/bounties":
            try:
                value = self.read_json()
                required = ("itemName", "category", "lostPlace", "contact", "rewardAmount")
                if any(not str(value.get(key, "")).strip() for key in required):
                    return self.send_json(400, {"error": "请填写物品名称、类别、可能丢失地点、联系方式和悬赏金额"})
                owner = self.headers.get("X-Owner-Token", "")
                if not owner:
                    return self.send_json(400, {"error": "无法识别发布设备，请刷新后重试"})
                reward = str(value.get("rewardAmount", "")).strip()
                photo_url = str(value.get("photoUrl", "")).strip()
                if photo_url and not photo_url.startswith("/uploads/"):
                    return self.send_json(400, {"error": "悬赏照片地址不正确"})
                amount = float(reward)
                if not math.isfinite(amount) or amount < 0:
                    return self.send_json(400, {"error": "悬赏金额格式不正确"})
                reward = f"{amount:g}"
                has_x, has_y = "x" in value, "y" in value
                if has_x != has_y:
                    return self.send_json(400, {"error": "地图位置不完整"})
                coordinates = {}
                if has_x:
                    x, y = float(value["x"]), float(value["y"])
                    if not (math.isfinite(x) and math.isfinite(y)):
                        return self.send_json(400, {"error": "地图位置不正确"})
                    coordinates = {"x": x, "y": y}
                row = {
                    "itemName": str(value["itemName"]).strip(),
                    "category": str(value["category"]).strip(),
                    "lostFrom": str(value.get("lostFrom", "")).strip(),
                    "lostTo": str(value.get("lostTo", "")).strip(),
                }
                row.update({
                    "id": uuid.uuid4().hex,
                    "lostPlace": str(value["lostPlace"]).strip(),
                    "description": str(value.get("description", "")).strip(),
                    "contact": str(value["contact"]).strip(),
                    "rewardAmount": reward,
                    "photoUrl": photo_url,
                    "publishedAt": time.time(),
                    "ownerTokenHash": hashlib.sha256(owner.encode()).hexdigest(),
                })
                row.update(coordinates)
                with LOCK:
                    rows = read_bounties()
                    rows.append(row)
                    write_bounties(rows)
                row["canEdit"] = True
                return self.send_json(201, row)
            except (ValueError, KeyError, json.JSONDecodeError):
                return self.send_json(400, {"error": "悬赏信息格式不正确"})
        if path != "/api/markers":
            return self.send_error(404)
        try:
            value = self.read_json()
            if any(not str(value.get(key, "")).strip() for key in REQUIRED):
                return self.send_json(400, {"error": "请填写全部必填信息"})
            x, y = float(value["x"]), float(value["y"])
            owner = self.headers.get("X-Owner-Token", "")
            if not (math.isfinite(x) and math.isfinite(y) and owner):
                raise ValueError("invalid marker position or owner")
            row = {key: str(value[key]).strip() for key in REQUIRED}
            if not row["photoUrl"].startswith("/uploads/"):
                return self.send_json(400, {"error": "请先上传物品照片"})
            row["contact"] = str(value.get("contact", "")).strip()
            row.update({"id": uuid.uuid4().hex, "ownerTokenHash": hashlib.sha256(owner.encode()).hexdigest(), "x": x, "y": y})
            with LOCK:
                rows = read_rows()
                rows.append(row)
                write_rows(rows)
            return self.send_json(201, row)
        except (ValueError, KeyError, json.JSONDecodeError):
            return self.send_json(400, {"error": "提交的信息格式不正确"})

    def do_PUT(self):
        path = urlparse(self.path).path
        if path.startswith("/api/bounties/"):
            bounty_id = unquote(path.removeprefix("/api/bounties/"))
            try:
                value = self.read_json()
                required = ("itemName", "category", "lostPlace", "contact", "rewardAmount")
                if any(not str(value.get(key, "")).strip() for key in required):
                    return self.send_json(400, {"error": "请填写物品名称、类别、可能丢失地点、联系方式和悬赏金额"})
                reward = float(str(value["rewardAmount"]).strip())
                if not math.isfinite(reward) or reward < 0:
                    return self.send_json(400, {"error": "悬赏金额格式不正确"})
                photo_url = str(value.get("photoUrl", "")).strip()
                if photo_url and not photo_url.startswith("/uploads/"):
                    return self.send_json(400, {"error": "悬赏照片地址不正确"})
                has_x, has_y = "x" in value, "y" in value
                if has_x != has_y:
                    return self.send_json(400, {"error": "地图位置不完整"})
                coordinates = {}
                if has_x:
                    x, y = float(value["x"]), float(value["y"])
                    if not (math.isfinite(x) and math.isfinite(y)):
                        return self.send_json(400, {"error": "地图位置不正确"})
                    coordinates = {"x": x, "y": y}
                with LOCK:
                    rows = read_bounties()
                    row = next((item for item in rows if item.get("id") == bounty_id), None)
                    if row is None:
                        return self.send_json(404, {"error": "悬赏信息不存在"})
                    token = self.headers.get("X-Owner-Token", "")
                    expected = row.get("ownerTokenHash", "")
                    if not token or hashlib.sha256(token.encode()).hexdigest() != expected:
                        return self.send_json(403, {"error": "只有发布者可以修改此悬赏"})
                    for key in ("itemName", "category", "lostPlace", "contact"):
                        row[key] = str(value[key]).strip()
                    row["lostFrom"] = str(value.get("lostFrom", "")).strip()
                    row["lostTo"] = str(value.get("lostTo", "")).strip()
                    row["description"] = str(value.get("description", "")).strip()
                    row["rewardAmount"] = f"{reward:g}"
                    if photo_url:
                        row["photoUrl"] = photo_url
                    row.update(coordinates)
                    write_bounties(rows)
                row["canEdit"] = True
                return self.send_json(200, row)
            except (ValueError, KeyError, json.JSONDecodeError):
                return self.send_json(400, {"error": "悬赏信息格式不正确"})
        marker_id = unquote(urlparse(self.path).path.removeprefix("/api/markers/"))
        if not marker_id or marker_id == urlparse(self.path).path:
            return self.send_error(404)
        try:
            value = self.read_json()
            position_update = "x" in value or "y" in value
            if position_update:
                x, y = float(value["x"]), float(value["y"])
                if not (math.isfinite(x) and math.isfinite(y)):
                    raise ValueError("invalid coordinates")
            content_update = any(key in value for key in (*REQUIRED, "contact"))
            if content_update:
                if any(not str(value.get(key, "")).strip() for key in REQUIRED):
                    return self.send_json(400, {"error": "请填写全部必填信息"})
                if not str(value["photoUrl"]).startswith("/uploads/"):
                    return self.send_json(400, {"error": "物品照片信息无效"})
            if not position_update and not content_update:
                return self.send_json(400, {"error": "没有可保存的修改"})
            with LOCK:
                rows = read_rows()
                row = next((item for item in rows if item.get("id") == marker_id), None)
                if row is None:
                    return self.send_json(404, {"error": "标记不存在"})
                token = self.headers.get("X-Owner-Token", "")
                expected = row.get("ownerTokenHash")
                authorized = bool(token) and (hashlib.sha256(token.encode()).hexdigest() == expected if expected else token == row.get("ownerId"))
                if not authorized:
                    return self.send_json(403, {"error": "只有发布者可以修改此标记"})
                if position_update:
                    row.update({"x": x, "y": y})
                if content_update:
                    for key in REQUIRED:
                        row[key] = str(value[key]).strip()
                    row["contact"] = str(value.get("contact", "")).strip()
                if not expected:
                    row["ownerTokenHash"] = hashlib.sha256(token.encode()).hexdigest()
                    row.pop("ownerId", None)
                write_rows(rows)
            return self.send_json(200, row)
        except (ValueError, KeyError, json.JSONDecodeError):
            return self.send_json(400, {"error": "提交的信息格式不正确"})

    def do_DELETE(self):
        path = urlparse(self.path).path
        if path.startswith("/api/bounties/"):
            bounty_id = unquote(path.removeprefix("/api/bounties/"))
            try:
                self.read_json()
                with LOCK:
                    rows = read_bounties()
                    row = next((item for item in rows if item.get("id") == bounty_id), None)
                    if row is None:
                        return self.send_json(404, {"error": "悬赏信息不存在"})
                    token = self.headers.get("X-Owner-Token", "")
                    expected = row.get("ownerTokenHash", "")
                    if not token or hashlib.sha256(token.encode()).hexdigest() != expected:
                        return self.send_json(403, {"error": "只有发布者可以删除此悬赏"})
                    write_bounties([item for item in rows if item.get("id") != bounty_id])
                return self.send_json(200, {"ok": True})
            except (ValueError, json.JSONDecodeError):
                return self.send_json(400, {"error": "请求格式不正确"})
        marker_id = unquote(urlparse(self.path).path.removeprefix("/api/markers/"))
        if not marker_id or marker_id == urlparse(self.path).path:
            return self.send_error(404)
        try:
            value = self.read_json()
            with LOCK:
                rows = read_rows()
                row = next((item for item in rows if item.get("id") == marker_id), None)
                if row is None:
                    return self.send_json(404, {"error": "标记不存在"})
                token = self.headers.get("X-Owner-Token", "")
                expected = row.get("ownerTokenHash")
                authorized = bool(token) and (hashlib.sha256(token.encode()).hexdigest() == expected if expected else token == row.get("ownerId"))
                if not authorized:
                    return self.send_json(403, {"error": "只有发布者可以删除此标记"})
                write_rows([item for item in rows if item.get("id") != marker_id])
            return self.send_json(200, {"ok": True})
        except (ValueError, json.JSONDecodeError):
            return self.send_json(400, {"error": "请求格式不正确"})

    def list_directory(self, path):
        return self.send_error(404)

    def log_message(self, fmt, *args):
        pass


if __name__ == "__main__":
    print(f"Shared lost-and-found server listening on 0.0.0.0:{PORT}", flush=True)
    ThreadingHTTPServer(("0.0.0.0", PORT), Handler).serve_forever()
