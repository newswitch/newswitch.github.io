"""Offline teaching contracts only. No HTTP, credentials, queue or server."""

import base64
from datetime import datetime
import hashlib
import hmac
import json
import unicodedata


def _text(value):
    if not isinstance(value, str) or len(value) > 4096:
        raise ValueError("expected bounded string")
    return value


def _string_map(value):
    if not isinstance(value, dict) or len(value) > 100:
        raise ValueError("expected bounded string map")
    for key, item in value.items():
        _text(key)
        _text(item)
    return dict(value)


def normalize(payload):
    """Validate the documented subset; unknown additive fields are ignored."""
    if not isinstance(payload, dict) or payload.get("version") != "4":
        raise ValueError("expected Alertmanager webhook v4")
    receiver = _text(payload.get("receiver"))
    group = _text(payload.get("groupKey"))
    if not receiver or not group:
        raise ValueError("missing receiver or groupKey")
    truncated = payload.get("truncatedAlerts", 0)
    if type(truncated) is not int or truncated < 0:
        raise ValueError("invalid truncated count")
    alerts = payload.get("alerts")
    if not isinstance(alerts, list) or not 1 <= len(alerts) <= 100:
        raise ValueError("expected 1..100 included alerts")
    rows = []
    for alert in alerts:
        if not isinstance(alert, dict) or alert.get("status") not in ("firing", "resolved"):
            raise ValueError("invalid alert status")
        start = _text(alert.get("startsAt"))
        parsed = datetime.fromisoformat(start.replace("Z", "+00:00"))
        if parsed.tzinfo is None:
            raise ValueError("start requires timezone")
        fingerprint = _text(alert.get("fingerprint"))
        if not fingerprint:
            raise ValueError("fingerprint required")
        rows.append({"status": alert["status"], "startsAt": start,
                     "fingerprint": fingerprint,
                     "labels": _string_map(alert.get("labels")),
                     "annotations": _string_map(alert.get("annotations", {}))})
    computed = "firing" if any(a["status"] == "firing" for a in rows) else "resolved"
    # Top-level state may also describe alerts omitted by truncation.
    status = payload.get("status")
    if status not in ("firing", "resolved"):
        raise ValueError("invalid group status")
    if (computed == "firing" and status != "firing") or (truncated == 0 and status != computed):
        raise ValueError("inconsistent group state")
    return {"receiver": receiver, "groupKey": group, "status": status,
            "truncatedAlerts": truncated, "alerts": rows}


def snapshot_key(payload):
    """Short-lived retry candidate, NOT a permanent incident/idempotency key."""
    event = normalize(payload)
    identities = sorted((a["fingerprint"], a["startsAt"], a["status"]) for a in event["alerts"])
    value = [event["receiver"], event["groupKey"], event["status"],
             event["truncatedAlerts"], identities]
    return hashlib.sha256(json.dumps(value, ensure_ascii=False, separators=(",", ":"))
                          .encode("utf-8")).hexdigest()


def _safe_line(text):
    # Plain text only; don't turn payload-controlled fields into mentions.
    return "".join(" " if unicodedata.category(c).startswith("C") else c
                   for c in text).replace("@", "＠")


def render_text(payload, max_bytes=1024):
    if type(max_bytes) is not int or max_bytes < 128:
        raise ValueError("budget must be at least 128 UTF-8 bytes")
    event = normalize(payload)
    firing = sum(a["status"] == "firing" for a in event["alerts"])
    resolved = len(event["alerts"]) - firing
    lines = [f'group={event["status"]} firing={firing} resolved={resolved} '
             f'truncated={event["truncatedAlerts"]}']
    for alert in event["alerts"]:
        labels = alert["labels"]
        summary = alert["annotations"].get("summary", "")
        lines.append(_safe_line(
            f'[{alert["status"]}] {labels.get("alertname", "unknown")} '
            f'service={labels.get("service", "unknown")} '
            f'instance={labels.get("instance", "unknown")} {summary}').strip())
    value = "\n".join(lines)
    encoded = value.encode("utf-8")
    if len(encoded) <= max_bytes:
        return value
    suffix = "\n[文本已截断]"
    prefix = encoded[:max_bytes - len(suffix.encode("utf-8"))].decode("utf-8", errors="ignore")
    return prefix + suffix


def robot_payload(platform, payload, max_bytes=1024):
    text = render_text(payload, max_bytes)
    result = {"msgtype": "text", "text": {"content": text}}
    if platform == "dingtalk":
        result["at"] = {"isAtAll": False}
    elif platform != "wecom":
        raise ValueError("unsupported platform")
    return result


def dingtalk_signature(timestamp_ms, secret):
    """Return raw Base64. HTTP caller must URL-encode exactly once."""
    if type(timestamp_ms) is not int or timestamp_ms <= 0 or not isinstance(secret, str) or not secret:
        raise ValueError("positive millisecond timestamp and secret required")
    message = f"{timestamp_ms}\n{secret}".encode("utf-8")
    digest = hmac.new(secret.encode("utf-8"), message, hashlib.sha256).digest()
    return base64.b64encode(digest).decode("ascii")


def classify_response(http_status, body, retryable_codes=()):
    """No sending/retrying here. Configure verified platform-specific codes separately."""
    if http_status is None:
        return "unknown"
    if type(http_status) is not int or not 100 <= http_status <= 599:
        raise ValueError("invalid HTTP status")
    if http_status == 429 or 500 <= http_status <= 599:
        return "retry"
    if not 200 <= http_status <= 299:
        return "reject"
    if not isinstance(body, dict) or type(body.get("errcode")) is not int:
        return "unknown"
    if body["errcode"] == 0:
        return "accepted"
    return "retry" if body["errcode"] in retryable_codes else "reject"
