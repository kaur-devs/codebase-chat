import logging
import re

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException
from pydantic import BaseModel, field_validator
from sqlalchemy import select, text, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import async_session, get_db
from app.models.repo import Repo
from app.models.user import User
from app.routers.auth import get_current_user
from app.services.cloner import parse_github_url
from app.services.indexer import embed_pending_chunks, run_indexing_job
from app.services.retriever import invalidate_graph_cache
from app.utils.crypto import decrypt

logger = logging.getLogger(__name__)

router = APIRouter()

GITHUB_URL_PATTERN = re.compile(
    r"^https://github\.com/[a-zA-Z0-9\-_.]+/[a-zA-Z0-9\-_.]+/?(?:\.git)?$"
)


class IndexRepoRequest(BaseModel):
    url: str

    @field_validator("url")
    @classmethod
    def validate_github_url(cls, v: str) -> str:
        v = v.strip().rstrip("/")
        if not GITHUB_URL_PATTERN.match(v):
            raise ValueError("URL must be a valid GitHub repository (https://github.com/owner/repo)")
        return v


@router.post("/index", status_code=202)
async def index_repo(
    request: IndexRepoRequest,
    background: BackgroundTasks,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """Queue a repository for indexing and return immediately.

    Indexing takes minutes to tens of minutes, which no browser or proxy will
    wait for, so the real work runs in the background. Poll GET /repos/{id}
    for status and progress.
    """
    existing = await db.execute(
        select(Repo).where(Repo.url == request.url, Repo.user_id == user.id)
    )
    if existing.scalar_one_or_none():
        raise HTTPException(status_code=400, detail="Repository already indexed")

    github_token = None
    if user.access_token_encrypted:
        github_token = decrypt(user.access_token_encrypted)

    # owner/name come from the URL so the row exists before the clone starts;
    # the job overwrites them with what the clone actually reports.
    owner, name = parse_github_url(request.url)

    repo = Repo(
        user_id=user.id,
        url=request.url,
        name=name,
        owner=owner,
        status="queued",
    )
    db.add(repo)
    await db.commit()
    await db.refresh(repo)

    background.add_task(run_indexing_job, repo.id, request.url, github_token)

    return {
        "id": repo.id,
        "name": repo.name,
        "owner": repo.owner,
        "url": repo.url,
        "file_count": 0,
        "chunk_count": 0,
        "embedded_count": 0,
        "status": repo.status,
        "error": None,
        "created_at": repo.created_at.isoformat(),
    }


async def _embedded_count(db: AsyncSession, repo_id: int) -> int:
    result = await db.execute(
        text("SELECT count(embedding) FROM chunks WHERE repo_id = :repo_id"),
        {"repo_id": repo_id},
    )
    return result.scalar() or 0


async def _resume_job(repo_id: int, github_token: str | None, url: str) -> None:
    """Resume a partial index in the background, re-cloning only if needed."""
    async with async_session() as db:
        has_chunks = await db.execute(
            text("SELECT count(*) FROM chunks WHERE repo_id = :repo_id"), {"repo_id": repo_id}
        )
        if (has_chunks.scalar() or 0) == 0:
            # Nothing was ever chunked, so start the whole job over.
            await run_indexing_job(repo_id, url, github_token)
            return

        try:
            await embed_pending_chunks(db, repo_id)
        except Exception as e:
            logger.exception("Reindex failed for repo %s", repo_id)
            await db.rollback()
            await db.execute(
                update(Repo)
                .where(Repo.id == repo_id)
                .values(status="failed", error=f"{type(e).__name__}: {e}"[:240])
            )
            await db.commit()


@router.post("/{repo_id}/reindex", status_code=202)
async def reindex_repo(
    repo_id: int,
    background: BackgroundTasks,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    """Resume indexing for a repo that failed or stalled partway through.

    Embeds only the chunks still missing a vector, so nothing already done is
    re-cloned, re-chunked, or re-embedded. Returns immediately; poll
    GET /repos/{id} for progress.
    """
    repo = await db.get(Repo, repo_id)
    if not repo or repo.user_id != user.id:
        raise HTTPException(status_code=404, detail="Repository not found")

    if repo.status in ("queued", "indexing"):
        raise HTTPException(status_code=409, detail="Indexing is already in progress")

    pending = await db.execute(
        text("SELECT count(*) FROM chunks WHERE repo_id = :repo_id AND embedding IS NULL"),
        {"repo_id": repo_id},
    )
    pending_count = pending.scalar() or 0
    if pending_count == 0 and repo.status == "ready":
        return {"id": repo_id, "status": "ready", "pending": 0, "detail": "Already fully indexed"}

    github_token = None
    if user.access_token_encrypted:
        github_token = decrypt(user.access_token_encrypted)

    await db.execute(
        update(Repo).where(Repo.id == repo_id).values(status="indexing", error=None)
    )
    await db.commit()

    invalidate_graph_cache(repo_id)
    background.add_task(_resume_job, repo_id, github_token, repo.url)

    return {"id": repo_id, "status": "indexing", "pending": pending_count}


@router.get("/")
async def list_repos(
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    result = await db.execute(
        select(Repo).where(Repo.user_id == user.id).order_by(Repo.created_at.desc())
    )
    repos = result.scalars().all()

    # One grouped query for progress rather than one per repo.
    counts = await db.execute(
        text(
            "SELECT repo_id, count(*) AS total, count(embedding) AS embedded "
            "FROM chunks WHERE repo_id = ANY(:ids) GROUP BY repo_id"
        ),
        {"ids": [r.id for r in repos] or [0]},
    )
    progress = {row["repo_id"]: row for row in counts.mappings()}

    return [
        {
            "id": r.id,
            "name": r.name,
            "owner": r.owner,
            "url": r.url,
            "file_count": r.file_count,
            "chunk_count": r.chunk_count or (progress.get(r.id, {}).get("total") or 0),
            "embedded_count": progress.get(r.id, {}).get("embedded") or 0,
            "status": r.status,
            "error": r.error,
            "created_at": r.created_at.isoformat(),
        }
        for r in repos
    ]


@router.get("/{repo_id}")
async def get_repo(
    repo_id: int,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    repo = await db.get(Repo, repo_id)
    if not repo or repo.user_id != user.id:
        raise HTTPException(status_code=404, detail="Repository not found")

    total = await db.execute(
        text("SELECT count(*) FROM chunks WHERE repo_id = :repo_id"), {"repo_id": repo_id}
    )
    total_chunks = total.scalar() or 0

    return {
        "id": repo.id,
        "name": repo.name,
        "owner": repo.owner,
        "url": repo.url,
        "file_count": repo.file_count,
        "chunk_count": repo.chunk_count or total_chunks,
        "embedded_count": await _embedded_count(db, repo_id),
        "status": repo.status,
        "error": repo.error,
        "file_tree": repo.file_tree,
        "created_at": repo.created_at.isoformat(),
    }


@router.delete("/{repo_id}")
async def delete_repo(
    repo_id: int,
    db: AsyncSession = Depends(get_db),
    user: User = Depends(get_current_user),
):
    repo = await db.get(Repo, repo_id)
    if not repo or repo.user_id != user.id:
        raise HTTPException(status_code=404, detail="Repository not found")

    await db.delete(repo)
    await db.commit()
    invalidate_graph_cache(repo_id)
    return {"status": "deleted"}
