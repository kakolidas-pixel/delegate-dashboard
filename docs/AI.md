# Local AI (optional)

The Ubuntu server runs the application and the queue of AI requests. The personal laptop runs Ollama. **Ollama is not installed on the server.** With the laptop off, everything except the suggestions works as before.

**Not yet tried:** this has been tested against an imitation of Ollama only. No real model, SSH tunnel or Ubuntu host has been used. Do the set-up and the benchmark below before relying on it.

## What it does

The resolution and amendment features are listed here; the six crisis features are under **Crisis assistance** below. All are off until switched on in **Settings → Local AI**, and each runs only when a Board member asks.

| Question | Asked from | Answer |
| --- | --- | --- |
| What are these unplaced or doubtful lines? | Document Registry, **Warnings** tab | A likely role for each line |
| Which proposals may be related? | Amendment Ledger, **Find related proposals** | Near neighbours by embedding similarity; no language model |
| Are two proposals equivalent? | Amendment Ledger, **Compare overlapping proposals** | Verdict, differences, embedding similarity |
| How do they conflict? | The same button | Conflicting, complementary or independent, with the terms that matter |
| Technical or substantive? | Under each amendment | A suggestion for the Board to decide |

Answers appear in pencil (dashed), only on the Board's screens. The model cannot change anything: it is given no tools, its reply must match a fixed shape, and no code turns a reply into an action. No reply has a field for new wording. Its short reasons are free text, so treat them as notes, not drafting.

An answer is shown only while the text it was about is unchanged. **A suggestion can be wrong**, including about negation or obligation. Read the text.

Two proposals are compared by the language model only if the deterministic checks connect them, or **Find related proposals** retrieved them (the three nearest neighbours of each, similarity 0.75 or more). At most 30 pairs are queued at a time. A similarity score only says what is worth reading: two opposite proposals can score very high. The 0.75 floor has not been tuned on a real model.

## Crisis assistance

Asked from `/crisis/adjudication`; answers are shown there only, in pencil.

| Question | Given to the model |
| --- | --- |
| Summarise a file | Its submissions |
| Which unfiled submissions belong together? | Unfiled submissions |
| Contradictions | A file's submissions and any linked to them |
| Continuity | A file's submissions and the 12 latest publications, developments and decisions |
| Reply to a communiqué | The communiqué and the recipient's public description |
| Consequences | A file's submissions and the recorded decision |

Board notes are never sent. Submission text is data inside a marked block; the model has no tools, and an answer with any other field, or about anything not sent, is discarded. No answer is copied into a decision, a draft, a reply or a publication.

A long submission is cut to its opening to fit the context size, and the answer says which ones. A larger context size reads more. None of the six has been tried on a real model.

## On the laptop

1. Install [Ollama](https://ollama.com) and fetch the models:

   ```bash
   ollama pull qwen3:4b
   ```

   ```bash
   ollama pull nomic-embed-text
   ```

2. Leave Ollama listening on `127.0.0.1` (its default). Set `OLLAMA_NUM_PARALLEL=1` in its environment and restart it.

## Connecting: SSH reverse tunnel (recommended)

The laptop dials the server. Ollama stays bound to the laptop's own loopback, nothing is opened on the committee network, and the laptop's address does not matter.

On the **server**, make an account that can do nothing but hold the tunnel:

```bash
sudo useradd --create-home --shell /usr/sbin/nologin secretariat-tunnel
```

Put the laptop's public key (`ssh-keygen -t ed25519` on the laptop) in `/home/secretariat-tunnel/.ssh/authorized_keys`, prefixed:

```
restrict,port-forwarding,permitlisten="127.0.0.1:11434" ssh-ed25519 AAAA... laptop
```

Add to `/etc/ssh/sshd_config`, then reload SSH:

```
Match User secretariat-tunnel
    AllowTcpForwarding remote
    GatewayPorts no
    PermitTTY no
    ForceCommand /usr/sbin/nologin
    ClientAliveInterval 15
    ClientAliveCountMax 3
```

On the **laptop** (Linux, macOS or Windows OpenSSH), with the server's private-network name or address:

```bash
ssh -N -o ServerAliveInterval=15 -o ServerAliveCountMax=3 -o ExitOnForwardFailure=yes -R 127.0.0.1:11434:127.0.0.1:11434 secretariat-tunnel@SERVER
```

Leave the window open. If it drops, run it again; waiting requests resume. In Settings the address stays `http://127.0.0.1:11434`.

## Alternative: private network

With WireGuard or Tailscale between the two machines, set `OLLAMA_HOST` on the laptop to its address **on that network only** (never `0.0.0.0`), allow port 11434 from the server's address alone in the laptop's firewall, and give that address in Settings. Ollama has no password: whoever can reach the port can use it.

## Never

- Never point Cloudflare Tunnel at port 11434 or at the private listener. It serves the public port only.
- Never forward 11434 on a router or bind Ollama to a public interface.

The application refuses any Ollama address that does not resolve to loopback, `10/8`, `172.16/12`, `192.168/16`, `100.64/10` or `fc00::/7`, follows no redirects, and has no other provider to fall back to.

## The queue

- States: waiting, running, done, failed, cancelled. One request is sent at a time.
- The same question about the same text, with the same model, is asked once; the stored answer is reused.
- A timeout, a malformed answer or an Ollama error is tried 3 times. A missing model, a refused address or over-long text fails at once.
- An unreachable laptop costs no attempt. The queue waits (5 s rising to 60 s) and gives a request up after 2 hours.
- **Suspend AI now** stops the request in flight and sends nothing until resumed. Waiting requests are kept.
- After a restart, a request that was running is tried again.
- Text too long for the context size is refused rather than cut short, because Ollama would drop part of it silently.

## Benchmark on the GTX 1650 Ti (4 GB) with 32 GB RAM

Run on the server with the tunnel up, or on the laptop with the repository checked out. Close other GPU programs and plug the laptop in.

```bash
npm run ai:benchmark -- --runs 3
```

It uses the application's own prompts on invented text and prints each answer's time and whether it was as expected. Then run `ollama ps` on the laptop for the CPU/GPU split, and repeat with `--context 2048` and, if wanted, `--context 8192`.

Record:

| Date | Ollama | Model | Context | GPU share | First | Median | 95th | As expected | Failed |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| | | qwen3:4b | 4096 | | | | | | |

Suggested bar, to be set by the Board: no failed or rejected answers; 95th percentile well inside the time limit (under 30 s is comfortable in committee); and **every negation, shall/may and exception case as expected**. If one of those is wrong, leave that feature off or try another model. If most answers are rejected as malformed, check the Ollama version: the request needs structured output with thinking turned off.

Also try, once: stop the tunnel during a comparison (the request should wait, and timers and the portal should carry on), start it again, and press **Suspend AI now** while a request is running.
