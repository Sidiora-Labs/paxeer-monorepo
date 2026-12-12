"""Bind the owned-local indexer to the creations recorded by deploy.js."""

import base64, hashlib, json, secrets


def sha(data):
    return hashlib.sha256(data).hexdigest()


def bind(env, root, o, d, market, rpc, block):
    source = (o / "chain/deployments/rig-addresses.json").read_bytes()
    addresses = json.loads(source)
    records = addresses["_deployment"]["records"]
    roles = {
        "USDL": dict(
            address=market["quote"], kind="direct", runtimeHash=market["quoteHash"]
        )
    }
    creations = {market["quote"]: market["quoteTx"]}
    for (
        name
    ) in "EventEmitter ProtocolConfig Router Quoter SidioraFactory PoolRegistry FeeAccumulator SidioraNFT FeesRouter OpticalRegistry PoolBeacon".split():
        beacon = name == "PoolBeacon"
        impl = records["SidioraPool_impl" if beacon else name + "_impl"]
        rec = records[name if beacon else name + "_proxy"]
        roles[name] = dict(
            address=rec["address"],
            kind="beacon" if beacon else "erc1967",
            runtimeHash=rec["runtimeHash"],
            implementationAddress=impl["address"],
            implementationHash=impl["runtimeHash"],
        )
        for record in (rec, impl):
            creations[record["address"]] = record["txHash"]
    for key in env:
        if key.endswith("_ADDRESS") and key != "BIND_ADDRESS":
            name = key[:-8].replace("_", "").lower()
            if name == "factory":
                name = "sidiorafactory"
            env[key] = next(r["address"] for k, r in roles.items() if k.lower() == name)
    height = market["block"] - 1
    version = "private-fixture-rig"
    delivery = json.loads(base64.b64decode(env["DELIVERY_CONFIG_DOCUMENT"]))
    delivery["DeploymentID"] = version
    data = json.dumps(delivery).encode()
    env["DELIVERY_CONFIG_DOCUMENT"] = base64.b64encode(data).decode()
    env["DELIVERY_CONFIG_SHA256"] = sha(data)
    manifest = dict(
        schemaVersion=1,
        deploymentVersion=version,
        chainId=125,
        sourceManifestSha256=sha(source),
        activationHeight=height,
        status="active",
        roles=roles,
        native=dict(symbol="PAX", decimals=18),
        settlement=dict(symbol="USDL", decimals=6),
        creationFeeRaw="1000000",
        marketModel="AMM",
        graduation=False,
        coreOracleRequired=False,
        governance=dict(
            mode="timelock-handoff",
            expectedBeaconOwner=addresses["Timelock"],
            timelockDelaySeconds=addresses["_meta"]["timelockDelay"],
        ),
    )
    proof = dict(
        schemaVersion=1,
        realm="private_fixture",
        deployment=manifest,
        rpcUrl=rpc,
        genesisHash=market["genesis"],
        creationTransactions={k.lower(): v for k, v in creations.items()},
    )
    path = d / "proof.json"
    path.write_text(json.dumps(proof))
    env.update(
        DEPLOYMENT_REALM="private_fixture",
        PRIVATE_FIXTURE_MANIFEST_FILE=str(path),
        PRIVATE_FIXTURE_MANIFEST_SHA256=sha(path.read_bytes()),
        NATS_USERNAME="local",
        NATS_PASSWORD=secrets.token_hex(24),
    )
    env.pop("NATS_CREDENTIALS")
    catalog = (
        root / "sdk/launchpad/protocol/contracts/v1/chain/abi-catalog.json"
    ).read_bytes()
    # Keep the fields read by decode.Catalog within the runtime document cap.
    doc = json.loads(catalog)
    fields = (
        "name",
        "abiSha256",
        "sourceSha256",
        "buildInfoSha256",
        "compilerVersion",
        "abi",
    )
    doc["contracts"] = [
        {k: c[k] for k in fields}
        for c in doc["contracts"]
        if c["name"] in set(roles) | {"SidioraPool", "SidioraERC20"}
    ]
    catalog = json.dumps(doc, separators=(",", ":")).encode()
    abis = {c["name"]: c["abiSha256"] for c in doc["contracts"]}
    epochs = []
    for role, identity in roles.items():
        kind = "SidioraERC20" if role == "USDL" else role
        if kind in abis:
            epochs.append(
                dict(
                    Deployment=dict(
                        Address=identity["address"],
                        Role=kind,
                        ABIRevision=abis[kind],
                        From=dict(Block=height),
                    ),
                    Identity=identity,
                )
            )
    discovery = [
        dict(Role=k, ABIRevision=abis[k], Kind=kind, RuntimeHash=market[field])
        for k, kind, field in [
            ("SidioraERC20", "", "tokenHash"),
            ("SidioraPool", "beacon_proxy", "poolHash"),
        ]
    ]
    options = dict(
        DeploymentVersion=version,
        ActivationHeight=height,
        Roles=roles,
        CatalogJSON=base64.b64encode(catalog).decode(),
        Epochs=epochs,
        Discovery=discovery,
        GenesisHash=market["genesis"],
        CreationTransactions=creations,
        Timeout=15000000000,
    )
    receipt = dict(Realm="private_fixture", PrivateFixture=options)
    lc = json.loads(base64.b64decode(env["INDEXER_LIFECYCLE_CONFIG_DOCUMENT"]))
    lc["InitialCheckpointHeight"] = height
    lc["InitialCheckpointHash"] = block(height)["hash"]
    committed = lc["Committed"]
    committed.pop("Anchor")
    committed.pop("BlockIdentity")
    committed.update(
        GenesisHash=market["genesis"],
        ManifestDigest=sha(source),
        Epochs=[
            dict(
                Address=e["Deployment"]["Address"].lower(),
                Role=e["Deployment"]["Role"],
                ABIRevision=e["Deployment"]["ABIRevision"],
                ActivationHeight=height,
                ManifestDigest=sha(source),
            )
            for e in epochs
        ],
    )
    for kind, data in [("RECEIPT", receipt), ("LIFECYCLE", lc)]:
        key = "INDEXER_" + kind + "_CONFIG"
        path = d / (kind.lower() + ".json")
        path.write_text(json.dumps(data))
        env.pop(key + "_DOCUMENT")
        env[key + "_FILE"] = str(path)
        env[key + "_SHA256"] = sha(path.read_bytes())
