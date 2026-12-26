"""Estimates whether a model fits in the memory that is free right now."""
from dataclasses import dataclass
from pathlib import Path
from typing import Literal

GB = 10**9
# Compute buffers and runtime, on top of weights and context.
OVERHEAD = 500 * 10**6

Verdict = Literal["fast", "slow", "insufficient"]


@dataclass(frozen=True)
class ModelSpec:
    size: int
    layers: int
    kv_heads: int
    head_dim: int


# Models worth considering that may not be downloaded yet. The model server has
# no internet access, so their size cannot be looked up at runtime.
CATALOG = {
    "qwen3:1.7b": ModelSpec(int(1.4 * GB), 28, 8, 128),
    "qwen3:4b": ModelSpec(int(2.5 * GB), 36, 8, 128),
    "qwen3:8b": ModelSpec(int(5.2 * GB), 36, 8, 128),
    "qwen3:14b": ModelSpec(int(9.3 * GB), 40, 8, 128),
    "qwen3:32b": ModelSpec(int(20 * GB), 64, 8, 128),
}


def spec_from_info(size: int, info: dict) -> ModelSpec:
    arch = info.get("general.architecture", "")
    heads = info.get(f"{arch}.attention.head_count") or 1
    return ModelSpec(
        size=size,
        layers=info.get(f"{arch}.block_count", 0),
        kv_heads=info.get(f"{arch}.attention.head_count_kv") or heads,
        head_dim=info.get(f"{arch}.attention.key_length")
        or info.get(f"{arch}.embedding_length", 0) // heads,
    )


def required_bytes(spec: ModelSpec, context: int, parallel: int) -> int:
    # Key and value, 2 bytes each (f16), for every context token of every slot.
    kv_cache = 2 * 2 * spec.layers * spec.kv_heads * spec.head_dim * context * parallel
    return spec.size + kv_cache + OVERHEAD


def verdict(required: int, free_vram: int, free_ram: int) -> Verdict:
    if required <= free_vram:
        return "fast"
    if required <= free_vram + free_ram:
        return "slow"
    return "insufficient"


def available_ram(meminfo: Path = Path("/proc/meminfo")) -> int:
    for line in meminfo.read_text().splitlines():
        if line.startswith("MemAvailable:"):
            return int(line.split()[1]) * 1024
    raise RuntimeError("MemAvailable not found")
