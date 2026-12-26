"""Private FastAPI worker for intent extraction, embeddings, and grounded generation."""
import logging
from typing import Any, Literal

from fastapi import FastAPI, HTTPException
import httpx
from pydantic import BaseModel, Field

from .config import Settings
from .contracts import CONTRACT_DIGEST
from .embeddings import embed_texts
from .generate import generate_grounded_reply
from .interpret import InterpretationError, interpret_turn
from .voice import voice_routes

logger = logging.getLogger(__name__)


class EmbedRequest(BaseModel):
    texts: list[str] = Field(min_length=1, max_length=200)
    expected_dimensions: int | None = Field(default=None, ge=1)


class InterpretRequest(BaseModel):
    user_text: str = Field(min_length=1, max_length=2000)
    context: dict[str, Any] = Field(default_factory=dict)


class GenerateRequest(BaseModel):
    query: str = Field(min_length=1, max_length=500)
    evidence: list[dict[str, Any]] = Field(default_factory=list, max_length=50)
    language: Literal["en", "hinglish"] = "en"
    suggestion_context: dict[str, Any] | None = None


def create_app(settings: Settings | None = None) -> FastAPI:
    app = FastAPI(title="Twiggy Genie AI Worker", version="1.0.0")
    cfg = settings or Settings()
    app.include_router(voice_routes(cfg))

    @app.get("/health")
    def health() -> dict[str, str]:
        return {
            "status": "ok",
            "contract_digest": CONTRACT_DIGEST,
            "groq_model": cfg.groq_model,
            "groq_fast_model": cfg.groq_fast_model,
            "embedding_model": cfg.embedding_model,
        }

    @app.post("/embed")
    def embed(req: EmbedRequest) -> dict[str, Any]:
        try:
            return embed_texts(
                req.texts,
                model_name=cfg.embedding_model,
                expected_dim=req.expected_dimensions,
            )
        except Exception as exc:
            raise HTTPException(status_code=503, detail=str(exc)) from exc

    @app.post("/interpret")
    def interpret(req: InterpretRequest) -> dict[str, Any]:
        try:
            intent = interpret_turn(
                req.user_text,
                req.context,
                api_key=cfg.groq_api_key.get_secret_value(),
                model=cfg.groq_fast_model,
                fallback_model=cfg.groq_model,
            )
            return {"intent": intent, "contract_digest": CONTRACT_DIGEST}
        except InterpretationError as exc:
            logger.warning("Interpretation validation failed: %s", exc)
            raise HTTPException(status_code=422, detail=str(exc)) from exc
        except httpx.HTTPStatusError as exc:
            logger.error("Groq /interpret HTTP %s", exc.response.status_code)
            status = 429 if exc.response.status_code == 429 else 503
            headers = {"Retry-After": exc.response.headers.get("retry-after", "10")}
            raise HTTPException(status_code=status, detail="Interpreter unavailable", headers=headers) from exc
        except Exception as exc:
            logger.exception("Unexpected error in /interpret: %s", exc)
            raise HTTPException(status_code=503, detail=str(exc)) from exc

    @app.post("/generate")
    def generate(req: GenerateRequest) -> dict[str, Any]:
        return generate_grounded_reply(
            req.query,
            req.evidence,
            api_key=cfg.groq_api_key.get_secret_value(),
            model=cfg.groq_model,
            language=req.language,
            suggestion_context=req.suggestion_context,
        )

    return app


if __name__ == "__main__":
    import uvicorn

    cfg = Settings()
    uvicorn.run(create_app(cfg), host="127.0.0.1", port=cfg.port)
