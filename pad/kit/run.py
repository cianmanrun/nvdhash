"""Build and inspect a local GGUF model from one JSON configuration."""

import argparse
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent
COUNTER = ROOT / "tools" / "count.mjs"
COMMON = {"method", "base", "output", "llama_cpp", "quantizer", "quantization",
          "converter_python", "enable_thinking", "system_prompt"}
TRAINING = dict(epochs=1, rank=8, learning_rate=0.0002, max_length=256,
                max_steps=2**31 - 1, seed=17)


def configure(path):
    cfg = json.loads(path.read_text(encoding="utf-8-sig"))
    if not isinstance(cfg, dict) or cfg.get("method") not in ("merge", "lora"):
        raise ValueError("The method must be merge or lora.")
    merging = cfg["method"] == "merge"
    allowed = COMMON | ({"ratio", "other"} if merging else TRAINING.keys() | {"data"})
    if extra := cfg.keys() - allowed:
        raise ValueError(f"Unrecognized settings: {', '.join(sorted(extra))}.")
    if cfg.get("quantization") not in ("Q4_K_M", "Q8_0"):
        raise ValueError("Quantization must be Q4_K_M or Q8_0.")
    if type(cfg.setdefault("enable_thinking", False)) is not bool:
        raise ValueError("enable_thinking must be a Boolean.")
    if "system_prompt" in cfg and (not isinstance(cfg["system_prompt"], str)
                                   or not cfg["system_prompt"].strip()):
        raise ValueError("system_prompt must contain text.")
    if merging:
        if type(cfg.get("ratio")) not in (int, float) or not 0 < cfg["ratio"] < 1:
            raise ValueError("The second checkpoint ratio must be strictly between zero and one.")
    else:
        cfg = TRAINING | cfg
        for key in ("rank", "max_length", "max_steps", "epochs", "seed"):
            if type(cfg[key]) is not int or not (0 if key == "seed" else 1) <= cfg[key] < 2**31:
                raise ValueError(f"The integer setting {key} is invalid.")
        if type(cfg["learning_rate"]) not in (int, float) or not 0 < cfg["learning_rate"] <= 1:
            raise ValueError("The learning rate must be positive and at most one.")
    cfg.setdefault("converter_python", sys.executable)
    paths = ["base", "output", "llama_cpp", "quantizer", "converter_python",
             "other" if merging else "data"]
    for key in paths:
        if not isinstance(cfg.get(key), str) or not cfg[key].strip():
            raise ValueError(f"A local path is required for {key}.")
        # Resolving symlinks would bypass the converter's virtual environment.
        cfg[key] = (path.parent / Path(cfg[key]).expanduser()).absolute()
        if key == "output":
            if cfg[key].exists():
                raise ValueError("Select a new output directory for each run.")
        elif key in ("base", "other", "llama_cpp"):
            if not cfg[key].is_dir():
                raise ValueError(f"The directory specified by {key} is unavailable.")
        elif not cfg[key].is_file():
            raise ValueError(f"The file specified by {key} is unavailable.")
    if not (cfg["llama_cpp"] / "convert_hf_to_gguf.py").is_file():
        raise ValueError("The llama.cpp checkout lacks convert_hf_to_gguf.py.")
    if not shutil.which("node") or not COUNTER.is_file():
        raise ValueError("Node.js and the bundled model counter are required.")
    return cfg


def count(model):
    try:
        output = subprocess.check_output(["node", COUNTER, model], text=True, stderr=subprocess.PIPE)
    except subprocess.CalledProcessError as exc:
        raise ValueError(exc.stderr.strip() or "The model counter failed.") from exc
    report = json.loads(output)
    if not re.fullmatch(r"[1-9][0-9]*", report["params"]) or not re.fullmatch(
        r"[0-9a-f]{64}", report["commitment"]
    ):
        raise ValueError("The model counter returned an invalid result.")
    return report


def build(cfg):
    os.environ.update(HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1", HF_HUB_DISABLE_TELEMETRY="1",
                      TOKENIZERS_PARALLELISM="false", OMP_NUM_THREADS="2", MKL_NUM_THREADS="2",
                      OPENBLAS_NUM_THREADS="2", PYTHONUTF8="1")
    if cfg["method"] == "merge":
        os.environ["CUDA_VISIBLE_DEVICES"] = ""
    from checkpoints import merge, write_json

    output = cfg["output"]
    output.mkdir(mode=0o700, parents=True, exist_ok=False)
    with tempfile.TemporaryDirectory(dir=output) as folder:
        tmp = Path(folder)
        merged, raw, final = tmp / "merged", tmp / "model-f16.gguf", tmp / "model.gguf"
        merged.mkdir()
        if cfg["method"] == "merge":
            merge(cfg, merged)
        else:
            from train import train
            source = tmp / "input"
            source.mkdir()
            train(cfg, source, merged)
        env = dict(os.environ, CUDA_VISIBLE_DEVICES="")
        subprocess.run([cfg["converter_python"], ROOT / "converter.py", cfg["llama_cpp"] / "convert_hf_to_gguf.py",
                        merged, "--outfile", raw, "--outtype", "f16"], env=env, check=True)
        subprocess.run([cfg["quantizer"], raw, final, cfg["quantization"], "2"], env=env, check=True)
        report = count(final)
        final.rename(output / final.name)
        write_json(output / "report.json", report)
    print(f"Parameters and fixed whole-token supply: {report['params']}")
    print(f"Commitment: {report['commitment']}")
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("config", type=Path, help="Local JSON configuration file")
    try:
        build(configure(parser.parse_args().config))
    except (OSError, ValueError, RuntimeError, KeyError, subprocess.CalledProcessError) as error:
        sys.exit(f"Build failed: {error}")
