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
    gemini_api_key: SecretStr = Field(min_length=1)
    gemini_model: str = Field(min_length=1)
    embedding_model: str = Field(min_length=1)

    @property
    def contract_digest(self) -> str:
        return CONTRACT_DIGEST
