from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    ollama_url: str = "http://localhost:11434"
    database_url: str = "postgresql://privateai:change-me@localhost:5432/privateai"
    chat_model: str = "qwen2.5:3b"
    embed_model: str = "bge-m3"
    system_prompt: str = "Bạn là trợ lý AI nội bộ của công ty."


settings = Settings()
