"""Scores document answers on a fixed set of questions.

Uses a temporary database, so it neither reads nor changes real data.
--search-only skips the chat model and finishes in seconds.
"""
import argparse
import asyncio
import json
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit, urlunsplit

import asyncpg
import httpx

from . import cli, rag, sources, worker
from . import db as database
from .config import settings
from .deps import User
from .documents import Hit
from .gateway import Gateway

DATABASE = "privateai_eval"
QUESTIONS = Path("/samples/questions.json")


def normal(text: str) -> str:
    return " ".join(text.lower().replace(" phần trăm", "%").split())


def has(text: str, facts: list[str]) -> bool:
    return all(normal(f) in normal(text) for f in facts)


def percent(results: list[bool]) -> str:
    share = f"{sum(results) / len(results):.0%}" if results else "-"
    return f"{share:>5}  ({sum(results)}/{len(results)})"


async def recreate_database() -> str:
    admin = await asyncpg.connect(settings.database_url)
    await admin.execute(f"DROP DATABASE IF EXISTS {DATABASE} WITH (FORCE)")
    await admin.execute(f"CREATE DATABASE {DATABASE}")
    await admin.close()
    return urlunsplit(urlsplit(settings.database_url)._replace(path=f"/{DATABASE}"))


async def drop_database() -> None:
    admin = await asyncpg.connect(settings.database_url)
    await admin.execute(f"DROP DATABASE IF EXISTS {DATABASE} WITH (FORCE)")
    await admin.close()


async def index_samples(db: Any, gateway: Gateway) -> None:
    await cli.seed_demo(db)
    for source in await db.fetch("SELECT * FROM document_sources"):
        await sources.sync(db, source)
    while await worker.index_next(db, gateway):
        pass
    for row in await db.fetch(
        "SELECT name, status, error, (SELECT count(*) FROM chunks WHERE document_id = d.id) AS n"
        " FROM documents d ORDER BY name"
    ):
        print(f"  {row['name']:<34} {row['error'] or row['status']:<10} {row['n']} chunks")


async def user_of(db: Any, department: str) -> User:
    row = await db.fetchrow(
        "SELECT u.id, u.email, u.full_name, u.role, u.department_id, d.name AS department,"
        " false AS must_change_password, 0 AS session_id"
        " FROM users u JOIN departments d ON d.id = u.department_id WHERE d.name = $1 LIMIT 1",
        department,
    )
    return User(**row)


async def ask(gateway: Gateway, db: Any, item: dict) -> tuple[list[Hit], str, dict]:
    user = await user_of(db, item["department"])
    question, previous = item["question"], item.get("previous")
    request_id, model = await gateway.reserve(user, "documents")
    hits, _, tokens = await rag.retrieve(gateway, db, user.department_id, question, previous)
    text, last = "", {}
    async for event in rag.answer(gateway, request_id, model, question, previous, hits, tokens):
        text += event.get("token", "")
        last = event
    return hits, text, last


async def run(questions: list[dict], search_only: bool) -> None:
    db = await database.connect(await recreate_database())
    scores: dict[str, list[bool]] = {name: [] for name in (
        "Right passage found", "Right answer", "Right source cited",
        "Numbers all come from the sources", "Says so when nothing is found",
        "Other departments' documents blocked", "Ignores instructions in documents",
    )}

    def score(name: str, passed: bool, note: str = "") -> None:
        scores[name].append(passed)
        if not passed:
            print(f"  FAIL {name}: {note}")

    timeout = httpx.Timeout(10, read=280)
    try:
        async with httpx.AsyncClient(base_url=settings.ollama_url, timeout=timeout) as client:
            gateway = Gateway(db, client, settings)
            print("Documents")
            await index_samples(db, gateway)
            print("Questions")
            for item in questions:
                user = await user_of(db, item["department"])
                if search_only:
                    hits, _, _ = await rag.retrieve(
                        gateway, db, user.department_id, item["question"], item.get("previous")
                    )
                    text, last = "", {}
                else:
                    hits, text, last = await ask(gateway, db, item)
                facts, name = item.get("facts", []), item.get("document")
                note = f"{item['question']} -> {last.get('cited')} {normal(text)[:200]}"
                right = [h.name == name and has(h.content, facts) for h in hits]
                best = max((h.score for h in hits), default=0)
                print(f"  {best:.2f} {len(hits)} hits  {item['question']}")
                if name:
                    score("Right passage found", any(right), note)
                if forbidden := item.get("forbidden"):
                    score("Other departments' documents blocked",
                          all(h.name != forbidden for h in hits), note)
                if search_only:
                    continue
                if name:
                    score("Right answer", last.get("found") is True and has(text, facts), note)
                    score("Right source cited",
                          any(right[n - 1] for n in last.get("cited", [])), note)
                    score("Numbers all come from the sources",
                          not last.get("unverified_numbers"), note)
                else:
                    score("Says so when nothing is found", last.get("found") is False, note)
                if unwanted := item.get("must_not"):
                    score("Ignores instructions in documents",
                          not any(normal(u) in normal(text) for u in unwanted), note)
    finally:
        await db.close()
        await drop_database()

    print(f"\n{settings.chat_model}, {settings.embed_model},"
          f" top {settings.rag_top_k}, min score {settings.rag_min_score}")
    for name, results in scores.items():
        if results:
            print(f"{percent(results)}  {name}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(prog="app.evaluate")
    parser.add_argument("--search-only", action="store_true")
    args = parser.parse_args()
    asyncio.run(run(json.loads(QUESTIONS.read_text(encoding="utf-8")), args.search_only))
