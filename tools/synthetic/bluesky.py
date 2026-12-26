#!/usr/bin/env python3
"""Generate a deterministic synthetic Bluesky repository export (CAR v1 with DAG-CBOR records).

Writes, under fixtures/synthetic/bluesky/:
  repo.car       ~300 records (posts, replies, reposts, likes, a profile) in a real Merkle Search Tree
  expected.json  what the importer must find (counts, a few sample ids and texts)
  edge/*.car     tiny hand-made malformed repositories for the importer's error tests

Everything is invented: a fake DID, fake handles, example.* links. Formats follow the public AT Protocol specs:
  https://atproto.com/specs/repository   (commit, Merkle Search Tree, CAR export)
  https://atproto.com/specs/data-model   (DAG-CBOR, CID links)
  https://atproto.com/specs/tid, https://atproto.com/specs/record-key

Standard library only. The same seed gives the same bytes on every run.

    python3 tools/synthetic/bluesky.py [--out DIR]
"""

from __future__ import annotations

import argparse
import hashlib
import json
import random
import struct
from datetime import datetime, timedelta, timezone
from pathlib import Path

UTC = timezone.utc
SEED = 20261219
REPO_ROOT = Path(__file__).resolve().parents[2]
DEFAULT_OUT = REPO_ROOT / "fixtures" / "synthetic" / "bluesky"

DID = "did:plc:synthetictestaccount2345"
HANDLE = "synthetic-user.example.test"
START = datetime(2023, 5, 1, tzinfo=UTC)
END = datetime(2026, 12, 15, tzinfo=UTC)

N_POSTS, N_REPLIES, N_REPOSTS, N_LIKES = 150, 50, 40, 60

# ---------------------------------------------------------------------------
# DAG-CBOR
# ---------------------------------------------------------------------------


class Link:
    """A CID link (CBOR tag 42)."""

    def __init__(self, cid: bytes) -> None:
        self.cid = cid


def _head(major: int, n: int) -> bytes:
    if n < 24:
        return bytes([major << 5 | n])
    if n < 1 << 8:
        return bytes([major << 5 | 24, n])
    if n < 1 << 16:
        return bytes([major << 5 | 25]) + struct.pack(">H", n)
    if n < 1 << 32:
        return bytes([major << 5 | 26]) + struct.pack(">I", n)
    return bytes([major << 5 | 27]) + struct.pack(">Q", n)


def cbor(o: object) -> bytes:
    if o is None:
        return b"\xf6"
    if o is True:
        return b"\xf5"
    if o is False:
        return b"\xf4"
    if isinstance(o, int):
        return _head(0, o) if o >= 0 else _head(1, -1 - o)
    if isinstance(o, bytes):
        return _head(2, len(o)) + o
    if isinstance(o, str):
        b = o.encode("utf-8")
        return _head(3, len(b)) + b
    if isinstance(o, list):
        return _head(4, len(o)) + b"".join(cbor(x) for x in o)
    if isinstance(o, Link):
        return b"\xd8\x2a" + cbor(b"\x00" + o.cid)
    if isinstance(o, dict):
        # DAG-CBOR: keys sorted by encoded length, then bytewise.
        items = sorted(o.items(), key=lambda kv: (len(kv[0].encode()), kv[0].encode()))
        return _head(5, len(items)) + b"".join(cbor(k) + cbor(v) for k, v in items)
    raise TypeError(type(o))


def varint(n: int) -> bytes:
    out = bytearray()
    while True:
        b = n & 0x7F
        n >>= 7
        if n:
            out.append(b | 0x80)
        else:
            out.append(b)
            return bytes(out)


def cid_of(data: bytes) -> bytes:
    """CIDv1, dag-cbor (0x71), sha2-256 multihash."""
    return b"\x01\x71\x12\x20" + hashlib.sha256(data).digest()


def car(roots: list[bytes], blocks: list[tuple[bytes, bytes]]) -> bytes:
    header = cbor({"version": 1, "roots": [Link(r) for r in roots]})
    out = bytearray(varint(len(header)) + header)
    for cid, data in blocks:
        out += varint(len(cid) + len(data)) + cid + data
    return bytes(out)


# ---------------------------------------------------------------------------
# TID, MST
# ---------------------------------------------------------------------------

B32 = "234567abcdefghijklmnopqrstuvwxyz"


def tid(micros: int, clock: int = 0) -> str:
    n = (micros << 10) | clock
    return "".join(B32[(n >> (5 * i)) & 31] for i in range(12, -1, -1))


