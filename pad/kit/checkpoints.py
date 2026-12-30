"""Read local safetensors checkpoints and combine compatible models on the CPU."""

import json
import re
import shutil

import torch
from safetensors import safe_open
from safetensors.torch import save_file
from tokenizers import Tokenizer

INDEX = "model.safetensors.index.json"
STRUCTURE = (
    "model_type", "architectures", "vocab_size", "hidden_size", "intermediate_size",
    "num_hidden_layers", "num_attention_heads", "num_key_value_heads", "head_dim",
    "tie_word_embeddings", "hidden_act", "rope_theta", "rope_scaling",
    "attention_bias", "rms_norm_eps", "sliding_window", "layer_types",
)
FILES = (
    "config.json", "tokenizer_config.json", "tokenizer.json", "vocab.json",
    "merges.txt", "special_tokens_map.json", "added_tokens.json", "generation_config.json",
)


def read_json(path):
    return json.loads(path.read_text(encoding="utf-8-sig"))


def write_json(path, obj):
    path.write_text(json.dumps(obj, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def inspect(root):
    config = read_json(root / "config.json")
    tokenizer = read_json(root / "tokenizer_config.json")
    if "auto_map" in config or "auto_map" in tokenizer or "quantization_config" in config:
        raise ValueError("Only native, unquantized Transformers checkpoints are supported.")
    if not (root / "tokenizer.json").is_file():
        raise ValueError("A fast tokenizer.json file is required.")
    single = root / "model.safetensors"
    index = root / INDEX
    if single.is_file() == index.is_file():
        raise ValueError("Provide either model.safetensors or an indexed safetensors checkpoint.")
    expected = read_json(index)["weight_map"] if index.is_file() else None
    files = set(expected.values()) if expected is not None else {single.name}
    tensors = {}
    for name in sorted(files):
        if not re.fullmatch(r"[A-Za-z0-9_-]+\.safetensors", name):
            raise ValueError("Each shard must be a local safetensors filename.")
        with safe_open(root / name, framework="pt", device="cpu") as file:
            for key in file.keys():
                part = file.get_slice(key)
                if key in tensors or part.get_dtype() not in {"F16", "BF16", "F32"}:
                    raise ValueError(f"Duplicate or unsupported tensor: {key}.")
                tensors[key] = (name, part.get_shape())
    if not tensors or expected is not None and expected != {k: t[0] for k, t in tensors.items()}:
        raise ValueError("The safetensors index does not match the shard contents.")
    return config, tensors


def copy_metadata(root, dest, thinking, system=None):
    for name in FILES:
        if (root / name).is_file():
            shutil.copyfile(root / name, dest / name)
    path = dest / "tokenizer_config.json"
    meta = read_json(path)
    template = root / "chat_template.jinja"
    chat = template.read_text(encoding="utf-8") if template.is_file() else meta.get("chat_template")
    if not isinstance(chat, str) or not chat.strip():
        raise ValueError("The first checkpoint must have a single chat template.")
    if "enable_thinking" in chat:
        chat = "{% set enable_thinking = " + str(thinking).lower() + " %}" + chat
    if system:
        value = json.dumps(system, ensure_ascii=False)
        chat = ("{% if messages[0]['role'] != 'system' %}"
                "{% set messages = [{'role': 'system', 'content': " + value +
                "}] + messages %}{% endif %}" + chat)
    meta["chat_template"] = chat
    write_json(path, meta)


def stage(root, dest, thinking, system=None):
    # Restrict the loader to a clean directory without adapters, Python or pickle files.
    _, tensors = inspect(root)
    copy_metadata(root, dest, thinking, system)
    for name in {t[0] for t in tensors.values()}:
        shutil.copyfile(root / name, dest / name)
    if (root / INDEX).is_file():
        shutil.copyfile(root / INDEX, dest / INDEX)


def compatible(base, other):
    first, a = inspect(base)
    second, b = inspect(other)
    for field in STRUCTURE:
        if first.get(field) != second.get(field):
            raise ValueError(f"The checkpoints differ in {field}.")
    if a.keys() != b.keys() or any(a[k][1] != b[k][1] for k in a):
        raise ValueError("Tensor names and shapes must match.")
    if Tokenizer.from_file(str(base / "tokenizer.json")).get_vocab() != (
        Tokenizer.from_file(str(other / "tokenizer.json")).get_vocab()
    ):
        raise ValueError("The token-to-ID mappings differ.")
    return a, b


@torch.no_grad()
def merge(cfg, dest):
    base, other = cfg["base"], cfg["other"]
    a, b = compatible(base, other)
    copy_metadata(base, dest, cfg["enable_thinking"], cfg.get("system_prompt"))
    changed = 0
    total = 0
    for name in sorted({t[0] for t in a.values()}):
        out = {}
        with safe_open(base / name, framework="pt", device="cpu") as left:
            for key in left.keys():
                x = left.get_tensor(key)
                with safe_open(other / b[key][0], framework="pt", device="cpu") as right:
                    y = right.get_tensor(key)
                    z = torch.lerp(x.float(), y.float(), float(cfg["ratio"])).to(x.dtype)
                if not torch.isfinite(z).all():
                    raise ValueError(f"Non-finite values in {key}.")
                changed += int(not torch.equal(x, z))
                total += z.numel() * z.element_size()
                out[key] = z
        save_file(out, dest / name, metadata={"format": "pt"})
    if not changed:
        raise ValueError("The merge did not change any weights at the original precision.")
    if (base / INDEX).is_file():
        write_json(dest / INDEX, {"metadata": {"total_size": total},
                                   "weight_map": {k: t[0] for k, t in a.items()}})
    print(f"Changed {changed} of {len(a)} tensors before conversion.", flush=True)
