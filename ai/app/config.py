from pathlib import Path

from pydantic import AnyHttpUrl, SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(
        env_file=Path(__file__).resolve().parents[1] / ".env",
        hide_input_in_errors=True,
    )
    client_origin: AnyHttpUrl
    mcp_url: AnyHttpUrl
    openai_api_key: SecretStr
    openai_model: str
    openai_agents_disable_tracing: bool = True
