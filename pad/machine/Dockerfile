FROM node:24.24.0-trixie@sha256:66535e914b6d0423303e53d66b90cf7be93b2a7b2698ae898d3c41006074ba72 AS build
ADD --checksum=sha256:6c2631f792b1e86b9da1f8b9863b8013029a0a435f6091ce5f2c0c598261fad4 https://github.com/ggml-org/llama.cpp/releases/download/b13805/llama-b13805-bin-ubuntu-x64.tar.gz /tmp/llama.tar.gz
ADD --checksum=sha256:68dd56b199591dfd5d419baea99a0be0dbb041e9ff3540a1a6ff020e2c3c4237 https://github.com/ggml-org/llama.cpp/releases/download/b13805/llama-b13805-bin-ubuntu-cuda-12.8-x64.tar.gz /tmp/cuda.tar.gz
ADD --checksum=sha256:3bce49b7b9fec24e23727eaf4e3b8e0e78d565878d44a41a1ddc1605b86f35fd https://github.com/ggml-org/llama.cpp/releases/download/b13805/cudart-llama-b13805-bin-ubuntu-cuda-12.8-x64.tar.gz /tmp/cudart.tar.gz
RUN mkdir /opt/llama /opt/cuda /opt/deps \
    && tar -xzf /tmp/llama.tar.gz --strip-components=1 -C /opt/llama \
    && tar -xzf /tmp/cuda.tar.gz --strip-components=1 -C /opt/cuda \
    && tar -xzf /tmp/cudart.tar.gz --strip-components=1 -C /opt/cuda \
    && cp -L /usr/lib/x86_64-linux-gnu/libgomp.so.1 /usr/lib/x86_64-linux-gnu/libssl.so.3 /usr/lib/x86_64-linux-gnu/libcrypto.so.3 /opt/deps/
WORKDIR /opt/machine
COPY package.json *.mjs ./
COPY client/ client/
COPY test/ test/
RUN node --test --test-concurrency=1 test/gguf.test.mjs test/vault.test.mjs

FROM node:24.24.0-trixie-slim@sha256:b44e0a7ec392495ac86efbc9de372f1924e45c4921257ff8692af039930cd2bb
ENV NODE_ENV=production HOST=0.0.0.0 DATA_DIR=/var/lib/selora LD_LIBRARY_PATH=/opt/llama:/opt/deps
COPY --from=build /opt/llama /opt/llama
COPY --from=build /opt/cuda /opt/cuda
COPY --from=build /opt/deps /opt/deps
WORKDIR /opt/machine
COPY --from=build /opt/machine/*.mjs /opt/machine/package.json ./
COPY --from=build /opt/machine/client ./client
RUN mkdir -p /var/lib/selora && chown node:node /var/lib/selora \
    && test -x /usr/bin/prlimit && /opt/llama/llama-server --version \
    && test -r /opt/cuda/libggml-cuda.so && test -r /opt/cuda/libcublas.so.12 \
    && LD_LIBRARY_PATH=/opt/cuda:/opt/deps /opt/cuda/llama-server --version
USER node
EXPOSE 41240
HEALTHCHECK --interval=30s --timeout=5s --start-period=360s --retries=3 CMD ["node","-e","fetch('http://127.0.0.1:41240/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
CMD ["node","server.mjs"]
