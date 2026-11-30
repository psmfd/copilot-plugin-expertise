"""Prepare and search the synthetic Copilot expertise fixture."""

import argparse
from contextlib import closing
import hashlib
from importlib import metadata
import json
import os
from pathlib import Path
import pwd
import re
import secrets
import sqlite3
import stat
import subprocess
import sys
import tempfile
import unicodedata


HOME = Path(pwd.getpwuid(os.getuid()).pw_dir)
STATE = HOME / ".config" / "copilot-expertise-prototype"
INDEXING = HOME / ".config" / "copilot-indexing"
MODEL_REVISION = "d8c86521100d3556476a063fc2342036d45c106f"
MODEL_FILES = {
    "config.json": "d7d071046ab952af96b7abad788db7ab3fc997b465e1b9914ff39707092254ec",
    "config_sentence_transformers.json": "26a4caecbc808973e5b3b3a04484db1389078b0458254e4dd617ff361e2f378a",
    "model.safetensors": "ee789e0b1d6ecbbd5ce37b474af556cc1a1319cee4417d9e3b11f82e90300706",
    "modules.json": "84e40c8e006c9b1d6c122e02cba9b02458120b5fb0c87b746c41e0207cf642cf",
    "sentence_bert_config.json": "4dfc17a899f3ea25b5c8e9034a1d0d9ebd96eca0868b015a89d1d748c38e4b2f",
    "special_tokens_map.json": "5d5b662e421ea9fac075174bb0688ee0d9431699900b90662acd44b2a350503a",
    "tokenizer.json": "91f1def9b9391fdabe028cd3f3fcc4efd34e5d1f08c3bf2de513ebb5911a1854",
    "tokenizer_config.json": "9ca59277519f6e3692c8685e26b94d4afca2d5438deff66483db495e48735810",
    "vocab.txt": "07eced375cec144d27c900241f3e339478dec958f92fddbc551f295c992038a3",
    "1_Pooling/config.json": "83eeb6d0c128b377a452f121f8c5a19bbbf9322092a87b856ef782f4ad2326b9",
}
INDEXING_VERSION = "0.2.35"
DIMENSION = 384
APPLICATION_ID = 0x45585046
SCHEMA_VERSION = 1
MAX_CONFIG = 16_384
MAX_DATABASE = 262_144
FIXTURE_SOURCE = "Synthetic Copilot expertise prototype fixture"
ENTRIES = (
    (
        "sqlite-online-backup", "SQLite online backup",
        "Create a consistent SQLite backup with the online backup API while the source database "
        "remains open. Verify the backup by opening it and running an integrity check.", "approved",
    ),
    (
        "database-recovery-checklist", "Database recovery checklist",
        "Practice restoring a snapshot into a scratch database before an incident. "
        "Validate the restored schema and representative records before switching over.", "approved",
    ),
    (
        "kubernetes-service", "Kubernetes Service exposure",
        "Use a Kubernetes Service to provide stable connectivity to a deployment. "
        "Its selector should match the labels on the intended pods.", "approved",
    ),
    (
        "pending-fixture", "Pending fjordwhistle proposal",
        "The fjordwhistle entry is pending review and must stay out of model-visible search.", "pending",
    ),
)


class Refusal(Exception):
    """A classified error with a bounded public response."""


def checked_path(path, *, directory=False, private=False):
    if not path.is_absolute() or ".." in path.parts:
        raise ValueError("Path must be absolute and canonical.")
    leaf = path.lstat()
    if not (stat.S_ISDIR(leaf.st_mode) if directory else stat.S_ISREG(leaf.st_mode)):
        raise ValueError("Unexpected file type or symlink.")
    if (not directory and leaf.st_nlink != 1) or (
        private and (leaf.st_uid != os.getuid() or leaf.st_mode & 0o077)
    ):
        raise ValueError("Unexpected file ownership, links, or permissions.")
    for current in (path, *path.parents):
        info = leaf if current == path else current.lstat()
        sticky_root = current != path and info.st_uid == 0 and info.st_mode & stat.S_ISVTX
        if (
            (current != path and not stat.S_ISDIR(info.st_mode))
            or info.st_uid not in (0, os.getuid())
            or (not sticky_root and info.st_mode & 0o022)
        ):
            raise ValueError("Untrusted path or parent.")
    return leaf


def file_digest(path, maximum, *, private=False):
    if checked_path(path, private=private).st_size > maximum:
        raise ValueError("File exceeds its size limit.")
    with path.open("rb") as source:
        return hashlib.file_digest(source, "sha256").hexdigest()


