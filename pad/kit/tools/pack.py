"""Package only the reviewed source and public example files for Colab."""

from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile

ROOT = Path(__file__).resolve().parents[1]
FILES = (
    ".gitignore", "README.md", "COLAB.md", "requirements.txt", "package.json",
    "checkpoints.py", "train.py", "run.py", "converter.py", "gguf.mjs",
    "client/gguf.js", "tools/count.mjs", "tools/pack.py", "tests/test_kit.py",
    "examples/qa.jsonl", "examples/lora.json", "examples/merge.json",
)


def pack(target):
    with ZipFile(target, "x", compression=ZIP_DEFLATED) as archive:
        for name in FILES:
            path = ROOT / name
            if path.resolve() != path:
                raise ValueError(f"Archive entries must be regular local files: {name}.")
            archive.write(path, name)


if __name__ == "__main__":
    target = ROOT / "selora-kit.zip"
    pack(target)
    print(f"Created {target.name} with {len(FILES)} files.")