def layer_of(key: str) -> int:
    d = int.from_bytes(hashlib.sha256(key.encode()).digest(), "big")
    return (256 - d.bit_length()) // 2


class Mst:
    """Builds the tree from key -> record CID, collecting node blocks."""

    def __init__(self) -> None:
        self.blocks: list[tuple[bytes, bytes]] = []

    def build(self, items: list[tuple[str, bytes]]) -> bytes:
        items = sorted(items)
        top = max(layer_of(k) for k, _ in items)
        return self._node(items, top)

    def _node(self, items: list[tuple[str, bytes]], level: int) -> bytes:
        entries: list[dict] = []
        left: bytes | None = None
        seg: list[tuple[str, bytes]] = []
        prev_key = ""
        pending: list[tuple[str, bytes]] = []  # entries at this level, with their right subtree filled later
        subs: list[list[tuple[str, bytes]]] = [[]]
        for key, cid in items:
            if layer_of(key) == level:
                pending.append((key, cid))
                subs.append([])
            else:
                subs[-1].append((key, cid))
        if subs[0]:
            left = self._node(subs[0], level - 1)
        for i, (key, cid) in enumerate(pending):
            p = 0
            while p < min(len(prev_key), len(key)) and prev_key[p] == key[p]:
                p += 1
            right = self._node(subs[i + 1], level - 1) if subs[i + 1] else None
            entries.append(
                {"p": p, "k": key[p:].encode(), "v": Link(cid), "t": Link(right) if right else None}
            )
            prev_key = key
        del seg
        data = cbor({"l": Link(left) if left else None, "e": entries})
        cid = cid_of(data)
        self.blocks.append((cid, data))
        return cid


def repo_car(did: str, records: list[tuple[str, dict]], rev: str) -> bytes:
    rec_blocks = []
    items = []
    for key, rec in records:
        data = cbor(rec)
        cid = cid_of(data)
        rec_blocks.append((cid, data))
        items.append((key, cid))
    mst = Mst()
    root = mst.build(items)
    commit = cbor({"did": did, "version": 3, "data": Link(root), "rev": rev, "prev": None, "sig": bytes(64)})
    commit_cid = cid_of(commit)
    return car([commit_cid], [(commit_cid, commit)] + mst.blocks[::-1] + rec_blocks)


# ---------------------------------------------------------------------------
# Text
# ---------------------------------------------------------------------------

AR = [
    "صباح الخير يا جماعة، النهاردة هنبدأ المشروع الجديد",
    "الامتحان بكرة ومفيش حاجة اتذاكرت 😅",
    "اللهم اجعله خير، ربنا يوفقنا كلنا",
    "مين شاف ماتش امبارح؟ كان تحفة بصراحة",
    "تعبت من الزحمة في المترو، بس الحمد لله",
    "كتبت أول برنامج بالـ Rust النهاردة وحسيت إني بتعلم من الأول",
    "أجمل شيء في البرمجة لما الكود يشتغل من أول مرة",
    "القهوة أول، بعدين نفكر في أي حاجة تانية ☕",
    "يوم الجمعة هو أحلى يوم في الأسبوع، جمعة مباركة",
    "اللغة العربية جميلة جداً وتستحق أن نعتز بها",
]
ARZ = [
    "ana mesh 3arf a3mel eh el yom da",
    "el meeting 3ala el sa3a 7 w ana lessa fel metro",
    "7abibi eb3atly el link 3shan a5do",
    "ya3ni eh el kalam da bgd, mesh fahem 7aga",
    "el 3eid da hanerga3 el balad w nshoof el 3ela",
    "mesh 3ayez a2ool 7aga bas el project kheles",
    "inshallah bokra n5alas el sheet kolo",
    "ezayak ya basha, wa7shany awy",
]
EN = [
    "Shipping a small side project this weekend, wish me luck.",
    "Hot take: good defaults beat endless settings pages.",
    "Reading about how Merkle trees keep data honest. Neat stuff.",
    "Coffee first, then code. In that order.",
    "Just realized I have not touched grass in three days.",
    "Writing tests before the feature again. Past me would be proud.",
    "The best documentation is a working example.",
    "Back from a long walk with three new ideas and no notebook.",
]
MIXED = [
    "النهاردة بتعلم TypeScript وبصراحة الـ generics مش سهلة",
    "meeting مع الفريق الساعة ٣ والـ deadline بكرة 😬",
    "جربت الـ local models على اللابتوب وشغالة تمام",
    "الـ commit message دي كانت لازم تبقى أحسن من كده",
    "ربنا يوفقنا في الـ interview بكرة inshallah",
]
REPLIES_T = ["تمام جداً 👍", "agreed, well said", "ana kaman keda", "ههههه صح", "thanks for sharing!", "ايوه بالظبط", "mashkoor ya basha"]
URLS = ["https://example.org/notes/intro", "https://example.net/guide", "https://example.com/post/2026"]
TAGS = ["rust", "arabic", "buildinpublic", "رمضان", "جمعة_مباركة"]
FOREIGN_DIDS = [f"did:plc:otherfixture{c}aaaaaaaaaa" for c in "abcdefg"]
FOREIGN_HANDLES = ["omar.example.test", "nour.example.test", "mariam.example.test", "karim.example.test"]


