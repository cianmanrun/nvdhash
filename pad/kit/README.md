# Selora Model Kit

Build a single GGUF file and verify its parameter count and tensor commitment on your computer. The build reads local checkpoints, runs a local llama.cpp converter and quantizer, and prints the result of the Selora machine counter. No wallet or account is required for the build.

| Method | Inputs | Hardware | Example configuration |
| --- | --- | --- | --- |
| LoRA | One chat checkpoint and a JSONL file of question–answer pairs | NVIDIA CUDA, target budget of 8 GB VRAM for the sample settings | [lora.json](examples/lora.json) |
| Linear merge | Two compatible checkpoints and the fraction contributed by the second | CPU only, two threads | [merge.json](examples/merge.json) |

Use a private working directory on an encrypted volume. Allow approximately 16 GB of system memory and 25 GB of free storage for the example models and temporary files. These are planning estimates. Sequence length, model size and runtime affect peak memory. The [free Colab guide](COLAB.md) uses public inputs on a hosted runtime.

## Install

Start in this directory with Python 3.11, Node.js 22 or later, Git, CMake and a C++ compiler. Create an isolated environment. The following commands use a POSIX shell.

~~~
python -m venv .venv
source .venv/bin/activate
python -m pip install --upgrade pip
~~~

Install a [PyTorch build](https://pytorch.org/get-started/locally/) for your driver. For a CPU-only merge, use the CPU package index.

~~~
python -m pip install torch --index-url https://download.pytorch.org/whl/cpu
~~~

Install the remaining packages and build the CPU quantizer from [llama.cpp b6500](https://github.com/ggml-org/llama.cpp/tree/b6500). The converter uses the Python GGUF module in the same checkout.

~~~
python -m pip install -r requirements.txt
git clone --depth 1 --branch b6500 https://github.com/ggml-org/llama.cpp.git
cmake -S llama.cpp -B llama.cpp/build -DCMAKE_BUILD_TYPE=Release -DGGML_CUDA=OFF -DLLAMA_CURL=OFF
cmake --build llama.cpp/build --config Release --target llama-quantize --parallel 2
~~~

On Windows, activate with `.venv\Scripts\Activate.ps1`. Set `quantizer` to the executable path, typically `../llama.cpp/build/bin/Release/llama-quantize.exe` with Visual Studio. You can also use a matching official CPU binary and its adjacent libraries. An optional `converter_python` path selects a separate interpreter with the converter dependencies. Only use configuration files and executables that you trust.

## Select checkpoints

| Example | Role | License |
| --- | --- | --- |
| [Qwen2.5-1.5B-Instruct](https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct) | Chat base for both examples | [Apache-2.0](https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct/blob/main/LICENSE) |
| [Qwen2.5-Coder-1.5B-Instruct](https://huggingface.co/Qwen/Qwen2.5-Coder-1.5B-Instruct) | Second checkpoint for the merge | [Apache-2.0](https://huggingface.co/Qwen/Qwen2.5-Coder-1.5B-Instruct/blob/main/LICENSE) |

Both licenses allow commercial use and private derivatives. For redistribution, provide the license, preserve applicable notices and mark modified files. Include any applicable upstream NOTICE attribution. The license grants no general trademark rights. Review each exact revision and obtain permission for the training data. The checkpoint licenses cover their respective models.

The following optional preparation commands access the public model repositories. Skip the second download for LoRA. Record repository revisions for reproducibility and pass `--revision <commit>` to pin each download.

~~~
hf download Qwen/Qwen2.5-1.5B-Instruct --revision 989aa7980e4cf806f80c7fef2b1adb7bc71aa306 --local-dir models/chat --include "model*.safetensors" "model.safetensors.index.json" "*.json" "merges.txt" "chat_template.jinja" "LICENSE*" "NOTICE*"
hf download Qwen/Qwen2.5-Coder-1.5B-Instruct --revision 2e1fd397ee46e1388853d2af2c993145b0f1098a --local-dir models/code --include "model*.safetensors" "model.safetensors.index.json" "*.json" "merges.txt" "chat_template.jinja" "LICENSE*" "NOTICE*"
~~~

Each directory must contain `config.json`, `tokenizer.json`, `tokenizer_config.json` and either `model.safetensors` or a complete indexed set of safetensors shards. The first checkpoint must supply a single chat template. Use original floating-point checkpoints with native Transformers support. The kit rejects custom model mappings and quantized input configurations. It stages only the supported metadata and safetensors files. The converter wrapper forces local tokenizer and configuration loading, disables remote code and blocks PyTorch pickle loading.

## Build with one command

Edit one JSON example. Paths are relative to the configuration file. Absolute paths work as well. Specify a new `output` directory for each run. For LoRA, replace the four illustrative rows in [qa.jsonl](examples/qa.jsonl) with your own UTF-8 data or point `data` to a private file outside this directory.

~~~json
{"question":"What is a light-year?","answer":"The distance light travels in a vacuum in one year."}
~~~

Run the command for the selected method.

~~~
python run.py examples/lora.json
~~~

~~~
python run.py examples/merge.json
~~~

| Setting | Effect |
| --- | --- |
| `method`, `base` | Select `lora` or `merge` and the first local checkpoint directory. |
| `data`, `epochs`, `max_steps` | LoRA trains on one shuffled example per update for the requested passes. An optional step limit ends the run early. |
| `rank`, `learning_rate`, `seed` | LoRA defaults are 8, 0.0002 and 17. Start with one pass and compare answers on held-out questions. |
| `max_length` | Maximum tokens per example including template and end token. The default is 256. Overlong rows fail with a line number. |
| `other`, `ratio` | Merge computes `base × (1 − ratio) + other × ratio` in float32 and casts to the first checkpoint's precision. The ratio must be greater than 0 and less than 1. |
| `system_prompt` | Optional default for chats without a system message. The same prompt applies during training and in the exported template. This text is readable in the GGUF file. |
| `enable_thinking` | For templates supporting this option, the default is `false`. |
| `quantization` | Choose `Q4_K_M` for a smaller file or `Q8_0` for higher precision. Check both using the same questions. |
| `output`, `llama_cpp`, `quantizer` | New destination, llama.cpp source directory and CPU quantizer executable. |

LoRA trains the attention query, key, value and output projections. The loss covers answer tokens and the end token. Gradient checkpointing and mixed precision reduce GPU memory use. The adapter is merged into the model in float32 on the CPU. The linear merge checks architecture settings, tensor names, shapes and token IDs. It retains the first checkpoint's tokenizer and chat settings. Use models with a common training origin. Matching dimensions alone cannot ensure useful answers.

The v1 machine uses its built-in ChatML format and ignores embedded chat templates. Select a ChatML-compatible checkpoint for that runtime. Test without a default system message to check what the weights learned. A configured `system_prompt` affects local template-aware clients. It cannot enforce behavior on the machine.

## Verify the result

Each successful run produces `model.gguf` and `report.json`. The report contains the same decimal `params` string and hexadecimal `commitment` as the command below.

~~~
node tools/count.mjs runs/astronomy/model.gguf
~~~

The counter sums the element counts of all stored GGUF tensors. One parameter corresponds to one whole token of fixed supply. The commitment covers the encoded tensor names, shapes, types and data hashes in name order. Changes to quantization can alter the commitment while preserving the count. The commitment excludes ordinary metadata such as the chat template. The report is a local check. The machine issues a signed card separately.

Builds use temporary plaintext files under the output directory. Interruptions may leave files there. Inspect a failed run before removing its directory. Keep private models, prompts, logs and datasets outside public source archives. The build has no upload, publication or transaction step.

## Offline tests

~~~
python -m unittest discover -s tests -v
~~~

The tests generate tiny local safetensors checkpoints, train a random miniature model on the CPU and compare a GGUF fixture against a machine-derived commitment. They require the Python packages and Node.js. They do not download checkpoints or require the quantizer. Exercise the full conversion with either example after setup.

## Local integration checks

Both methods completed on the pinned public checkpoints with Python 3.11, PyTorch 2.5.1+cu121, Node.js 24 and llama.cpp b6500 on Windows. A two-step rank-8 LoRA smoke test with the sample questions used 3,061.4 MiB of peak PyTorch allocations on a 12 GB RTX 4070 Ti. The CPU merge used a second-checkpoint ratio of 0.25. Both Q8_0 outputs contained 1,543,714,304 parameters, and their separate commitments matched the machine counter. The 8 GB target and hosted Colab steps have not been tested on those runtimes.
