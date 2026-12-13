#!/usr/bin/env python3
"""Reclassifies the captures of this directory under the population-key rules discussed in x402 PR #4563
and compares the result with expected.json. Python standard library only, no network.

    python3 check.py

It also checks what ties each capture to the sealed run: the stored object against its SHA-256, the
history line that names it, and the line's RFC 9162 inclusion path up to the run's Merkle root. The
Bitcoin timestamp of the closing line is checked by verify-seal.mjs. check.mjs is the same program in
JavaScript and prints the same text. The rules are written out in README.md.
"""
import base64
import hashlib
import json
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
BASE64 = re.compile(r"[A-Za-z0-9+/]*={0,2}")
URL = re.compile(r"([A-Za-z][A-Za-z0-9+.-]*)://([^/?#]*)([^?#]*)(?:\?([^#]*))?(?:#.*)?", re.S)
UPPER = str.maketrans("ABCDEFGHIJKLMNOPQRSTUVWXYZ", "abcdefghijklmnopqrstuvwxyz")


# ---- reading the document -------------------------------------------------------------------------

def reject_constant(name):
    raise ValueError(name)  # NaN and Infinity are not JSON


def as_object(text):
    try:
        value = json.loads(text, parse_constant=reject_constant)
    except ValueError:
        return None
    return value if isinstance(value, dict) else None


def read_document(stored):
    """The challenge document and where it was read: PAYMENT-REQUIRED first, the body only without it."""
    header, body = stored.get("payment_required"), stored.get("cuerpo")
    if isinstance(header, str) and header and len(header) % 4 == 0 and BASE64.fullmatch(header):
        try:
            raw = base64.b64decode(header)
            doc = as_object(raw.decode("utf-8"))
        except ValueError:
            doc = None
        if doc is not None:
            return doc, "header", raw
    if isinstance(body, str) and body:
        doc = as_object(body)
        if doc is not None:
            return doc, "body", body
    return None, "none", None


def version_of(doc):
    v = doc.get("x402Version")
    return int(v) if isinstance(v, (int, float)) and not isinstance(v, bool) and v in (1, 2) else None


def named_url(doc):
    """The URL the challenge names, or the reason it names none."""
    version = version_of(doc)
    if version is None:
        return None, "no_version"
    if version == 2:
        resource = doc.get("resource")
        if isinstance(resource, dict) and isinstance(resource.get("url"), str) and resource["url"]:
            return resource["url"], None
        return None, "v2_no_resource_url"
    accepts = doc.get("accepts")
    for option in accepts if isinstance(accepts, list) else []:
        if isinstance(option, dict) and isinstance(option.get("resource"), str) and option["resource"]:
            return option["resource"], None
    return None, "v1_no_accepts_resource"


# ---- comparing the two URLs -----------------------------------------------------------------------

def split_url(url):
    """(scheme, host, path, query) with the only normalizations of the method, or None."""
    m = URL.fullmatch(url)
    if not m:
        return None
    scheme, host = m.group(1).translate(UPPER), m.group(2).translate(UPPER)
    if scheme not in ("http", "https") or "@" in host:
        return None
    if scheme == "https" and host.endswith(":443"):
        host = host[:-4]
    if scheme == "http" and host.endswith(":80"):
        host = host[:-3]
    if not host:
        return None
    path = m.group(3)
    if path.endswith("/"):
        path = path[:-1]
    return scheme, host, path, m.group(4) or ""


def resolve(named, request):
    """A value starting with one slash is relative to the origin that answered, which is the one requested."""
    if named.startswith("/") and not named.startswith("//"):
        return split_url(request[0] + "://" + request[1] + named)
    return split_url(named)


def compare(request_url, named):
    request = split_url(request_url)
    if request is None:
        return "not_measured", "request_url_unreadable"
    target = resolve(named, request)
    if target is None:
        return "not_measured", "named_url_unreadable"
    if target[1] != request[1]:
        return "other_host", None
    if target[2] != request[2]:
        return "other_path", None
    if target[0] != request[0]:
        return "other_scheme", None
    if request[3] and target[3] != request[3]:
        return "other_query", None  # the query counts only when the listed endpoint declares one
    return "identical", None


def classify(request_url, stored):
    doc, source, raw = read_document(stored)
    out = {"source": source, "x402_version": None, "named_url": None, "doc": doc, "raw": raw}
    if doc is None:
        return {**out, "comparison": "not_measured", "reason": "no_document"}
    out["x402_version"] = version_of(doc)
    named, why = named_url(doc)
    if named is None:
        return {**out, "comparison": "not_measured", "reason": why}
    comparison, reason = compare(request_url, named)
    return {**out, "named_url": named, "comparison": comparison, "reason": reason}


# ---- the document witness -------------------------------------------------------------------------