def iso(dt: datetime, rng: random.Random) -> str:
    s = dt.strftime("%Y-%m-%dT%H:%M:%S") + f".{rng.randrange(1000):03d}"
    return s + "Z"


def facets_for(text: str, spans: list[tuple[str, dict]]) -> list[dict]:
    """Facets for each (substring, feature) found in text, with UTF-8 byte offsets."""
    out = []
    raw = text.encode()
    for sub, feature in spans:
        i = raw.find(sub.encode())
        if i >= 0:
            out.append({"index": {"byteStart": i, "byteEnd": i + len(sub.encode())}, "features": [feature]})
    return out


def make_text(rng: random.Random) -> tuple[str, list[dict], dict | None, list[str]]:
    lang = rng.choices(["ar", "arz", "en", "mixed"], [0.35, 0.18, 0.25, 0.22])[0]
    bank = {"ar": AR, "arz": ARZ, "en": EN, "mixed": MIXED}[lang]
    text = rng.choice(bank)
    spans: list[tuple[str, dict]] = []
    r = rng.random()
    embed = None
    if r < 0.15:
        url = rng.choice(URLS)
        text += " " + url
        spans.append((url, {"$type": "app.bsky.richtext.facet#link", "uri": url}))
    elif r < 0.3:
        tag = rng.choice(TAGS)
        text += " #" + tag
        spans.append(("#" + tag, {"$type": "app.bsky.richtext.facet#tag", "tag": tag}))
    elif r < 0.4:
        h = rng.choice(FOREIGN_HANDLES)
        text = "@" + h + " " + text
        spans.append(("@" + h, {"$type": "app.bsky.richtext.facet#mention", "did": rng.choice(FOREIGN_DIDS)}))
    if rng.random() < 0.1:
        embed = {
            "$type": "app.bsky.embed.images",
            "images": [{"alt": "", "image": {"$type": "blob", "ref": Link(cid_of(rng.randbytes(8))), "mimeType": "image/jpeg", "size": 1234}}],
        }
    return text, facets_for(text, spans), embed, [{"ar": "ar", "arz": "ar", "en": "en", "mixed": "ar"}[lang]]


