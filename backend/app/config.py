from pydantic_settings import BaseSettings


class Settings(BaseSettings):
    ollama_url: str = "http://localhost:11434"
    database_url: str = "postgresql://privateai:change-me@localhost:5432/privateai"
    chat_model: str = "qwen2.5:3b"
    embed_model: str = "bge-m3"
    system_prompt: str = "Bạn là trợ lý AI nội bộ của công ty."

    # Quota periods start at midnight in this timezone.
    timezone: str = "Asia/Ho_Chi_Minh"

    cookie_secure: bool = True
    session_idle_minutes: int = 60
    session_max_hours: int = 12
    login_max_failures: int = 5
    login_window_minutes: int = 15

    ollama_num_parallel: int = 1
    gateway_queue_timeout: float = 60
    model_context: int = 4096
    max_output_tokens: int = 1024
    gpu_vram_gb: float = 0

    documents_dir: str = "/data/documents"
    sources_dir: str = "/sources"
    sync_times: str = "12:00,18:00"
    max_upload_mb: int = 50
    extract_timeout: float = 900
    rag_top_k: int = 5
    rag_min_score: float = 0.5

    conversation_days: int = 90

    # Where people open the application, for links in messages.
    app_url: str = "http://localhost:8080"
    # Empty means that monitoring or n8n is not installed. The rest works without them.
    prometheus_url: str = ""
    loki_url: str = ""
    n8n_url: str = ""
    # Alertmanager to this API, n8n to this API, and this application to n8n.
    alert_token: str = ""
    automation_token: str = ""
    webhook_token: str = ""


settings = Settings()
