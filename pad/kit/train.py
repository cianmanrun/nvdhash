"""Supervised single-turn chat tuning with answer-only labels."""

import json
import random

import torch

from checkpoints import stage


def examples(path, tokenizer, limit):
    samples = []
    if tokenizer.eos_token_id is None:
        raise ValueError("The tokenizer must define an end-of-sequence token.")
    with path.open(encoding="utf-8-sig") as file:
        for line, text in enumerate(file, start=1):
            if not text.strip():
                continue
            try:
                row = json.loads(text)
                question, answer = row["question"], row["answer"]
                if not all(isinstance(v, str) and v.strip() for v in (question, answer)):
                    raise ValueError
            except (ValueError, TypeError, KeyError):
                raise ValueError(f"Invalid question or answer on line {line}.") from None
            prompt = tokenizer.apply_chat_template(
                [{"role": "user", "content": question}], add_generation_prompt=True, tokenize=True
            )
            target = tokenizer.encode(answer, add_special_tokens=False)
            if not target:
                raise ValueError(f"The answer on line {line} has no tokens.")
            if target[-1] != tokenizer.eos_token_id:
                target.append(tokenizer.eos_token_id)
            if len(prompt) + len(target) > limit:
                raise ValueError(f"Line {line} exceeds max_length including the chat template.")
            samples.append((prompt + target, [-100] * len(prompt) + target))
    if not samples:
        raise ValueError("The training file contains no questions.")
    return samples


def train(cfg, source, dest, device="cuda"):
    from peft import LoraConfig, TaskType, get_peft_model
    from transformers import AutoModelForCausalLM, AutoTokenizer

    gpu = device == "cuda"
    if gpu and not torch.cuda.is_available():
        raise ValueError("LoRA requires a CUDA device. Use the merge method for CPU execution.")
    dtype = torch.float32
    if gpu:
        dtype = torch.bfloat16 if torch.cuda.is_bf16_supported() else torch.float16
    rng = random.Random(cfg["seed"])
    torch.manual_seed(cfg["seed"])
    stage(cfg["base"], source, cfg["enable_thinking"], cfg.get("system_prompt"))
    local = dict(local_files_only=True, trust_remote_code=False)
    tok = AutoTokenizer.from_pretrained(source, **local)
    samples = examples(cfg["data"], tok, cfg["max_length"])
    base, info = AutoModelForCausalLM.from_pretrained(
        source, use_safetensors=True, torch_dtype=dtype, output_loading_info=True, **local
    )
    if any(info.get(k) for k in ("missing_keys", "unexpected_keys", "mismatched_keys", "error_msgs")):
        raise ValueError("The checkpoint does not match its configured model.")
    adapter = LoraConfig(
        task_type=TaskType.CAUSAL_LM, r=cfg["rank"], lora_alpha=2 * cfg["rank"],
        target_modules=["q_proj", "k_proj", "v_proj", "o_proj"],
    )
    model = get_peft_model(base, adapter).to(device).train()
    model.gradient_checkpointing_enable(gradient_checkpointing_kwargs={"use_reentrant": False})
    params = [p for p in model.parameters() if p.requires_grad]
    optimizer = torch.optim.AdamW(params, lr=cfg["learning_rate"], weight_decay=0)
    scaler = torch.amp.GradScaler("cuda", enabled=dtype == torch.float16, init_scale=1024)
    steps = min(cfg["epochs"] * len(samples), cfg["max_steps"])
    count = 0
    for _ in range(cfg["epochs"]):
        rng.shuffle(samples)
        for tokens, labels in samples:
            optimizer.zero_grad(set_to_none=True)
            with torch.autocast(device, dtype=dtype, enabled=gpu):
                loss = model(input_ids=torch.tensor([tokens], device=device),
                             labels=torch.tensor([labels], device=device), use_cache=False).loss
            if not torch.isfinite(loss):
                raise ValueError("Training produced a non-finite loss.")
            scaler.scale(loss).backward()
            scaler.unscale_(optimizer)
            torch.nn.utils.clip_grad_norm_(params, 1.0, error_if_nonfinite=not scaler.is_enabled())
            scaler.step(optimizer)
            scaler.update()
            count += 1
            if count == 1 or count % 10 == 0 or count == steps:
                print(f"Step {count}/{steps}, loss {loss.item():.5f}", flush=True)
            if count == steps:
                break
        if count == steps:
            break
    if not any(p.detach().count_nonzero().item() for k, p in model.named_parameters() if "lora_B" in k):
        raise ValueError("Training produced no adapter updates. Check the data and learning rate.")
    if gpu:
        print(f"Peak allocated GPU memory: {torch.cuda.max_memory_allocated() / 2**20:.1f} MiB")
    model.gradient_checkpointing_disable()
    # Merge on the CPU in float32 so small updates survive until final conversion.
    merged = model.cpu().float().merge_and_unload(safe_merge=True)
    merged.save_pretrained(dest, safe_serialization=True, max_shard_size="2GB")
    tok.save_pretrained(dest)