def generate() -> tuple[bytes, dict]:
    rng = random.Random(SEED)
    span = int((END - START).total_seconds())
    used: set[int] = set()

    def when() -> tuple[datetime, int]:
        while True:
            dt = START + timedelta(seconds=rng.randrange(span), microseconds=rng.randrange(1_000_000))
            micros = int(dt.timestamp() * 1_000_000)
            if micros not in used:
                used.add(micros)
                return dt, micros

    records: list[tuple[str, dict]] = []
    posts: list[tuple[datetime, str, dict]] = []  # for replies to point at
    expected: dict = {"did": DID, "handle": HANDLE, "posts": [], "replies": [], "reposts": [], "likes": []}

    kinds = ["post"] * N_POSTS + ["reply"] * N_REPLIES + ["repost"] * N_REPOSTS + ["like"] * N_LIKES
    # Sort by time so replies can point at earlier own posts or at foreign posts.
    events = sorted((when(), k) for k in kinds)
    own: list[str] = []
    for (dt, micros), kind in events:
        rkey = tid(micros, rng.randrange(1024))
        created = iso(dt, rng)
        if kind == "post":
            text, facets, embed, langs = make_text(rng)
            rec = {"$type": "app.bsky.feed.post", "text": text, "createdAt": created, "langs": langs}
            if facets:
                rec["facets"] = facets
            if embed:
                rec["embed"] = embed
            records.append((f"app.bsky.feed.post/{rkey}", rec))
            own.append(rkey)
            expected["posts"].append({"id": rkey, "text": text, "createdAt": created})
        elif kind == "reply":
            text = rng.choice(REPLIES_T)
            if own and rng.random() < 0.5:
                parent = f"at://{DID}/app.bsky.feed.post/{rng.choice(own)}"
            else:
                parent = f"at://{rng.choice(FOREIGN_DIDS)}/app.bsky.feed.post/{tid(rng.randrange(1 << 50), 1)}"
            ref = {"uri": parent, "cid": Link(cid_of(parent.encode()))}
            rec = {"$type": "app.bsky.feed.post", "text": text, "createdAt": created, "langs": ["en" if text.isascii() else "ar"], "reply": {"root": ref, "parent": ref}}
            records.append((f"app.bsky.feed.post/{rkey}", rec))
            expected["replies"].append({"id": rkey, "text": text, "parent": parent})
        elif kind == "repost":
            subject = f"at://{rng.choice(FOREIGN_DIDS)}/app.bsky.feed.post/{tid(rng.randrange(1 << 50), 2)}"
            rec = {"$type": "app.bsky.feed.repost", "subject": {"uri": subject, "cid": Link(cid_of(subject.encode()))}, "createdAt": created}
            records.append((f"app.bsky.feed.repost/{rkey}", rec))
            expected["reposts"].append({"id": rkey, "subject": subject})
        else:
            subject = f"at://{rng.choice(FOREIGN_DIDS)}/app.bsky.feed.post/{tid(rng.randrange(1 << 50), 3)}"
            rec = {"$type": "app.bsky.feed.like", "subject": {"uri": subject, "cid": Link(cid_of(subject.encode()))}, "createdAt": created}
            records.append((f"app.bsky.feed.like/{rkey}", rec))
            expected["likes"].append({"id": rkey, "subject": subject})
    profile = {
        "$type": "app.bsky.actor.profile",
        "displayName": "مستخدم تجريبي · Synthetic User",
        "description": "حساب تجريبي، synthetic test account. Nothing here is real.",
        "createdAt": "2023-04-30T12:00:00.000Z",
    }
    records.append(("app.bsky.actor.profile/self", profile))
    # Unrelated collections the importer must skip without reading.
    for i in range(3):
        records.append((f"app.bsky.graph.follow/{tid(rng.randrange(1 << 50), 4)}", {"$type": "app.bsky.graph.follow", "subject": FOREIGN_DIDS[i], "createdAt": "2024-01-01T00:00:00.000Z"}))
    expected["displayName"] = profile["displayName"]
    expected["counts"] = {"posts": N_POSTS, "replies": N_REPLIES, "reposts": N_REPOSTS, "likes": N_LIKES, "records": len(records)}
    rev = tid(int(END.timestamp() * 1_000_000), 0)
    return repo_car(DID, records, rev), expected


# ---------------------------------------------------------------------------
# Edge cases: tiny malformed repositories
# ---------------------------------------------------------------------------


def _post(text: str, created: str = "2024-01-01T00:00:00.000Z") -> dict:
    return {"$type": "app.bsky.feed.post", "text": text, "createdAt": created}


