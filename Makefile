# make test   -> contract + SDK tests
# make build  -> contract Wasm + TypeScript packages
OUT := target/wasm32v1-none/release

wasm:
	mkdir -p $(OUT)
	stellar contract build --package leash-vault --out-dir $(OUT)
	stellar contract build --package leash-factory --out-dir $(OUT)

build: wasm
	npm run build

test:
	cargo test -p leash-vault
	$(MAKE) wasm
	cargo test -p leash-factory
	npm test