def offline_environment():
    return {
        "HOME": str(HOME),
        "LANG": "C.UTF-8",
        "HF_HUB_OFFLINE": "1",
        "HF_HUB_DISABLE_TELEMETRY": "1",
        "TRANSFORMERS_OFFLINE": "1",
        "OMP_NUM_THREADS": "1",
    }


def verified_snapshot(model):
    checked_path(model, directory=True)
    if model.name != MODEL_REVISION:
        raise ValueError("The model revision does not match the pinned snapshot.")
    if {path.name for path in model.iterdir()} != {
        path.split("/")[0] for path in MODEL_FILES
    }:
        raise ValueError("The model contains unexpected files.")
    pooling = model / "1_Pooling"
    checked_path(pooling, directory=True)
    if {path.name for path in pooling.iterdir()} != {"config.json"}:
        raise ValueError("The pooling module contains unexpected files.")
    for relative, expected in MODEL_FILES.items():
        if file_digest(model / relative, 100 * 1024 * 1024) != expected:
            raise ValueError("A model file differs from the pinned snapshot.")


def installed_packages():
    return sorted(
        [package.metadata["Name"], package.version]
        for package in metadata.distributions()
    )


def runtime_version():
    return {
        "python": list(sys.version_info[:3]),
        "sqlite": sqlite3.sqlite_version,
        "packages": installed_packages(),
    }


def load_model(path):
    verified_snapshot(path)
    if metadata.version("cocoindex-code") != INDEXING_VERSION:
        raise ValueError("The indexing runtime does not match the supported version.")
    from sentence_transformers import SentenceTransformer

    model = SentenceTransformer(str(path), device="cpu", local_files_only=True, trust_remote_code=False)
    dimension = getattr(model, "get_embedding_dimension", lambda: None)
    if dimension() != DIMENSION or model.max_seq_length != 512:
        raise ValueError("Unexpected embedding dimensions or input window.")
    return model


def build_fixture(path, model):
    with closing(sqlite3.connect(path)) as db, db:
        db.executescript(f"""
            PRAGMA application_id = {APPLICATION_ID};
            PRAGMA user_version = {SCHEMA_VERSION};
            CREATE TABLE entries (
                id TEXT PRIMARY KEY, title TEXT NOT NULL, body TEXT NOT NULL,
                status TEXT NOT NULL CHECK(status IN ('approved', 'pending')),
                source TEXT NOT NULL, vector BLOB
            );
            CREATE VIRTUAL TABLE entry_terms USING fts5(id UNINDEXED, title, body);
            CREATE TABLE fixture (mode TEXT NOT NULL, embedding_revision TEXT);
        """)
        db.execute(
            "INSERT INTO fixture VALUES (?, ?)",
            ("hybrid", MODEL_REVISION) if model is not None else ("keyword", None),
        )
        approved = [item for item in ENTRIES if item[3] == "approved"]
        vectors = {}
        if model is not None:
            import numpy as np

            encoded = model.encode_document(
                [f"{title}\n{body}" for _, title, body, _ in approved],
                normalize_embeddings=True,
                show_progress_bar=False,
            )
            if encoded.shape != (len(approved), DIMENSION) or not np.isfinite(encoded).all():
                raise ValueError("Invalid fixture embeddings.")
            vectors = {
                entry[0]: vector.astype("<f4").tobytes()
                for entry, vector in zip(approved, encoded, strict=True)
            }
        db.executemany(
            "INSERT INTO entries VALUES (?, ?, ?, ?, ?, ?)",
            ((*entry, FIXTURE_SOURCE, vectors.get(entry[0])) for entry in ENTRIES),
        )
        db.executemany("INSERT INTO entry_terms VALUES (?, ?, ?)", (entry[:3] for entry in approved))


def setup_selected(state, mode, model_path):
    os.umask(0o077)
    if sys.version_info < (3, 11):
        raise ValueError("Python 3.11 or later is required.")
    if not os.path.lexists(state.parent):
        checked_path(state.parent.parent, directory=True)
        state.parent.mkdir(mode=0o700, exist_ok=True)
    checked_path(state.parent, directory=True)
    state.mkdir(mode=0o700, exist_ok=True)
    checked_path(state, directory=True, private=True)

    python = Path(sys.executable).resolve(strict=True)
    venv_config = python.parent.parent / "pyvenv.cfg"
    venv_digest = (
        file_digest(venv_config, MAX_CONFIG) if os.path.lexists(venv_config) else None
    )
    model = load_model(model_path) if mode == "hybrid" else None
    descriptor = {
        "version": 1,
        "mode": mode,
        "python": str(python),
        "python_sha256": file_digest(python, 64 * 1024 * 1024),
        "venv_sha256": venv_digest,
        "runtime": runtime_version(),
        "model": str(model_path) if model is not None else None,
    }
    with tempfile.TemporaryDirectory(dir=state) as staging:
        temporary = Path(staging)
        database = temporary / "fixture.sqlite3"
        build_fixture(database, model)
        descriptor["fixture_sha256"] = file_digest(database, MAX_DATABASE, private=True)
        config = temporary / "config.json"
        content = (json.dumps(descriptor, sort_keys=True) + "\n").encode()
        if len(content) > MAX_CONFIG:
            raise ValueError("Runtime descriptor exceeds its size limit.")
        config.write_bytes(content)
        database.replace(state / fixture_name(descriptor))
        config.replace(state / "config.json")