def edge_cases() -> dict[str, bytes]:
    out: dict[str, bytes] = {}
    good_rec = _post("hello مرحبا ana 7abibi")
    rkey = "3kaaaaaaaaaaa"
    key = f"app.bsky.feed.post/{rkey}"

    def one_node(entries_records: list[tuple[str, dict]], drop: set[int] | None = None, commit_extra: dict | None = None) -> bytes:
        # A single-level tree built by hand (layer-0 keys only would not always share a node, so use the builder).
        return repo_car(DID, entries_records, "3kaaaaaaaaaaa")

    out["tiny-valid.car"] = one_node([(key, good_rec), ("app.bsky.actor.profile/self", {"$type": "app.bsky.actor.profile", "displayName": "Tiny"})])
    out["empty.car"] = b""
    full = out["tiny-valid.car"]
    out["truncated-header.car"] = full[:6]
    out["truncated-block.car"] = full[:-7]
    out["huge-varint.car"] = b"\xff" * 12 + b"\x01"
    out["header-too-large.car"] = varint(1 << 31) + b"\xa2"
    out["not-a-car.car"] = b"PK\x03\x04 this is a zip, not a CAR file" + bytes(30)
    out["bad-version.car"] = car_with_header({"version": 2, "roots": [Link(cid_of(b"x"))]}, [])
    out["no-roots.car"] = car_with_header({"version": 1, "roots": []}, [])
    out["two-roots.car"] = car_with_header({"version": 1, "roots": [Link(cid_of(b"a")), Link(cid_of(b"b"))]}, [])
    out["root-block-missing.car"] = car_with_header({"version": 1, "roots": [Link(cid_of(b"absent"))]}, [])

    # Missing blocks: build a valid repo and drop one block of each kind.
    recs = [(key, good_rec), (f"app.bsky.feed.post/3kbbbbbbbbbbb", _post("second"))]
    data = [cbor(r) for _, r in recs]
    mst = Mst()
    root = mst.build([(k, cid_of(d)) for (k, _), d in zip(recs, data)])
    commit = cbor({"did": DID, "version": 3, "data": Link(root), "rev": "3kaaaaaaaaaaa", "prev": None, "sig": bytes(64)})
    commit_cid = cid_of(commit)
    rec_blocks = [(cid_of(d), d) for d in data]
    out["missing-record.car"] = car([commit_cid], [(commit_cid, commit)] + mst.blocks + rec_blocks[:1])
    out["missing-mst-node.car"] = car([commit_cid], [(commit_cid, commit)] + rec_blocks)

    # An MST node whose subtree points at itself (cycle). Hashes are not checked, so the CID can be chosen.
    loop_cid = cid_of(b"loop")
    loop_node = cbor({"l": Link(loop_cid), "e": []})
    commit2 = cbor({"did": DID, "version": 3, "data": Link(loop_cid), "rev": "3kaaaaaaaaaaa", "prev": None, "sig": bytes(64)})
    c2 = cid_of(commit2)
    out["mst-cycle.car"] = car([c2], [(c2, commit2), (loop_cid, loop_node)])

    def with_record(raw_record: bytes) -> bytes:
        rcid = cid_of(raw_record)
        m = Mst()
        r = m.build([(key, rcid)])
        cm = cbor({"did": DID, "version": 3, "data": Link(r), "rev": "3kaaaaaaaaaaa", "prev": None, "sig": bytes(64)})
        cc = cid_of(cm)
        return car([cc], [(cc, cm)] + m.blocks + [(rcid, raw_record)])

    nested = b"\x81" * 500 + b"\x00"  # arrays nested 500 deep
    out["deep-nesting.car"] = with_record(b"\xa1\x64text" + nested)
    out["bad-utf8.car"] = with_record(b"\xa1\x64text\x62\xff\xfe")
    out["indefinite-length.car"] = with_record(b"\xbf\x64text\x61a\xff")
    out["duplicate-keys.car"] = with_record(b"\xa2\x64text\x61a\x64text\x61b")
    out["huge-length.car"] = with_record(b"\xa1\x64text\x5b\xff\xff\xff\xff\xff\xff\xff\xff")
    # A record carrying prototype-pollution keys. It must parse as plain data and pollute nothing.
    pp = cbor({"$type": "app.bsky.feed.post", "text": "pollution test", "createdAt": "2024-01-01T00:00:00.000Z", "__proto__": {"polluted": True}, "constructor": {"prototype": {"polluted": True}}})
    out["proto-keys.car"] = with_record(pp)
    out["bad-created-at.car"] = with_record(cbor(_post("no date", "yesterday-ish")))
    out["missing-text.car"] = with_record(cbor({"$type": "app.bsky.feed.post", "createdAt": "2024-01-01T00:00:00.000Z"}))
    return out


def car_with_header(header_obj: dict, blocks: list[tuple[bytes, bytes]]) -> bytes:
    header = cbor(header_obj)
    out = bytearray(varint(len(header)) + header)
    for cid, data in blocks:
        out += varint(len(cid) + len(data)) + cid + data
    return bytes(out)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--out", type=Path, default=DEFAULT_OUT)
    args = ap.parse_args()
    out: Path = args.out
    (out / "edge").mkdir(parents=True, exist_ok=True)
    data, expected = generate()
    (out / "repo.car").write_bytes(data)
    (out / "expected.json").write_text(json.dumps(expected, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    for name, blob in edge_cases().items():
        (out / "edge" / name).write_bytes(blob)
    print(f"wrote {out / 'repo.car'} ({len(data)} bytes, {expected['counts']['records']} records) and {len(edge_cases())} edge files")


if __name__ == "__main__":
    main()
