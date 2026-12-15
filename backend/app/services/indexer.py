import logging

from fastapi.concurrency import run_in_threadpool
from sqlalchemy import text, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import async_session
from app.models.repo import Chunk, Repo
from app.services.chunker import chunk_file
from app.services.cloner import clone_and_extract
from app.services.embedder import iter_embeddings, store_embeddings

logger = logging.getLogger(__name__)

_DONE = object()


async def embed_pending_chunks(db: AsyncSession, repo_id: int) -> dict:
    """Embed every chunk of a repo that has no embedding yet.

    Safe to call repeatedly: it only picks up rows still missing a vector, and
    it commits after each batch. A run that dies halfway can simply be called
    again and will resume where it stopped rather than starting over.
    """
    result = await db.execute(
        text(
            "SELECT id, code_text FROM chunks "
            "WHERE repo_id = :repo_id AND embedding IS NULL ORDER BY id"
        ),
        {"repo_id": repo_id},
    )
    pending = result.mappings().all()

    total_result = await db.execute(
        text("SELECT count(*) FROM chunks WHERE repo_id = :repo_id"), {"repo_id": repo_id}
    )
    total_chunks = total_result.scalar() or 0

    if not pending:
        await db.execute(
            update(Repo).where(Repo.id == repo_id).values(status="ready", chunk_count=total_chunks)
        )
        await db.commit()
        return {"embedded": 0, "already_done": total_chunks, "status": "ready"}

    chunk_ids = [row["id"] for row in pending]
    texts = [row["code_text"] for row in pending]

    logger.info(
        "Repo %s: embedding %d pending chunks of %d total", repo_id, len(pending), total_chunks
    )

    # iter_embeddings is a blocking generator (it sleeps to respect the Voyage
    # rate limit). Pull each batch on a worker thread so the event loop stays
    # free to serve other requests, including health checks.
    generator = iter_embeddings(texts)

    def next_batch():
        try:
            return next(generator)
        except StopIteration:
            return _DONE

    embedded = 0
    while True:
        item = await run_in_threadpool(next_batch)
        if item is _DONE:
            break

        indices, embeddings = item
        batch_ids = [chunk_ids[i] for i in indices]
        await store_embeddings(db, batch_ids, embeddings)
        embedded += len(batch_ids)

    await db.execute(
        update(Repo).where(Repo.id == repo_id).values(status="ready", chunk_count=total_chunks)
    )
    await db.commit()

    logger.info("Repo %s: embedded %d chunks, status ready", repo_id, embedded)
    return {"embedded": embedded, "already_done": total_chunks - embedded, "status": "ready"}


async def _set_status(db: AsyncSession, repo_id: int, status: str, **fields) -> None:
    await db.execute(update(Repo).where(Repo.id == repo_id).values(status=status, **fields))
    await db.commit()


async def run_indexing_job(repo_id: int, url: str, github_token: str | None) -> None:
    """Clone, chunk and embed a repo. Runs detached from the HTTP request.

    Indexing can take tens of minutes on a rate-limited embedding account, far
    longer than any browser or proxy will hold a connection open. So the
    endpoint returns immediately and this runs in the background, writing its
    progress to the repo row for the client to poll.

    Opens its own session: the request's session is already closed by now.
    """
    async with async_session() as db:
        try:
            clone_result = await run_in_threadpool(clone_and_extract, url, github_token)
        except Exception as e:
            logger.exception("Clone failed for repo %s (%s)", repo_id, url)
            await _set_status(db, repo_id, "failed", error=_short(e) or "Failed to clone repository")
            return

        try:
            await _set_status(
                db,
                repo_id,
                "indexing",
                name=clone_result.name,
                owner=clone_result.owner,
                default_branch=clone_result.default_branch,
                file_count=len(clone_result.files),
                readme_content=clone_result.readme,
                file_tree=clone_result.file_tree,
                error=None,
            )

            all_chunks = []
            for file_info in clone_result.files:
                all_chunks.extend(
                    chunk_file(
                        content=file_info["content"],
                        file_path=file_info["path"],
                        language=file_info["language"],
                    )
                )

            if not all_chunks:
                await _set_status(db, repo_id, "failed", error="No indexable code files found")
                return

            db.add_all([
                Chunk(
                    repo_id=repo_id,
                    file_path=c["file_path"],
                    function_name=c.get("function_name"),
                    class_name=c.get("class_name"),
                    line_start=c["line_start"],
                    line_end=c["line_end"],
                    language=c["language"],
                    code_text=c["code_text"],
                )
                for c in all_chunks
            ])
            await db.commit()

            await embed_pending_chunks(db, repo_id)
            logger.info("Repo %s indexed: %d chunks", repo_id, len(all_chunks))
        except Exception as e:
            logger.exception("Indexing failed for repo %s (%s)", repo_id, url)
            await db.rollback()
            await _set_status(
                db, repo_id, "failed", error=_short(e) or "Indexing failed partway through"
            )


def _short(e: Exception, limit: int = 240) -> str:
    """A message safe to show a user: type and text, truncated, no internals."""
    msg = str(e).strip().replace("\n", " ")
    return f"{type(e).__name__}: {msg}"[:limit] if msg else type(e).__name__
