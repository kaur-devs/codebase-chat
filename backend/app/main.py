import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from sqlalchemy import text, update
from sqlalchemy.exc import SQLAlchemyError

from app.config import settings
from app.database import async_session
from app.models.repo import Repo
from app.routers import auth, repos, chat

logger = logging.getLogger(__name__)

INTERRUPTED_MESSAGE = (
    "Indexing was interrupted when the server restarted. "
    "Resume to continue from where it stopped."
)


async def reset_interrupted_indexing() -> None:
    """Mark repos left mid-index by a server restart as failed.

    Indexing runs as an in-process BackgroundTask, so no job survives the
    process that started it. Any repo still sitting in 'queued' or 'indexing'
    when we boot is therefore stale by definition -- nothing is working on it
    and nothing ever will. Left alone it deadlocks: POST /repos/{id}/reindex
    rejects those two statuses with a 409, so the one path that could rescue
    it refuses to run.

    Flipping them to 'failed' re-opens that path. No embedding work is lost;
    the resume job only embeds chunks whose vector is still NULL.
    """
    try:
        async with async_session() as db:
            result = await db.execute(
                update(Repo)
                .where(Repo.status.in_(("queued", "indexing")))
                .values(status="failed", error=INTERRUPTED_MESSAGE)
            )
            await db.commit()
            if result.rowcount:
                logger.info(
                    "Reset %d interrupted repo(s) to 'failed'", result.rowcount
                )
    except Exception:
        # A database that is down must not stop the app from booting; the
        # static endpoints still work and the reset retries on next start.
        logger.exception("Could not reset interrupted repos at startup")


@asynccontextmanager
async def lifespan(app: FastAPI):
    await reset_interrupted_indexing()
    yield


app = FastAPI(title="Codebase Chat", version="0.1.0", lifespan=lifespan)


class CatchUnhandledErrors:
    """Return unhandled exceptions as JSON so CORS headers survive.

    Starlette's own ServerErrorMiddleware sits *outside* CORSMiddleware, so a
    500 raised from a route bypasses CORS entirely and arrives at the browser
    with no Access-Control-Allow-Origin header. The browser then refuses to
    hand the response to JavaScript and fetch() rejects with a bare
    "Failed to fetch", hiding whatever the server actually said.

    Catching here -- inside CORS -- means the error response goes back out
    through CORSMiddleware and the frontend can read it.

    Written as raw ASGI rather than BaseHTTPMiddleware so it does not buffer
    or interfere with the SSE stream from POST /chat/.
    """

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        response_started = False

        async def wrapped_send(message):
            nonlocal response_started
            if message["type"] == "http.response.start":
                response_started = True
            await send(message)

        try:
            await self.app(scope, receive, wrapped_send)
        except Exception as exc:
            logger.exception(
                "Unhandled error on %s %s",
                scope.get("method"),
                scope.get("path"),
            )
            if response_started:
                # Headers are already on the wire; we cannot replace them.
                raise
            # OSError covers the raw socket failures that surface when the
            # database host is unreachable: ConnectionRefusedError when it
            # refuses, and gaierror when DNS has no record for it at all --
            # which is exactly what a paused Supabase project looks like.
            if isinstance(exc, (SQLAlchemyError, OSError)):
                detail = "Database unavailable. The server could not reach its database."
            else:
                detail = "Internal server error."
            await JSONResponse(status_code=500, content={"detail": detail})(
                scope, receive, send
            )


# Order matters. add_middleware prepends, so the LAST one added is the
# outermost. CORS must wrap the error catcher, not the other way round.
app.add_middleware(CatchUnhandledErrors)
app.add_middleware(
    CORSMiddleware,
    allow_origins=[settings.frontend_url],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth.router, prefix="/auth", tags=["auth"])
app.include_router(repos.router, prefix="/repos", tags=["repos"])
app.include_router(chat.router, prefix="/chat", tags=["chat"])


@app.get("/health")
async def health():
    """Liveness only: is the process up? Never touches the database.

    Kept free of dependencies so a platform health check cannot restart the
    service over a database blip. For "can this app actually serve traffic?",
    and for the keep-alive ping, use /health/db.
    """
    return {"status": "ok"}


@app.get("/health/db")
async def health_db():
    """Readiness: can we actually reach Postgres?

    Also the endpoint the keep-alive pinger should hit. Supabase pauses a free
    project after about a week with no database activity, and /health issues
    no query at all -- so pinging /health would keep the web service warm
    while the database quietly pauses underneath it. This one runs a real
    query, which counts as activity.
    """
    try:
        async with async_session() as db:
            await db.execute(text("SELECT 1"))
        return {"status": "ok", "database": "ok"}
    except Exception:
        logger.exception("Database health check failed")
        return JSONResponse(
            status_code=503,
            content={"status": "degraded", "database": "unreachable"},
        )
