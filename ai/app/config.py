from pathlib import Path

from pydantic import Field, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict

from .contracts import CONTRACT_DIGEST


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=Path(__file__).resolve().parents[1] / ".env",
        extra="ignore",
        hide_input_in_errors=True,
        str_strip_whitespace=True,
    )
    port: int = Field(default=8000, ge=1, le=65535)
    groq_api_key: SecretStr = Field(min_length=1)
    sarvam_api_key: SecretStr = SecretStr("")
    groq_model: str = Field(default="openai/gpt-oss-120b", min_length=1)
    groq_fast_model: str = Field(default="openai/gpt-oss-20b", min_length=1)
    embedding_model: str = Field(min_length=1)

    @property
    def contract_digest(self) -> str:
        return CONTRACT_DIGEST
