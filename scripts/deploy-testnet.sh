#!/usr/bin/env bash
# Build, upload and deploy Leash to Stellar testnet with the Stellar CLI.
# Run from the repo root (on your PC or in a GitHub Codespace):
#   ./scripts/deploy-testnet.sh
# It creates two testnet identities (leash-owner, leash-agent) funded by
# Friendbot, deploys the factory and one vault (5 XLM per payment, 20 XLM a
# day), funds the vault with 100 testnet XLM, and allows one demo payee.
set -euo pipefail

NET=testnet
XLM=$(stellar contract id asset --asset native --network $NET)

for id in leash-owner leash-agent leash-shop; do
  stellar keys ls | grep -qx "$id" || stellar keys generate "$id" --network $NET --fund
done
OWNER=$(stellar keys address leash-owner)
AGENT=$(stellar keys address leash-agent)
SHOP=$(stellar keys address leash-shop)

echo "== Build (vault first: the factory embeds its interface)"
OUT=target/wasm32v1-none/release
mkdir -p $OUT
stellar contract build --package leash-vault --out-dir $OUT
stellar contract build --package leash-factory --out-dir $OUT

echo "== Upload vault Wasm"
VAULT_HASH=$(stellar contract upload --wasm target/wasm32v1-none/release/leash_vault.wasm --source leash-owner --network $NET)

echo "== Deploy factory"
FACTORY=$(stellar contract deploy --wasm target/wasm32v1-none/release/leash_factory.wasm \
  --source leash-owner --network $NET -- --vault_wasm_hash "$VAULT_HASH")

echo "== Create a vault through the factory"
SALT=$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')
VAULT=$(stellar contract invoke --id "$FACTORY" --source leash-owner --network $NET -- create \
  --owner "$OWNER" --agent "$AGENT" --token "$XLM" \
  --per_tx_cap 50000000 --daily_cap 200000000 --salt "$SALT" | tr -d '"')

echo "== Fund the vault with 100 XLM and allow the demo shop"
stellar contract invoke --id "$XLM" --source leash-owner --network $NET -- transfer \
  --from "$OWNER" --to "$VAULT" --amount 1000000000
stellar contract invoke --id "$VAULT" --source leash-owner --network $NET -- allow \
  --payee "$SHOP" --label "Before You Trust"

cat <<OUT

Leash is on testnet.
  Factory:  $FACTORY
  Vault:    $VAULT
  Owner:    $OWNER
  Agent:    $AGENT
  Shop:     $SHOP

Next:
  export LEASH_CONTRACT_ID=$VAULT
  export LEASH_AGENT_SECRET=\$(stellar keys show leash-agent)
  export LEASH_OWNER_SECRET=\$(stellar keys show leash-owner)
  export LEASH_SHOP_ADDRESS=$SHOP
  node scripts/demo.mjs
Dashboard: put NEXT_PUBLIC_LEASH_CONTRACT_ID=$VAULT and NEXT_PUBLIC_LEASH_FACTORY_ID=$FACTORY in apps/dashboard/.env.local
OUT