def without_url(doc):
    """The document with the member that names the URL left out."""
    out = dict(doc)
    if isinstance(out.get("resource"), dict):
        out["resource"] = {k: v for k, v in out["resource"].items() if k != "url"}
    if version_of(doc) == 1 and isinstance(out.get("accepts"), list):
        out["accepts"] = [{k: v for k, v in o.items() if k != "resource"} if isinstance(o, dict) else o for o in out["accepts"]]
    return out


def same_json(a, b):
    """Same JSON value: same members in the same order, numbers by value (as IEEE doubles, like check.mjs)."""
    if isinstance(a, bool) or isinstance(b, bool) or a is None or b is None:
        return a is b
    if isinstance(a, (int, float)) and isinstance(b, (int, float)):
        try:
            return float(a) == float(b)
        except OverflowError:
            return a == b
    if isinstance(a, str) and isinstance(b, str):
        return a == b
    if isinstance(a, list) and isinstance(b, list):
        return len(a) == len(b) and all(same_json(x, y) for x, y in zip(a, b))
    if isinstance(a, dict) and isinstance(b, dict):
        return list(a) == list(b) and all(same_json(a[k], b[k]) for k in a)
    return False


def pay_to(doc):
    accepts = doc.get("accepts")
    return [o.get("payTo") if isinstance(o, dict) else None for o in (accepts if isinstance(accepts, list) else [])]


def pair(a, b):
    same_place = a["source"] == b["source"]
    return {
        "decoded_bytes": "identical" if same_place and a["raw"] == b["raw"] else "different",
        "document_minus_url": "equal" if same_place and same_json(without_url(a["doc"]), without_url(b["doc"])) else "different",
        "pay_to": "equal" if same_json(pay_to(a["doc"]), pay_to(b["doc"])) else "different",
    }


def canonical_call(capture, sample, results):
    """The capture of the sample that requested, with the same method, the URL this challenge names."""
    request = split_url(capture["url"])
    target = resolve(results[capture["id"]]["named_url"], request)
    for other in sample:
        if other["id"] != capture["id"] and other["request_method"] == capture["request_method"] and split_url(other["url"])[:3] == target[:3]:
            return other["id"]
    return None


def decide(capture, sample, results):
    """The ladder: identical, alias, mismatch, or what keeps the pair undecided."""
    r = results[capture["id"]]
    out = {k: r[k] for k in ("source", "x402_version", "named_url", "comparison")}
    if r["comparison"] == "not_measured":
        return {**out, "verdict": "not_measured", "reason": r["reason"]}
    if r["comparison"] == "identical":
        return {**out, "verdict": "identical", "reason": None}
    if r["comparison"] in ("other_scheme", "other_query"):
        return {**out, "verdict": "alias", "reason": "id_witness"}  # same host and path: a second spelling of the same id
    if r["comparison"] == "other_host":
        return {**out, "verdict": "not_decided", "reason": "forwarded_or_mismatch_needs_listing"}
    call = canonical_call(capture, sample, results)
    if call is None:
        return {**out, "verdict": "not_decided", "reason": "canonical_call_not_in_sample"}
    p = pair(r, results[call])
    passed = p["document_minus_url"] == "equal" and p["pay_to"] == "equal"
    return {**out, "verdict": "alias" if passed else "mismatch", "reason": "document_witness" if passed else "witnesses_fail",
            "canonical_call": call, "document_minus_url": p["document_minus_url"], "pay_to": p["pay_to"]}


# ---- what ties a capture to the sealed run --------------------------------------------------------

def sha256(data):
    return hashlib.sha256(data).digest()


def root_from_path(line_hash, index, size, path):
    """RFC 9162 section 2.1.3.2; the leaf is SHA-256(0x00 || SHA-256(line))."""
    if not 0 <= index < size:
        return None
    fn, sn, r = index, size - 1, sha256(b"\x00" + bytes.fromhex(line_hash))
    for p in map(bytes.fromhex, path):
        if sn == 0:
            return None
        if fn % 2 == 1 or fn == sn:
            r = sha256(b"\x01" + p + r)
            while fn % 2 == 0 and fn != 0:
                fn >>= 1
                sn >>= 1
        else:
            r = sha256(b"\x01" + r + p)
        fn >>= 1
        sn >>= 1
    return r.hex() if sn == 0 else None


