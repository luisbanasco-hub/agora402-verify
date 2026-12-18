#!/usr/bin/env python3
"""Runs the second (Python) reference implementation from x402 PR #4563, unmodified, over the records here.

    python3 check.py <path to specs/extensions/measurement-profile in a clone of the PR>

Needs `cryptography`, as that implementation does. Reads only this directory. No network.
"""
import importlib.util
import json
import sys
from pathlib import Path

here = Path(__file__).resolve().parent
if len(sys.argv) < 2:
    sys.exit("usage: python3 check.py <path to specs/extensions/measurement-profile>")
spec = importlib.util.spec_from_file_location("reference", Path(sys.argv[1]) / "draft-2" / "check-python.py")
ref = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ref)

keys = ref.loads((here / "key-set.json").read_bytes())
ok = True
for name in ["single-get", "single-post", "branches"]:
    fixture = ref.loads((here / name / "record.json").read_bytes())
    record = fixture["record"]
    reason = ref.evaluate(fixture, keys)
    raw = {part: (here / name / (part + ".json")).read_bytes() for part in ["population", "method", "observations"]}
    pins = all(ref.sha(data) == record["definition"][part]["sha256"] for part, data in raw.items())
    population, captures, method = [ref.loads(raw[part]) for part in ["population", "observations", "method"]]
    line = f"{name}: evaluate() {'valid' if reason is None else 'invalid ' + reason}; evidence pins {'match' if pins else 'DIFFER'}"
    if method.get("id") == ref.METHOD:
        summary = ref.summarize(population, captures, method)
        counts = {c["id"]: (c["checked"], c["failed"]) for c in summary["checks"]}
        stated = {c["id"]: (c["checked"], c["failed"]) for c in record["checks"]}
        same = counts == stated and summary["terms_source"] == record["definition"]["terms_source"]
        line += f"; counts and terms_source {'reproduced' if same else 'NOT reproduced'} {json.dumps(counts)}"
        ok = ok and same
    else:
        line += f"; method {method.get('id')} is not defined by draft-2: counts not evaluated"
    ok = ok and reason is None and pins
    print(line)
print("OK" if ok else "FAILED")
sys.exit(0 if ok else 1)
