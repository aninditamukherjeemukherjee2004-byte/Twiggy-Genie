"""Speech APIs for the private worker. Audio is processed in memory."""

from typing import Literal

import httpx
from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field

from .config import Settings

MAX_AUDIO_BYTES = 4 * 1024 * 1024
AUDIO_FORMATS = {"audio/webm": "webm", "audio/mp4": "m4a", "audio/ogg": "ogg"}


class SpeechRequest(BaseModel):
    text: str = Field(min_length=1, max_length=1000)
    language: Literal["en", "hinglish"] = "en"


def voice_routes(cfg: Settings) -> APIRouter:
    router = APIRouter()

    @router.post("/transcribe")
    async def transcribe(request: Request) -> dict[str, str]:
        mime = request.headers.get("content-type", "").split(";")[0]
        if mime not in AUDIO_FORMATS:
            raise HTTPException(415, "Unsupported recording format")
        audio = bytearray()
        async for chunk in request.stream():
            if len(audio) + len(chunk) > MAX_AUDIO_BYTES:
                raise HTTPException(413, "Recording is too large")
            audio.extend(chunk)
        if not audio:
            raise HTTPException(422, "Recording is empty")
        try:
            async with httpx.AsyncClient(timeout=18) as client:
                result = await client.post(
                    "https://api.groq.com/openai/v1/audio/transcriptions",
                    headers={"Authorization": f"Bearer {cfg.groq_api_key.get_secret_value()}"},
                    files={"file": (f"recording.{AUDIO_FORMATS[mime]}", bytes(audio), mime)},
                    data={"model": "whisper-large-v3", "response_format": "verbose_json"},
                )
            result.raise_for_status()
            data = result.json()
            text = data["text"].strip()
        except httpx.HTTPStatusError as exc:
            status = exc.response.status_code
            if status == 429:
                raise HTTPException(429, "Free transcription limit reached") from exc
            if status in (400, 422):
                raise HTTPException(422, "This recording could not be transcribed") from exc
            raise HTTPException(503, "Transcription unavailable") from exc
        except (httpx.RequestError, ValueError, KeyError, AttributeError) as exc:
            raise HTTPException(503, "Transcription unavailable") from exc
        if not text or data.get("duration", 1) <= 0:
            raise HTTPException(422, "No speech detected")
        return {"text": text[:2000]}

    @router.post("/speak")
    async def speak(req: SpeechRequest) -> dict[str, str]:
        key = cfg.sarvam_api_key.get_secret_value()
        if not key:
            raise HTTPException(503, "Cloud voice unavailable")
        try:
            async with httpx.AsyncClient(timeout=12) as client:
                result = await client.post(
                    "https://api.sarvam.ai/text-to-speech",
                    headers={"api-subscription-key": key},
                    json={
                        "text": req.text,
                        "language_code": "hi-IN" if req.language == "hinglish" else "en-IN",
                        "model": "bulbul:v4-flash",
                        "output_audio_codec": "mp3",
                        "enable_preprocessing": True,
                    },
                )
            result.raise_for_status()
            audio = result.json()["audios"][0]
            if not isinstance(audio, str) or not audio:
                raise ValueError("Empty audio")
        except (httpx.HTTPError, ValueError, KeyError, IndexError, TypeError) as exc:
            raise HTTPException(503, "Cloud voice unavailable") from exc
        return {"audio": audio}

    return router
