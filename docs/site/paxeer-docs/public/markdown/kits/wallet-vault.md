<!-- Source: https://docs.paxeer.app/kits/wallet-vault/ -->

# Wallet vault

Apply local PIN checks and retry delays in a wallet client.

[SDKs and tools](https://docs.paxeer.app/kits) / Paxport

## Install

Use the following commands after the next release.

```
npm init -y
npm install @paxeer/wallet-vault@0.1.1
```

## Quickstart

Check the public interface without creating an account.

```
node --input-type=module -e "import {deriveAccount} from '@paxeer/wallet-vault'; console.log(typeof deriveAccount)"
```

## Source

See `sdk/wallet-vault` for the package, examples and changelog.
