# Side-by-side OTA pilot: offline preflight

Use a separate reviewed component directory, a signed lower-sequence **runner-only** seed, and the reviewed runner-only update ZIP. The update ZIP from GitHub Actions is the inner `package.zip`, not the downloaded Actions archive. Review the matching source commit, then source the expected inner digests, component-lock digest, and publisher SPKI pin from independent approvals. Do not derive approval pins from untrusted input at run time.

The component lock is a JSON object mapping `ota/...` paths to reviewed SHA-256 values. Use the actual bootstrap source chosen for the pilot. The preflight checks required immutable bootstrap components, the seed's pinned RSA publisher and signed manifest, seed/candidate ZIP contents and independently pinned hashes, and strict sequence ordering. It reads only the named inputs and prints a JSON finding; it does not inspect or change any existing Windows installation, start a worker, register a device, send a network request, or interact with SAP. It is not installer or pilot approval.

```sh
python3 scripts/desktop-agent/ota-adoption-preflight.py \
  --channel staging --seed <signed-seed-directory> --seed-sha256 <approved-seed-inner-sha256> \
  --candidate <reviewed-inner-package.zip> --candidate-sha256 <approved-candidate-inner-sha256> \
  --candidate-version 2.0.0 --candidate-sequence 2 \
  --publisher <approved-public-key.pem> --publisher-spki-sha256 <approved-der-spki-sha256> \
  --components-root <reviewed-desktop-agent-source-directory> \
  --components-lock <reviewed-lock.json> --components-lock-sha256 <approved-lock-sha256>
```

Run it with independently provisioned staging inputs. Once it passes, proceed only on an isolated Windows test device through the existing prepare-only seed setup, signed slot selection, no-business heartbeat, and measured rollback. Record legacy runner hash and the separately backed-up pairing/config and startup state on that test device; do not stop or overwrite an operational agent. Keep the exact reviewed candidate ZIP through promotion; environment-specific sealing and rollout remain separate.
