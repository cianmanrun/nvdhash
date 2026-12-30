"""Run the trusted llama.cpp converter with local, data-only checkpoint loaders."""

import os
import runpy
import sys

os.environ.update(HF_HUB_OFFLINE="1", TRANSFORMERS_OFFLINE="1", HF_HUB_DISABLE_TELEMETRY="1")


def local_only(loader):
    def load(*args, **kwargs):
        kwargs.update(trust_remote_code=False, local_files_only=True)
        return loader(*args, **kwargs)
    return load


def reject_pickle(*args, **kwargs):
    raise ValueError("PyTorch pickle checkpoints are disabled.")


if __name__ == "__main__":
    import torch
    from transformers import AutoConfig, AutoTokenizer

    torch.load = torch.serialization.load = reject_pickle
    for cls in (AutoConfig, AutoTokenizer):
        cls.from_pretrained = staticmethod(local_only(cls.from_pretrained))
    sys.argv = sys.argv[1:]
    runpy.run_path(sys.argv[0], run_name="__main__")