def check_pins(sample, proofs, errors):
    lines = [x for x in (HERE / "seal" / "lines.jsonl").read_text("utf-8").split("\n") if x]
    closing_text = (HERE / "seal" / "closing-line.json").read_text("utf-8").rstrip("\n")
    closing = json.loads(closing_text)
    if not (closing.get("tipo") == "cierre" and closing.get("corrida") == proofs["run"] and closing.get("raiz") == proofs["merkle_root"]
            and closing.get("mediciones") == proofs["tree_size"] and sha256(closing_text.encode("utf-8")).hex() == proofs["closing_line_sha256"]):
        errors.append("closing line: not the closing of the run with this root")
    if not len(lines) == len(proofs["lines"]) == len(sample):
        errors.append("seal: one history line and one proof per capture")
        return 0, 0, {}
    objects, pinned, included = {}, 0, 0
    for capture, line, proof in zip(sample, lines, proofs["lines"]):
        data = (HERE / "objects" / (capture["object_sha256"] + ".json")).read_bytes()
        objects[capture["id"]] = json.loads(data)
        row = json.loads(line)
        ok = (sha256(data).hex() == capture["object_sha256"] == row.get("crudo_sha256") and proof["id"] == capture["id"]
              and row.get("tipo") == "medicion" and row.get("corrida") == proofs["run"] and row.get("url") == capture["url"]
              and (row.get("metodo") or "GET") == capture["request_method"] and row.get("codigo_http") == 402 == objects[capture["id"]].get("codigo_http"))
        inside = (sha256(line.encode("utf-8")).hex() == proof["line_sha256"]
                  and root_from_path(proof["line_sha256"], proof["leaf_index"], proofs["tree_size"], proof["audit_path"]) == proofs["merkle_root"])
        pinned += ok
        included += inside
        if not ok:
            errors.append(capture["id"] + ": stored object, sha256 and history line do not agree")
        if not inside:
            errors.append(capture["id"] + ": inclusion path does not reach the root")
    return pinned, included, objects


# ---- the report -----------------------------------------------------------------------------------

def main():
    load = lambda name: json.loads((HERE / name).read_text("utf-8"))
    sample, expected, vectors, proofs = load("sample.json"), load("expected.json"), load("rule-vectors.json")["vectors"], load("seal/proofs.json")
    errors, out = [], []
    pinned, included, objects = check_pins(sample, proofs, errors)
    n = len(sample)
    out.append(f"x402 population key: {n} captures of run {proofs['run']}")
    out.append(f"pins: {pinned}/{n} stored objects match their sha256 and their history line; {included}/{n} lines reach Merkle root "
               f"{proofs['merkle_root'][:8]}… of {proofs['tree_size']} leaves; closing line {proofs['closing_line_sha256'][:8]}…")
    if len(objects) != n:
        print("\n".join(out + ["✗ " + e for e in errors] + ["FAILED"]))
        return 1

    results = {c["id"]: classify(c["url"], objects[c["id"]]) for c in sample}
    out.append("captures:")
    as_expected = 0
    for capture in sample:
        got, want = decide(capture, sample, results), expected["captures"].get(capture["id"])
        detail = got["reason"] or ""
        if "canonical_call" in got:
            detail += ": " + got["canonical_call"]
        version = "v" + str(got["x402_version"]) if got["x402_version"] else "v-"
        out.append("  " + capture["id"].ljust(31) + (got["source"] + " " + version).ljust(11) + got["comparison"].ljust(14) + got["verdict"] + (f" ({detail})" if detail else ""))
        if got == want:
            as_expected += 1
        else:
            errors.append(f"{capture['id']}: computed {json.dumps(got, ensure_ascii=False, separators=(',', ':'))}")
    out.append("document pairs:")
    pairs_expected = 0
    for want in expected["document_pairs"]:
        got = pair(results[want["a"]], results[want["b"]])
        out.append(f"  {want['a']} / {want['b']}: decoded bytes {got['decoded_bytes']}, document minus URL {got['document_minus_url']}, payTo {got['pay_to']}")
        if {"a": want["a"], "b": want["b"], **got} == want:
            pairs_expected += 1
        else:
            errors.append(f"pair {want['a']} / {want['b']}: computed {json.dumps(got, separators=(',', ':'))}")
    vectors_ok = 0
    for v in vectors:
        if compare(v["request"], v["named"]) == (v["comparison"], v["reason"]):
            vectors_ok += 1
        else:
            errors.append(f"rule vector {v['request']} | {v['named']}: computed {compare(v['request'], v['named'])[0]}")
    out.append(f"rule vectors: {vectors_ok}/{len(vectors)}")
    out.append(f"expected.json: {as_expected}/{n} captures and {pairs_expected}/{len(expected['document_pairs'])} pairs as expected")
    if len(expected["captures"]) != n:
        errors.append("expected.json does not list exactly the captures of sample.json")
    print("\n".join(out + ["✗ " + e for e in errors] + ["FAILED" if errors else "OK"]))
    return 1 if errors else 0


def run():
    # A file of the fixture that is missing or is no longer JSON is a failure, not a traceback.
    try:
        return main()
    except (OSError, ValueError, KeyError, TypeError, IndexError, AttributeError) as error:
        print("✗ the fixture could not be read: " + type(error).__name__)
        print("FAILED")
        return 1


if __name__ == "__main__":
    sys.exit(run())
