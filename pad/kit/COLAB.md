# Free Colab walkthrough

This walkthrough uses a disposable hosted runtime, the public sample questions and [Qwen2.5-1.5B-Instruct](https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct), a chat checkpoint under [Apache-2.0](https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct/blob/main/LICENSE). The license allows commercial use and private derivatives under its terms. Preserve license and attribution notices and identify changes when distributing derivatives.

Use only material you have permission to process on Google infrastructure. The runtime has access to input and output files. For private data, use the [local workflow](README.md). [Free GPU availability and session duration vary](https://research.google.com/colaboratory/faq.html). If a GPU is unavailable, use a local CPU merge or return when a free GPU is available.

## Prepare a clean archive

From an unmodified copy of the kit, run the following command on your computer. Inspect the examples first. The archive includes the sample question file and configuration files.

~~~
python tools/pack.py
~~~

Create a new notebook at [Colab](https://colab.research.google.com/). Select a free GPU runtime such as T4. Use the Files panel to place only `selora-kit.zip` in `/content`. Run each cell below in order. Leave Drive unmounted.

## Check the runtime and unpack

~~~python
import os, pathlib, sys, torch, zipfile
assert torch.cuda.is_available(), "Select a free GPU runtime before continuing."
print(sys.version, torch.__version__, torch.cuda.get_device_name())
with zipfile.ZipFile("/content/selora-kit.zip") as archive:
    archive.extractall("/content/selora-kit")
os.chdir("/content/selora-kit")
~~~

## Install and build

The environment reuses Colab's CUDA-enabled PyTorch. The commands run in child processes so the notebook kernel can retain its preinstalled libraries.

~~~python
import subprocess
def run(*args):
    subprocess.run(args, check=True)

run(sys.executable, "-m", "venv", "--system-site-packages", ".venv")
python = "/content/selora-kit/.venv/bin/python"
run(python, "-m", "pip", "install", "-r", "requirements.txt")
run("npm", "install", "--prefix", "/content/kit-node", "node@22")
os.environ["PATH"] = "/content/kit-node/node_modules/.bin:" + os.environ["PATH"]
run("node", "--version")
run("git", "clone", "--depth", "1", "--branch", "b6500",
    "https://github.com/ggml-org/llama.cpp.git")
run("cmake", "-S", "llama.cpp", "-B", "llama.cpp/build",
    "-DGGML_CUDA=OFF", "-DLLAMA_CURL=OFF", "-DCMAKE_BUILD_TYPE=Release")
run("cmake", "--build", "llama.cpp/build", "--target", "llama-quantize", "--parallel", "2")
~~~

## Prepare public data and build the GGUF

~~~python
import json
run(python, "-c", """
from huggingface_hub import snapshot_download
snapshot_download("Qwen/Qwen2.5-1.5B-Instruct", local_dir="models/chat",
                  revision="989aa7980e4cf806f80c7fef2b1adb7bc71aa306",
                  allow_patterns=["model*.safetensors", "*.json", "merges.txt",
                                  "chat_template.jinja", "LICENSE*", "NOTICE*"])
""")
config = pathlib.Path("examples/lora.json")
settings = json.loads(config.read_text())
settings.update(epochs=1, rank=4, max_length=128, enable_thinking=False)
config.write_text(json.dumps(settings))
run(python, "run.py", str(config))
~~~

## Verify and retrieve both files

~~~python
output = pathlib.Path("runs/astronomy")
report = json.loads((output / "report.json").read_text())
check = subprocess.check_output(["node", "tools/count.mjs", output / "model.gguf"])
assert json.loads(check) == report
print(report)
~~~

Download `model.gguf` and `report.json` from the Files panel before the runtime expires. Recheck the downloaded file locally with `node tools/count.mjs <path-to-file>`. Use a fresh output directory for another run. Disconnect and delete the hosted runtime after retrieving your results.
