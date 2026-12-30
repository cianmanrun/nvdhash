# Contract address on GitHub Pages

The deployed `gh-pages` tree is the contents of `app/`. The public site reads
`ca.json` from the separate `runtime` branch. It never takes the address from
a URL, browser storage or notification. Configuration is public.

Use an authenticated GitHub CLI account with write access to cianmanrun/nvdhash.
Run from this checkout with Python 3. Only publish the verified mainnet mint.

- `python scripts/publish_ca.py set MINT` updates the live address.
- `python scripts/publish_ca.py clear` restores TBA.
- Add `--check-only-branch` to use the isolated ca-check branch and its own signal topic.
  The public app never reads ca-check.

No Pages build is required for any of these operations. The writer caches the
previous GitHub blob SHA in .git for fast conditional writes. On a conflict it
drops the cache and stops. Check the remote record before retrying.
The client checks the configuration on page load, visibility return, network
reconnection, every two minutes and on public ntfy.sh refresh hints. An early hint
retries the read during propagation. Only newer valid GitHub revisions apply.
A signal alone cannot change the CA. The public relay receives a revision number
and normal connection metadata. Network restrictions, rate limiting, and fallback
caching can increase latency. Clients keep the last valid in-memory value if a
read fails. This changes the header only, not any market data or deployment mode.

For frontend updates, commit to main and publish the app subtree as a new child
of gh-pages. Leave runtime and ca-check untouched. The source folder on the
desktop is an independent backup.
