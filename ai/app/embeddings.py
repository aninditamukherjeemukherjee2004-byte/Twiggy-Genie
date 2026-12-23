"""Dense and sparse BM25 embedding generation using FastEmbed."""
from functools import lru_cache
from typing import Any


@lru_cache(maxsize=2)
def _dense_model(model_name: str) -> Any:
    from fastembed import TextEmbedding

    return TextEmbedding(model_name=model_name)


@lru_cache(maxsize=1)
def _sparse_model() -> Any:
    from fastembed import SparseTextEmbedding

    return SparseTextEmbedding(model_name="Qdrant/bm25")


def embed_texts(
    texts: list[str],
    model_name: str,
    expected_dim: int | None = None,
    dense_encoder: Any = None,
    sparse_encoder: Any = None,
) -> dict[str, Any]:
    """Generate dense and BM25 sparse vectors for normalized dish or query strings."""
    if not texts:
        return {"model": model_name, "dimensions": expected_dim or 0, "dense": [], "sparse": []}

    dense_model = dense_encoder or _dense_model(model_name)
    sparse_model = sparse_encoder or _sparse_model()

    dense_vectors = [list(map(float, vec)) for vec in dense_model.embed(texts)]
    sparse_vectors = [
        {"indices": [int(i) for i in vec.indices], "values": [float(v) for v in vec.values]}
        for vec in sparse_model.embed(texts)
    ]

    dim = len(dense_vectors[0])
    if expected_dim is not None and any(len(vec) != expected_dim for vec in dense_vectors):
        raise ValueError(f"Embedding dimension mismatch: expected {expected_dim}, got {dim}")

    return {
        "model": model_name,
        "dimensions": dim,
        "dense": dense_vectors,
        "sparse": sparse_vectors,
    }
