"""CPU-only tests with random local weights and a minimal GGUF fixture."""

import os
import ast
import re
import struct
import sys
import tempfile
import unittest
from zipfile import ZipFile
from pathlib import Path

os.environ.update(CUDA_VISIBLE_DEVICES="", OMP_NUM_THREADS="2", OPENBLAS_NUM_THREADS="2",
                  MKL_NUM_THREADS="2", HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1",
                  HF_HUB_DISABLE_TELEMETRY="1", TOKENIZERS_PARALLELISM="false")
import torch
from safetensors.torch import load_file, save_file
from tokenizers import Tokenizer, models, pre_tokenizers

from checkpoints import INDEX, compatible, inspect, merge, read_json, stage, write_json
from converter import local_only, reject_pickle
from run import ROOT, TRAINING, configure, count
from tools.pack import FILES, pack
from train import examples, train


def gguf():
    def string(value):
        return struct.pack("<Q", len(value)) + value

    header = struct.pack("<4sIQQ", b"GGUF", 3, 2, 1)
    header += string(b"general.architecture") + struct.pack("<I", 8) + string(b"llama")
    header += string(b"z") + struct.pack("<IQQIQ", 2, 2, 3, 0, 0)
    header += string(b"a") + struct.pack("<IQIQ", 1, 2, 0, 32)
    return header + bytes(-len(header) % 32) + struct.pack("<6f8x2f", *range(8))


def tokenizer(root):
    tok = Tokenizer(models.WordLevel({"<unk>": 0, "<end>": 1, "blue": 2, "sky": 3},
                                     unk_token="<unk>"))
    tok.pre_tokenizer = pre_tokenizers.WhitespaceSplit()
    tok.save(str(root / "tokenizer.json"))
    write_json(root / "tokenizer_config.json", {
        "tokenizer_class": "PreTrainedTokenizerFast", "eos_token": "<end>", "unk_token": "<unk>",
        "chat_template": "{% for m in messages %}{{ m.content }} {% endfor %}"
                         "{% if enable_thinking %}think {% endif %}",
    })


class KitTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory(dir=ROOT)
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.left, self.right, self.dest = [self.root / name for name in ("a", "b", "out")]
        self.dest.mkdir()
        for root, value in [(self.left, 0.0), (self.right, 4.0)]:
            root.mkdir()
            tokenizer(root)
            write_json(root / "config.json", {"model_type": "qwen2"})
            save_file({"x": torch.full((3, 4), value)}, root / "model.safetensors")
        self.cfg = dict(base=self.left, other=self.right, ratio=0.25, enable_thinking=False)

    def test_merge(self):
        merge(self.cfg, self.dest)
        self.assertTrue(torch.equal(load_file(self.dest / "model.safetensors")["x"], torch.ones(3, 4)))
        self.assertEqual(load_file(self.left / "model.safetensors")["x"].sum(), 0)

    def test_shards(self):
        (self.left / "model.safetensors").rename(self.left / "part-1.safetensors")
        save_file({"y": torch.zeros(2)}, self.left / "part-2.safetensors")
        write_json(self.left / INDEX, {"weight_map": {"x": "part-1.safetensors", "y": "part-2.safetensors"}})
        save_file({"x": torch.full((3, 4), 4.), "y": torch.ones(2)}, self.right / "model.safetensors")
        merge(self.cfg, self.dest)
        self.assertEqual(read_json(self.dest / INDEX)["metadata"]["total_size"], 56)
        self.assertEqual(load_file(self.dest / "part-2.safetensors")["y"][0], 0.25)

    def test_incompatible(self):
        for field in ("model_type", "num_attention_heads", "rope_theta"):
            write_json(self.right / "config.json", {"model_type": "qwen2", field: 3})
            with self.assertRaisesRegex(ValueError, field):
                compatible(self.left, self.right)
        write_json(self.right / "config.json", {"model_type": "qwen2"})
        save_file({"x": torch.ones(3)}, self.right / "model.safetensors")
        with self.assertRaisesRegex(ValueError, "shapes"):
            compatible(self.left, self.right)
        save_file({"x": torch.ones(3, 4)}, self.right / "model.safetensors")
        Tokenizer(models.WordLevel({"sky": 0})).save(str(self.right / "tokenizer.json"))
        with self.assertRaisesRegex(ValueError, "mappings"):
            compatible(self.left, self.right)

    def test_unchanged_and_nan(self):
        with self.assertRaisesRegex(ValueError, "did not change"):
            merge(self.cfg | {"other": self.left}, self.dest)
        save_file({"x": torch.full((3, 4), float("nan"))}, self.right / "model.safetensors")
        with self.assertRaisesRegex(ValueError, "Non-finite"):
            merge(self.cfg, self.dest)

    def test_data_only(self):
        (self.left / "pytorch_model.bin").write_bytes(b"untrusted")
        (self.left / "adapter_config.json").write_text("{}")
        stage(self.left, self.dest, False)
        self.assertFalse((self.dest / "pytorch_model.bin").exists())
        self.assertFalse((self.dest / "adapter_config.json").exists())
        (self.left / "model.safetensors").rename(self.left / "unused.safetensors")
        with self.assertRaises(ValueError):
            inspect(self.left)
        for name in ("../unused.safetensors", "pytorch_model.bin", "C:/fake.safetensors"):
            write_json(self.left / INDEX, {"weight_map": {"x": name}})
            with self.assertRaisesRegex(ValueError, "local safetensors"):
                inspect(self.left)
        write_json(self.right / "config.json", {"auto_map": {}})
        with self.assertRaisesRegex(ValueError, "native"):
            inspect(self.right)
        loader = local_only(lambda **kwargs: kwargs)
        self.assertEqual(loader(trust_remote_code=True, local_files_only=False),
                         dict(trust_remote_code=False, local_files_only=True))
        with self.assertRaisesRegex(ValueError, "disabled"):
            reject_pickle()

    def test_config(self):
        (self.root / "convert_hf_to_gguf.py").touch()
        cfg = dict(method="merge", ratio=0.3, base="a", other="b", output="new",
                   llama_cpp=".", quantizer=sys.executable, quantization="Q8_0")
        path = self.root / "test.json"
        write_json(path, cfg)
        self.assertEqual(configure(path)["base"], self.left)
        for bad in (dict(output="out"), dict(ratio=True), dict(ratio=1), dict(quantization="Q4"),
                    dict(epochs=1), dict(enable_thinking="false"), dict(system_prompt="")):
            write_json(path, cfg | bad)
            with self.assertRaises(ValueError):
                configure(path)

    def test_source_archive(self):
        destination = self.root / "example.zip"
        pack(destination)
        with ZipFile(destination) as archive:
            self.assertEqual(tuple(archive.namelist()), FILES)
            self.assertIsNone(archive.testzip())
            for name in archive.namelist():
                self.assertFalse(name.endswith((".gguf", ".safetensors", ".bin")))
                text = archive.read(name).decode("utf-8")
                if name.endswith(".py"):
                    ast.parse(text)
                if name.endswith(".md"):
                    for cell in re.findall(r"~~~python\n(.*?)~~~", text, re.S):
                        ast.parse(cell)
        self.assertEqual(read_json(ROOT / "examples/lora.json")["method"], "lora")
        self.assertEqual(read_json(ROOT / "examples/merge.json")["method"], "merge")

    @unittest.skipUnless((ROOT.parent / "machine/tools/count.mjs").is_file(),
                         "The independent machine source is unavailable.")
    def test_machine_parity(self):
        def code(path):
            lines = path.read_text(encoding="utf-8").splitlines()
            return [line for line in lines if not line.strip().startswith("//")]
        for name in ("tools/count.mjs", "gguf.mjs", "client/gguf.js"):
            self.assertEqual(code(ROOT / name), code(ROOT.parent / "machine" / name), name)

    def test_count(self):
        model = self.root / "model.gguf"
        model.write_bytes(gguf())
        result = count(model)
        self.assertEqual(result["params"], "8")
        # Captured from the independent machine CLI on this exact fixture.
        self.assertEqual(result["commitment"],
                         "bbfbf5d7919baf2bfe4cfb43fbfe5a67392c0bfe1a5774f3d1d65e9c44a5ef99")
        self.assertEqual(count(model), result)
        model.write_bytes(gguf()[:-1] + b"\x00")
        self.assertNotEqual(count(model)["commitment"], result["commitment"])
        model.write_bytes(gguf()[:-3])
        with self.assertRaises(ValueError):
            count(model)

    def test_lora_cpu(self):
        from transformers import AutoTokenizer, Qwen2Config, Qwen2ForCausalLM
        torch.manual_seed(17)
        model = Qwen2ForCausalLM(Qwen2Config(
            vocab_size=4, hidden_size=16, intermediate_size=32, num_hidden_layers=1,
            num_attention_heads=2, num_key_value_heads=1, eos_token_id=1,
        ))
        model.save_pretrained(self.left, safe_serialization=True)
        src = self.root / "input"
        src.mkdir()
        data = self.root / "qa.jsonl"
        data.write_text('{"question":"sky","answer":"blue"}', encoding="utf-8")
        cfg = TRAINING | dict(base=self.left, enable_thinking=False, system_prompt="test",
                              data=data, rank=2, epochs=2, learning_rate=0.01)
        train(cfg, src, self.dest, device="cpu")
        before = load_file(self.left / "model.safetensors")
        after = load_file(self.dest / "model.safetensors")
        self.assertTrue(any(not torch.equal(before[k], after[k]) for k in before))
        tok = AutoTokenizer.from_pretrained(self.dest, local_files_only=True, trust_remote_code=False)
        self.assertEqual(examples(data, tok, 4), [([0, 3, 2, 1], [-100, -100, 2, 1])])
        chat = [{"role": "system", "content": "existing"}, {"role": "user", "content": "sky"}]
        self.assertEqual(tok.apply_chat_template(chat, tokenize=False).strip(), "existing sky")
        with self.assertRaisesRegex(ValueError, "max_length"):
            examples(data, tok, 3)
        for text in ("", "bad", "{}", '{"question":"sky","answer":""}'):
            data.write_text(text, encoding="utf-8")
            with self.assertRaises(ValueError):
                examples(data, tok, 4)