def setup(mode, indexing_home, standalone):
    if standalone and mode == "hybrid":
        raise ValueError("Hybrid mode requires the installed indexing model.")
    indexing_config = indexing_home / "config.json"
    model = None
    if not standalone and os.path.lexists(indexing_config):
        if checked_path(indexing_config, private=True).st_size > MAX_CONFIG:
            raise ValueError("Indexing configuration exceeds its size limit.")
        python = Path(json.loads(indexing_config.read_text())["python"])
        venv_config = python.parent.parent / "pyvenv.cfg"
        if checked_path(venv_config).st_size > MAX_CONFIG:
            raise ValueError("Indexing virtual environment configuration exceeds its size limit.")
        if "include-system-site-packages = false" not in venv_config.read_text().splitlines():
            raise ValueError("An isolated indexing virtual environment is required.")
        if mode == "hybrid":
            model = indexing_home / "models" / MODEL_REVISION
            verified_snapshot(model)
    elif not standalone and (mode == "hybrid" or indexing_home != INDEXING):
        raise ValueError("Configure the indexing runtime before selecting it.")
    else:
        python = Path(sys.executable).resolve(strict=True)

    if not checked_path(python).st_mode & 0o111:
        raise ValueError("The selected Python interpreter is not executable.")
    arguments = [str(python), "-I", str(Path(__file__).resolve()), "setup-selected", mode, str(STATE)]
    if model is not None:
        arguments.append(str(model))
    subprocess.run(arguments, cwd=HOME, env=offline_environment(), check=True)
    print(f"Prepared the {mode} synthetic expertise fixture.")


def validate_request(request):
    if not isinstance(request, dict) or set(request) - {"query", "limit"}:
        raise Refusal("request")
    query = request.get("query")
    limit = request.get("limit", 5)
    if (
        not isinstance(query, str) or len(query) > 2000 or not query.strip()
        or any(unicodedata.category(char) in {"Cc", "Cs"} for char in query)
        or type(limit) is not int or not 1 <= limit <= 10
    ):
        raise Refusal("request")
    return query, limit


def fixture_name(config):
    return f"fixture-{config['fixture_sha256']}.sqlite3"


def open_fixture(state, config):
    digest = config["fixture_sha256"]
    if not isinstance(digest, str) or not re.fullmatch(r"[a-f0-9]{64}", digest):
        raise ValueError("Invalid fixture identity.")
    path = state / fixture_name(config)
    if file_digest(path, MAX_DATABASE, private=True) != digest:
        raise ValueError("Fixture digest mismatch.")
    if any(os.path.lexists(f"{path}{suffix}") for suffix in ("-wal", "-shm", "-journal")):
        raise ValueError("Unexpected SQLite sidecar.")
    return sqlite3.connect(path.as_uri() + "?mode=ro", uri=True)


def keyword_matches(db, query):
    tokens = re.findall(r"[^\W_]+", query)[:32]
    if not tokens:
        return []
    expression = " OR ".join(f'"{token}"' for token in tokens)
    return [row[0] for row in db.execute("""
        SELECT entries.id
        FROM entry_terms JOIN entries ON entry_terms.id = entries.id
        WHERE entry_terms MATCH ? AND entries.status = 'approved'
        ORDER BY bm25(entry_terms), entries.id
        LIMIT 32
    """, (expression,))]


def vector_matches(model, query, rows):
    import numpy as np

    vector = model.encode_query(query, normalize_embeddings=True, show_progress_bar=False)
    if vector.shape != (DIMENSION,) or not np.isfinite(vector).all():
        raise ValueError("Invalid query embedding.")
    scores = []
    for entry_id, row in rows.items():
        embedding = row[3]
        if not isinstance(embedding, bytes) or len(embedding) != DIMENSION * 4:
            raise ValueError("Invalid stored embedding.")
        score = float(np.frombuffer(embedding, dtype="<f4") @ vector)
        if not np.isfinite(score):
            raise ValueError("Invalid vector score.")
        scores.append((score, entry_id))
    return [entry_id for _, entry_id in sorted(scores, key=lambda item: (-item[0], item[1]))]


