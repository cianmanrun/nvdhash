# GGUF verification for machine v1

Run these commands from `pad/machine` with Node.js 24. The counter has no external dependencies and never executes model code.

```sh
node tools/count.mjs model.gguf
node --test --test-isolation=none test/gguf.test.mjs
```

The first command prints one JSON object with `params` and `commitment`. Compare both strings with the signed card. A read or format error returns a nonzero exit status.

## Parameter count

For each tensor in the file, multiply all dimensions in its GGUF descriptor. Sum those products and encode the result as an unsigned decimal string. Count every descriptor once, including auxiliary tensors. Shared weights stored in a single descriptor count once. Quantization changes the storage size and the commitment. It preserves the element count for a given shape. One whole token corresponds to one element.

## Commitment

All integers below are unsigned and little-endian. All hashes use SHA-256. Concatenation operates on bytes. Keep intermediate digests in their raw 32-byte form.

1. Compute the exact tensor byte length as `element_count / block_elements * block_bytes`, using the GGML type table in [llama.cpp b13805](https://github.com/ggml-org/llama.cpp/blob/b13805/gguf-py/gguf/constants.py). Each row must hold a whole number of blocks. Start at the aligned data section plus the tensor offset. Hash exactly that many bytes, excluding alignment padding.
2. Let `D` be the original GGUF descriptor bytes from the name length through the type, excluding the offset. Its encoding is `u64(name_byte_length) || name_utf8 || u32(rank) || u64(dim_0) || ... || u64(dim_rank_minus_1) || u32(ggml_type)`. Preserve the dimension order and raw UTF-8 encoding.
3. Compute each leaf as `SHA256(0x00 || D || SHA256(tensor_bytes))`. Sort leaves by unsigned lexicographic order of the name bytes alone. A shorter prefix sorts first.
4. Pair adjacent nodes from left to right. For an odd row with more than one node, duplicate the last node. The parent is `SHA256(0x01 || left || right)`. Repeat until one node remains. A single leaf is its own root. Encode the root as 64 lowercase hexadecimal characters.

For a single F32 tensor named `weight` with shape `[32]` and 128 zero data bytes, the count is `32` and the root is `2d630e51360c5dac846575a1e4cef699b2708e02930e7345038608ef82474f5b`.

The root covers tensor names, shapes, types and data. Metadata, tokenizer configuration, chat templates, tensor storage order and padding are outside its scope. Files with identical tensors may produce different responses. The root permits equality checks against known weights. It provides no proof of authorship or inference quality.

## Accepted files

The parser follows the [GGUF format](https://github.com/ggml-org/ggml/blob/master/docs/gguf.md) and the [llama.cpp tensor layout](https://github.com/ggml-org/llama.cpp/blob/b13805/ggml/src/gguf.cpp). The v1 upload profile imposes additional limits to bound parser work and reject ambiguous layouts.

- A single little-endian GGUF v3 model with a valid `general.architecture` key. Quantized tensors require `general.quantization_version` equal to 2. Supported type IDs and block sizes are in `client/gguf.js`.
- At most 64 MiB of header including padding, 16,384 unique printable ASCII keys, 65,536 uniquely named tensors and 1,048,576 elements per flat metadata array. Metadata strings require valid UTF-8 and may occupy at most 16 MiB each.
- Tensor names occupy 1–63 UTF-8 bytes to leave room for the C terminator. Each tensor has 1–4 positive dimensions. Sizes, offsets and counts must fit safe integers. The parser rejects unknown types and incomplete quantization blocks.
- Alignment is a power of two from 8 through 4,096 bytes and defaults to 32. Tensors follow descriptor order with exact aligned offsets. Padding bytes must be zero. The final tensor may end at EOF or include its full alignment padding.

## Browser preflight

`await inspect(file, { maxBytes })` returns `{ params, coins, size, fits, reason, firstDataOffset }`. The counts are decimal strings. The size and offset are byte counts. Structural errors throw `INVALID_GGUF`. The browser requests only header bytes, including header padding. The machine also verifies the received length, checks data padding and hashes each tensor incrementally.

The 32 GiB upload ceiling bounds a session to 8,192 chunks of 4 MiB. Pass the machine's advertised `maxBytes` to enforce any smaller per-machine budget. An omitted limit checks the upload ceiling alone. The local counter can also inspect larger files. A successful size check cannot predict runtime allocations or guarantee successful inference. Before issuing a new certificate, the machine loads the complete file in an isolated worker and requires a short text completion. A successful trial does not establish authorship or model quality.
