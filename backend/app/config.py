from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    mongodb_uri: str
    mongodb_database: str = "study_notetaker"
    deepseek_api_key: str = ""
    deepseek_model: str = "deepseek-flash"
    deepseek_base_url: str = "https://api.deepseek.com"
    deepgram_api_key: str = ""
    tavily_api_key: str = ""
    max_transcript_chars: int = 600_000
    max_fact_check_chars: int = 120_000
    max_fact_check_claims: int = 5
    transcript_write_batch_size: int = 20
    transcript_write_flush_seconds: float = 1.0
    ai_request_timeout_seconds: float = 120.0

    model_config = SettingsConfigDict(env_file=".env", extra="ignore")


settings = Settings()
