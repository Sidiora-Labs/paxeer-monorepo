# Chain 125 dry observer

Upload this directory as one build context. Use Linux amd64, one replica and no inbound port. Leave the entry point unchanged. Mount a private writable local volume on /opt/mm/data owned by UID 10001 with flock, atomic rename and fsync. Keep at least 1 GB free per day and monitor growth. The service never deletes evidence.

|Setting|Meaning|Default|
|---|---|---|
|MM_RPC|Public HTTPS read endpoint without credentials or query|https://api9.mainnet-beta.paxeer.network|
|MM_HOUSE|Public address to observe, inferred from placements, confirm before attribution|0x42d59d050510fb089a3e91b9fe47f369694113b3|
|MM_DATA|Private journal directory, use a new one when changing account or network|data|
|MM_EVENT_FROM|First decimal height for supplementary logs on a new tape, 0 selects current head|0|

No other settings are needed. Never supply credentials. One budget across all workers, three concurrent requests at most, 115 ms minimum start spacing. No parallel replicas during updates. Stop the old process first. Watch stdout for a health line each minute and increasing report, checkpoint and events heights. Interruptions, flat heights or a missing health line require investigation. A report is a sampled decision. Checkpoints advance much more slowly. Only the checkpoint sequence is audited per block. Preserve the files on restart. A missing trusted opening or operator checkpoint cannot be repaired by skipping a block.

For a direct launch unpack payload.tar beside start.sh and run sh start.sh. Run ./complete -blocks data/blocks -early data/blocks/state-H.json -late data/blocks/state-J.json -to K with actual heights H < J < K. Only use canonical checkpoints. A replay match proves consistency of the supplied evidence. No mode sends transactions.
