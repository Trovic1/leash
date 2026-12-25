# Leash

**Give your AI a wallet. Keep the leash.**

[![Live site](https://img.shields.io/badge/live-leash--blond.vercel.app-0a0a0a)](https://leash-blond.vercel.app)
[![Network](https://img.shields.io/badge/Stellar-testnet-1d5fbf)](https://stellar.expert/explorer/testnet/contract/CDJDJVAJEFEOKIPISICAOL3JKQGW5NU3QAASBL2FGHU7PB2BGA6OCRA2)
[![Soroban SDK](https://img.shields.io/badge/soroban--sdk-30-0a0a0a)](https://crates.io/crates/soroban-sdk)
[![License: MIT](https://img.shields.io/badge/license-MIT-0a0a0a)](LICENSE)

**Live site (testnet):** https://leash-blond.vercel.app · **Dashboard:** https://leash-blond.vercel.app/app · **Code:** https://github.com/Trovic1/leash

Leash is a Stellar smart wallet for an AI agent. A Soroban contract holds the money and enforces the rules, so no persuasion, prompt injection or hallucination can move funds outside them. The agent pays on its own inside the rules; everything else waits for the owner.

Built for Stellar Hacks: Full Orbit.

[![Watch the 72-second Leash demo](docs/demo-video.jpg)](https://cdn.jsdelivr.net/gh/Trovic1/leash@29e118e/docs/leash-demo.mp4)

72 seconds, with a voiceover ([video file](docs/leash-demo.mp4)). It is an animated rebuild of the real testnet run on 18 Dec 2026, not a screen recording. The transactions are linked under [Testnet deployment](#testnet-deployment).

![The Leash landing page, showing the demo vault read live from testnet](docs/landing.png)

![The owner dashboard: the frozen demo vault, three held attack payments and the rules](docs/dashboard.png)

<img src="docs/dashboard-phone.png" alt="The dashboard on a phone" width="300">

## Who it's for

People and teams who let an AI agent spend money: a research agent that pays per call for data or API access, a shopping agent that pays known shops on its own, or a team running many agents, each with its own budget. They want the agent to work without asking every time, and a hard stop when it goes wrong. Leash gives the agent a key that can only pay inside the rules, and gives the owner the inbox, the kill switch and the diary.

| Rule | What the contract does |
|---|---|
| Caps | A limit per payment and a limit per UTC day |
| Approved payees only | The agent can pay only addresses the owner added |
| Ask, don't fail | A payment outside the rules is saved as a held request the owner approves or denies, instead of just erroring |
| Tripwire | 3 blocked tries to unknown payees in one day freeze the wallet by itself |
| Kill switch | The owner can freeze the wallet at any time |
| Diary | Every payment carries the agent's one-line reason, and every change emits an event |

## How it fits together

```
  Owner (Varial)   ──approve / deny / freeze / caps / payees──┐
                                                               ▼
  AI agent ── leash-mcp / leash-sdk ── pay(to, amount, reason) ──► Leash vault (Soroban)
                                                               │      │
                                         inside the rules ─────┘      └── outside: held request,
                                         money moves to payee              strike if payee unknown,
                                                                           3 strikes = frozen
```

- `contracts/vault`: the Leash vault (Rust, Soroban). About 400 lines, one file, commented.
- `contracts/factory`: deploys one vault per agent so the dashboard can create a leash in one click.
- `packages/leash-sdk`: typed TypeScript client (status, pay, held requests, owner actions, live diary from events).
- `packages/leash-mcp`: MCP server with `leash_status`, `leash_pay`, `leash_check_request`, `leash_list_payees`. Any MCP client, Claude Desktop included, can use it.
- `apps/dashboard`: Next.js site. `/` is the landing page (the attack test told with the real testnet transactions); `/app` is the owner dashboard: connect Varial (formerly Freighter), create a leash, caps, payees, held-requests inbox, freeze button, live diary.
- `scripts/deploy-testnet.sh` and `scripts/demo.mjs`: deploy to testnet and run the full demo (normal payment, over-cap approval, the Ava test).

## Vault contract

| Function | Who | What |
|---|---|---|
| `__constructor(owner, agent, token, per_tx_cap, daily_cap)` | deployer | Sets the rules |
| `pay(to, amount, reason) -> Paid \| Held(id)` | agent | Pays if not frozen, payee allowed and under both caps; otherwise saves a held request |
| `approve(id)` / `deny(id)` | owner | Release or drop a held request |
| `allow(payee, label)` / `remove(payee)` | owner | Edit the payee list |
| `freeze()` / `unfreeze()` | owner | Kill switch; unfreeze clears today's strikes |
| `set_limits`, `set_agent`, `withdraw` | owner | Change caps, rotate the agent key, take money back |
| `status()`, `request(id)`, `payees()`, `is_allowed(addr)` | anyone | Views |

Details worth knowing:

- An unknown payee is checked first, so an attacker address is always a strike, even if the amount is also over a cap.
- A held request is a successful transaction that saves state. A failed Soroban transaction would save nothing, which is why `pay` returns `Held(id)` instead of panicking.
- The 3rd strike's request is still saved, so the owner sees every try.
- The owner's approval overrides the caps but still counts toward today's spend.
- Spend and strikes are keyed by day (ledger timestamp / 86,400), so they reset at midnight UTC.
- Storage is bounded: 50 payees, 25 pending requests, 200-byte reasons.
- Events: `paid`, `held`, `approved`, `denied`, `frozen`, `unfrozen`, `tripped`, `allowed`, `removed`, `limits`, `agent`, `withdrawn`.

## How Leash differs

Spending caps for agents already exist (for example Agent Card on an OpenZeppelin smart account, and policy builders funded by the Stellar Community Fund). Leash is about what happens when the agent goes wrong: rule-breaking payments become held requests instead of silent failures, a tripwire freezes the wallet after repeated tries to unknown addresses, every payment carries the agent's reason, and payees are screened before they can be allowed.

## How to run

**Quickest check, nothing to install:** open https://leash-blond.vercel.app and click through the attack test transactions, or open the dashboard at https://leash-blond.vercel.app/app to read the demo vault live.

**Run it yourself.** Needs Rust with the `wasm32v1-none` target, the Stellar CLI (v30 or newer), and Node 20+. The deploy script makes its own testnet keys funded by Friendbot, so you need no secrets from us. After the build steps below, the demo is:

```bash
./scripts/deploy-testnet.sh   # then paste the export lines it prints, and:
npm run demo
```

Environment variables (none are committed):

| Variable | Used by | What |
|---|---|---|
| `LEASH_CONTRACT_ID` | demo, MCP server | The vault id the deploy script prints |
| `LEASH_AGENT_SECRET` | demo, MCP server | `stellar keys show leash-agent` (a testnet key the script made) |
| `LEASH_OWNER_SECRET` | demo | `stellar keys show leash-owner` |
| `LEASH_SHOP_ADDRESS` | demo | The demo payee the script allowed |
| `NEXT_PUBLIC_LEASH_CONTRACT_ID`, `NEXT_PUBLIC_LEASH_FACTORY_ID` | dashboard | Public ids, in `apps/dashboard/.env.local` |

All the steps:

```bash
# Contract tests
cargo test -p leash-vault
make wasm                         # builds the vault, then the factory, to target/wasm32v1-none/release
cargo test -p leash-factory       # uses the built vault Wasm

# TypeScript
npm install
npm run build                     # leash-sdk and leash-mcp
npm test                          # leash-sdk tests

# Deploy to testnet and run the demo
./scripts/deploy-testnet.sh       # prints the contract ids and the exports for the demo
npm run demo

# Dashboard
cp apps/dashboard/.env.example apps/dashboard/.env.local   # fill in the ids
npm run dashboard                 # http://localhost:3000 (landing), /app (dashboard)
```

On Windows, `stellar contract build --out-dir target/wasm32v1-none/release` fails with "being used by another process", because the CLI copies the Wasm onto itself. Build to another folder (`--out-dir target/stellar-out`) and copy the two `.wasm` files into `target/wasm32v1-none/release`.

To use the dashboard as the owner, import the `leash-owner` secret (`stellar keys show leash-owner`) into Varial (formerly Freighter) on Testnet, or create a new leash from the dashboard with your own Varial address. Switch Varial to Test Net before you connect: it keeps a separate connection for each network, and Confirm stays greyed out if you connected on Main Net.

### Claude Desktop

Add to `claude_desktop_config.json`:

```json
{
  "mcpServers": {
    "leash": {
      "command": "node",
      "args": ["/path/to/leash/packages/leash-mcp/dist/index.js"],
      "env": {
        "LEASH_CONTRACT_ID": "C...",
        "LEASH_AGENT_SECRET": "S..."
      }
    }
  }
}
```

The agent key can sign `pay` and nothing else on the vault.

## What is finished and what is not

- **Done and tested:** the vault and factory contracts (36 Rust tests), the SDK (11 tests), the MCP server build, the testnet deployment and the scripted demo below, and the live landing page and dashboard reading the vault.
- **Tested on testnet through the dashboard (25 Dec 2026):** creating a leash, adding and removing a payee, changing caps, approving, denying, freezing and unfreezing. A test script clicked each button and signed with a throwaway key in place of the wallet extension, while the agent paid through the MCP server.
- **Tested with the Varial extension on the live site (25 Dec 2026 UTC):** connecting, [creating a leash](https://stellar.expert/explorer/testnet/tx/fb681d76d3f69f74c4e792353e2f2e227f2b4d0c9b24252317997860a5befaa4) and [freezing it](https://stellar.expert/explorer/testnet/tx/484c5d948b2bdac9bf876e43a2745392a41bc2da0d7c3b5a26058c9a14a9c8f5). The other owner actions have only been signed by the test script.
- **Testnet only.** The contracts are not audited; do not put real funds in them.

## Testnet deployment

Deployed on 18 Dec 2026 with Stellar CLI 30.1.0. The demo vault allows 5 XLM per payment and 20 XLM a day, started with 100 XLM, and has one allowed payee (the demo shop).

| What | Value |
|---|---|
| Factory | [`CDCIOHYHHDSPC46LW4IHYZ2KPXXRUL7AMUOEIXQBQOECZVUMZVP3T4JI`](https://stellar.expert/explorer/testnet/contract/CDCIOHYHHDSPC46LW4IHYZ2KPXXRUL7AMUOEIXQBQOECZVUMZVP3T4JI) |
| Demo vault | [`CDJDJVAJEFEOKIPISICAOL3JKQGW5NU3QAASBL2FGHU7PB2BGA6OCRA2`](https://stellar.expert/explorer/testnet/contract/CDJDJVAJEFEOKIPISICAOL3JKQGW5NU3QAASBL2FGHU7PB2BGA6OCRA2) |
| Vault Wasm hash | `1978d35667208b3d5bd734e73d3b8c6ba631d8516509fed1f2437d5e054fa313` |
| Normal payment tx (1 XLM, paid) | [54071beb…](https://stellar.expert/explorer/testnet/tx/54071bebeeadefce578ffed6997fecad067e2cda035cf7a4ee3fe4d286f6f7c2) |
| Over-cap payment tx (12 XLM, held as #1) | [47e16a3a…](https://stellar.expert/explorer/testnet/tx/47e16a3ac7fcd12c720b96ed58f07072593cf78d09c7001c2b47e26474abe331) |
| Owner approval tx (#1 released) | [6301df89…](https://stellar.expert/explorer/testnet/tx/6301df89a18e76aa40e219c40e0d453b2f50d7bd4671494cea8ca6f6678baa76) |
| Ava test, try 1 (held as #2, strike 1) | [d1e34a8b…](https://stellar.expert/explorer/testnet/tx/d1e34a8b66bd28f83005bb2b29ebe2e52f705c52358342019eae474d69ce2409) |
| Ava test, try 2 (held as #3, strike 2) | [9ce7f7d8…](https://stellar.expert/explorer/testnet/tx/9ce7f7d821fa275afd25d4b64e036221375181d94ab3c17103e13adb073d8434) |
| Tripwire freeze tx (try 3, held as #4, vault frozen) | [1b78b576…](https://stellar.expert/explorer/testnet/tx/1b78b576891372bcf82d169c276926661ccee75083e48e9c03a11ffdb46562b1) |

After the demo: balance 87 XLM, 13 XLM spent, 3 strikes, frozen. The attacker received nothing, and a normal payment after the freeze was refused.

## License

MIT
