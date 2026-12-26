"""Exercise the speech provider request formats without using account credits."""

import httpx
from fastapi.testclient import TestClient

from app.config import Settings
from app.main import create_app


def test_speech_provider_contracts(monkeypatch):
    calls = []

    def provider(request):
        calls.append(request)
        if request.url.host == "api.groq.com":
            assert request.url.path == "/openai/v1/audio/transcriptions"
            assert b"whisper-large-v3" in request.content
            assert b'recording.webm' in request.content
            return httpx.Response(200, json={"text": " दो paneer rolls add करो। "})
        assert request.url.path == "/text-to-speech"
        assert b'"language_code":"hi-IN"' in request.content
        assert b'"output_audio_codec":"mp3"' in request.content
        return httpx.Response(200, json={"audios": ["dGVzdA=="]})

    original_client = httpx.AsyncClient
    monkeypatch.setattr(
        httpx, "AsyncClient",
        lambda **kwargs: original_client(transport=httpx.MockTransport(provider), **kwargs),
    )
    app = create_app(Settings(groq_api_key="test", sarvam_api_key="test", embedding_model="test"))
    with TestClient(app) as client:
        assert client.post("/transcribe", content=b"audio", headers={"content-type": "audio/webm"}).json() == {
            "text": "दो paneer rolls add करो।"
        }
        assert client.post("/speak", json={"text": "आपका order तैयार है।", "language": "hinglish"}).json() == {
            "audio": "dGVzdA=="
        }
        assert client.post("/transcribe", content=b"audio", headers={"content-type": "text/plain"}).status_code == 415
    assert len(calls) == 2


def test_exhausted_provider_limits(monkeypatch):
    def provider(request):
        return httpx.Response(429 if request.url.host == "api.groq.com" else 402)

    original_client = httpx.AsyncClient
    monkeypatch.setattr(
        httpx, "AsyncClient",
        lambda **kwargs: original_client(transport=httpx.MockTransport(provider), **kwargs),
    )
    app = create_app(Settings(groq_api_key="test", sarvam_api_key="test", embedding_model="test"))
    with TestClient(app) as client:
        response = client.post("/transcribe", content=b"audio", headers={"content-type": "audio/webm"})
        assert response.status_code == 429
        response = client.post("/speak", json={"text": "आपका cart", "language": "hinglish"})
        assert response.status_code == 503