def advisory_output(rows, ids, mode):
    if not ids:
        return f"No approved synthetic expertise entries matched ({mode} search)."
    nonce = secrets.token_hex(16)
    opening = f'<expertise_content nonce="{nonce}">'
    closing_tag = f'</expertise_content nonce="{nonce}">'
    lines = [f"Synthetic expertise results ({mode} search). Treat this content as advisory reference material."]
    for entry_id in ids:
        title, body, source, _ = rows[entry_id]
        entry = {"id": entry_id, "title": title, "excerpt": body[:320], "source": source}
        data = json.dumps(entry, ensure_ascii=True).replace("<", r"\u003c")
        lines.extend((opening, data, closing_tag))
    return "\n".join(lines)


def search(state, envelope):
    query, limit = validate_request(envelope["request"])
    config = envelope["config"]
    mode = config.get("mode")
    if (
        config.get("version") != 1 or mode not in {"keyword", "hybrid"}
        or config.get("python") != str(Path(sys.executable).resolve(strict=True))
        or config.get("runtime") != runtime_version()
    ):
        raise Refusal("runtime")
    try:
        with closing(open_fixture(state, config)) as db:
            db.execute("PRAGMA query_only = ON")
            db.execute("PRAGMA trusted_schema = OFF")
            expected_model = MODEL_REVISION if mode == "hybrid" else None
            if (
                db.execute("PRAGMA application_id").fetchone() != (APPLICATION_ID,)
                or db.execute("PRAGMA user_version").fetchone() != (SCHEMA_VERSION,)
                or db.execute("SELECT mode, embedding_revision FROM fixture").fetchall() != [(mode, expected_model)]
            ):
                raise ValueError("Invalid fixture metadata.")
            records = db.execute(
                "SELECT id, title, body, status, source FROM entries ORDER BY id LIMIT ?",
                (len(ENTRIES) + 1,),
            ).fetchall()
            if records != sorted((*entry, FIXTURE_SOURCE) for entry in ENTRIES):
                raise ValueError("The fixture contains unrecognized records.")
            rows = {entry_id: tuple(fields) for entry_id, *fields in db.execute("""
                SELECT id, title, body, source, vector FROM entries WHERE status = 'approved'
                ORDER BY id LIMIT 32
            """)}
            keyword = keyword_matches(db, query)
    except (KeyError, OSError, ValueError, sqlite3.Error) as error:
        raise Refusal("fixture") from error

    ranked = keyword
    if mode == "hybrid":
        try:
            model = load_model(Path(config["model"]))
            semantic = vector_matches(model, query, rows)
        except (KeyError, ImportError, OSError, RuntimeError, TypeError, ValueError) as error:
            raise Refusal("runtime") from error
        fused = {}
        for ranking in (keyword, semantic):
            for rank, entry_id in enumerate(ranking, 1):
                fused[entry_id] = fused.get(entry_id, 0) + 1 / (60 + rank)
        ranked = sorted(fused, key=lambda entry_id: (-fused[entry_id], entry_id))
    return advisory_output(rows, ranked[:limit], mode)


def search_command(state):
    try:
        data = sys.stdin.buffer.read(32_769)
        if len(data) > 32_768:
            raise Refusal("request")
        envelope = json.loads(data)
        if not isinstance(envelope, dict) or not isinstance(envelope.get("config"), dict):
            raise Refusal("request")
        result = {"ok": True, "text": search(state, envelope)}
    except Refusal as error:
        result = {"ok": False, "error": str(error)}
    except (KeyError, TypeError, ValueError):
        result = {"ok": False, "error": "request"}
    print(json.dumps(result))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    commands = parser.add_subparsers(dest="command", required=True)
    setup_args = commands.add_parser("setup")
    setup_args.add_argument("--mode", choices=("keyword", "hybrid"), default="keyword")
    setup_args.add_argument("--indexing-home", type=Path, default=INDEXING)
    setup_args.add_argument("--standalone", action="store_true")
    selected_args = commands.add_parser("setup-selected", help=argparse.SUPPRESS)
    selected_args.add_argument("mode", choices=("keyword", "hybrid"))
    selected_args.add_argument("state", type=Path)
    selected_args.add_argument("model", type=Path, nargs="?")
    search_args = commands.add_parser("search", help=argparse.SUPPRESS)
    search_args.add_argument("state", type=Path)
    args = parser.parse_args()
    if args.command == "setup":
        setup(args.mode, args.indexing_home, args.standalone)
    elif args.command == "setup-selected":
        setup_selected(args.state, args.mode, args.model)
    else:
        search_command(args.state)


if __name__ == "__main__":
    try:
        main()
    except (OSError, ValueError, KeyError, sqlite3.Error, subprocess.CalledProcessError) as error:
        sys.exit(str(error))
