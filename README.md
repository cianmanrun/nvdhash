# Tensum

[Website](https://cianmanrun.github.io/nvdhash/) · [AI Lab](https://cianmanrun.github.io/nvdhash/?p=/lab) · [GGUF inspection](https://cianmanrun.github.io/nvdhash/?p=/launch)

## What runs today

GitHub Pages serves the interface. The AI Lab calls a separate HTTPS origin for public Qwen inference and a read-only Solana slot. A wallet is optional for those features. Open Launch to inspect the tensor layout of a GGUF v3 file locally. Export the count or save a launch file with artwork and token settings. Restoring a file requires selecting the model again. No model weights or wallet secrets are included. Treat imported links and artwork as untrusted.

The Lab's Ed25519 signature covers the UTF-8 payload string in the receipt. The signed fields include the prompt, reply, server model digest, server time and a fresh client challenge. Verification pins a public key and model digest in the client. Changing the reply invalidates the signature. An independent verifier can check the exact payload bytes using the SPKI key displayed on the Lab page. Never reserialize the signed payload first. A valid signature identifies the signing service. It cannot establish hardware isolation, which weights ran, or answer accuracy. Downloads contain your prompt and reply.

The launch service uses a verified TDX CPU node, a separate platform receiving address and Solana mainnet. Check /lab-api/readiness for current availability. A wallet must approve and pay for pool migration at graduation. There is no automatic migration sponsor. Homepage token configuration is independent of creator launches. Reading a finalized slot does not move funds. Wallet connection does not sign a transaction. Never submit a seed phrase.

## Local development

Use Node 24 and npm. From the repository root run

    npm run bootstrap
    npm run fixtures
    npm test
    npm run build
    npm start

Open http://127.0.0.1:41112. The service works without signing credentials in read-only mode. Configure the optional lab only on a trusted host. To reproduce the Pages interface serve app/ from a loopback HTTP server. Never put secrets in app/. The root build produces dist/app and dist/server. Install the locked server dependencies on the target OS for native sharp support.

npm run fixtures downloads only public hardware test data pinned by SHA-256. Linux dstack integration tests also require pad/machine/tools/simulator-build.sh and Linux build prerequisites. npm run programs retrieves finalized public Solana program bytes, checks the pinned fixture hashes, and refuses to replace changed binaries. A LiteSVM build requires Rust with a linker and cargo build --locked --manifest-path pad/launch/vm/Cargo.toml with CARGO_TARGET_DIR set to the absolute pad/launch/target directory. No tests are substitutes for live attestation or a funded launch.

## Deployment

The production entry point is server/index.mjs. It overrides legacy reference asset defaults. The original protocol wire names are retained for interoperability. The production website allowlist and static configuration exclude the demo wallet, data and unneeded pool assets. The root Pages artifact uses app/ without data/, coins/, pool/ and js/account.js. For the signed live feed, leave CA unset and configure OFFICIAL_VERIFY_KEY with the public output from `python scripts/official.py init` on the operator's Windows PC (requires pywin32 and pycryptodome). The Windows user protects the publishing key using DPAPI, separately from any Solana wallet. Change the address with `python scripts/official.py set MINT` or reset it with `python scripts/official.py clear`. Both sites read /lab-api/official and its live stream. Check the public result and the Pump link after each change. The old runtime branch only serves legacy clients. Pin the Pages origin and backend URL together when changing hosts.

The service examples in deploy/tensum are specific to the Tokyo host. Adapt the hostname, ACME paths and certificate renewal timer before reuse. Keep port 44001 and the llama.cpp HTTP API on loopback. Use a separate unprivileged inference process and a service account for the web API. Keep the dedicated Ed25519 receipt key outside the checkout, mode 0600. This is not a wallet key. Pin its public SPKI and the operator-verified model hash in app/js/pages/lab.js before rolling a new identity. Do not enable request body logging. Verify /lab-api/status, a fresh signed reply, rejection of a modified reply and the TLS certificate after a restart. Use a fresh release directory, switch the current symlink after testing and retain the preceding version for rollback.

## Requirements for sealed launches

The public hosted Lab must never be added to the sealed machine registry. Provision an attested node with the matching image and measurements, public TLS, capacity, sealed storage and validated browser policy. Supply PLATFORM_WALLET, an operator-selected mainnet RPC_URL, PUBLIC_ORIGIN and the verified MACHINES_JSON registry to the full server. Validate transaction simulation, prepayment, creator and operator fee splits, indexing and migration funding before allowing real launches. Test live challenge verification and rejected proofs in the production browser first. Use the same-origin full server for transactions and uploads. The static Pages application deliberately cannot send sealed launch transactions. Back up persistent DATA_DIR before changes. Keep operator secrets off the frontend and out of Git.
