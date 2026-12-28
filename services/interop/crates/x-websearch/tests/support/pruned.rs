// A loopback RPC transcript. Search, signature exchange and journals run
// in four independent instances. Fulfilment and refund are simulated.
use super::*;
use x_websearch::submit::{self, STATUS_FULFILLED, STATUS_REFUNDED};
use x_websearch::watch::WatchOwnership;

fn rule(method: &str, params: Value, answer: Value) -> Rule {
    Rule {
        method: method.to_owned(),
        params,
        answer,
        once: false,
        used: false,
    }
}

fn pruned() -> Outcome<Node> {
    let mut rules = load_rules(&["watch.json"])?;
    let logs = rules.iter_mut().find(|r| r.method == "eth_getLogs").ok_or("no logs")?;
    logs.params[0]["fromBlock"] = json!("0x1c");
    for log in logs.answer["result"].as_array_mut().ok_or("events")? {
        log["blockHash"] = log["transactionHash"].clone();
    }
    let mut original = logs.params.clone();
    original[0]["fromBlock"] = json!("0x19");
    rules.push(rule("eth_getLogs", original, json!({"error": {
        "code": -32000, "message": "requested fromBlock 25 is before earliest available block 28"
    }})));
    rules.push(rule("eth_chainId", json!([]), json!({"result":format!("0x{CHAIN_ID:x}")})));
    for (tag, height) in [("earliest", 1), ("0x19", 25), ("0x1b", 27)] {
        rules.push(rule("eth_getBlockByNumber", json!([tag, false]), json!({"error":{
            "code": -32000,
            "message":format!("requested height {height} has been pruned; earliest available is 28")
        }})));
    }
    rules.push(rule("eth_getBlockByNumber", json!(["0x1c", false]), json!({"result":{"number":"0x1c"}})));
    Node::with_rules(rules)
}

fn status(id: u64, state: u8) -> Rule {
    let mut call = submit::selector(submit::GET_REQUEST_SIGNATURE).to_vec();
    call.extend([0; 24]);
    call.extend(id.to_be_bytes());
    let mut tuple = [0_u8; 11 * 32];
    tuple[24..32].copy_from_slice(&id.to_be_bytes());
    tuple[8 * 32 + 31] = state;
    rule("eth_call", json!([{"to":hex0x(&XWEB_PRECOMPILE),"data":hex0x(&call)}, "latest"]),
         json!({"result":hex0x(&tuple)}))
}

#[test]
fn four_watchers_recover_and_three_agree_on_a_paid_search() -> Outcome {
    let scratch = Scratch::new("pruned-four")?;
    let node = pruned()?;
    let mut set = AttestorSet { signers: Vec::new(), threshold: 3 };
    let mut peers = Vec::new();
    let mut copies = Vec::new();
    for i in 1..=4 {
        let data = scratch.0.join(format!("instance-{i}"));
        let mut watcher = RequestWatcher::open(node.rpc()?, 2, &data.join("watch"), Some(25))?
            .with_chain_id(CHAIN_ID)?
            .with_ownership(WatchOwnership::Ordinary)?;
        let requests = match watcher.poll() {
            Ok(requests) => requests,
            Err(error) => {
                assert_eq!(watcher.next_block(), Some(25));
                assert!(watcher.poll().is_err());
                assert_eq!(watcher.next_block(), Some(25));
                assert_eq!(node.calls("eth_getLogs"), 2);
                return Err(fail(format!("two rejected polls stuck at 25: {error}")));
            }
        };
        assert_eq!(watcher.skipped_blocks(), 3);
        assert_eq!(watcher.next_block(), Some(31));
        assert_eq!(requests.len(), 2);
        assert!(requests.iter().all(|r| r.paid != [0; 32]));
        assert_eq!(requests[0].block_number, 28);
        let question = &requests[1];
        assert_eq!(question.request_id, 8);
        let index = Arc::new(WebIndex::open(&data)?);
        index.put("https://example.invalid/page", "Paxeer", "Paxeer X Network web search")?;
        index.commit()?;
        let engine = Attestor::new(
            SigningKey::random(&mut k256::elliptic_curve::rand_core::OsRng),
            CHAIN_ID, Arc::new(loopback_fetcher()?), index,
            Arc::new(ContentStore::open(&data, &[])?),
        );
        set.signers.push(engine.signer());
        let answer = engine.attest(question)?;
        assert!(!answer.response.is_empty());
        let copy = sidecar(&data.join("exchange"), &peers, answer)?;
        // Leave one signer out of the successful quorum.
        if i <= 2 {
            peers.push(copy.url.clone());
        }
        copies.push((watcher, copy));
    }
    let two = &copies[1].1.exchange;
    assert_eq!(two.collect(8, &set), 2);
    assert!(two.ready(8, &set).is_none());
    let three = &copies[3].1.exchange;
    assert_eq!(three.collect(8, &set), 3);
    let ready = three.ready(8, &set).ok_or("missing quorum")?;
    assert_eq!(ready.signers.len(), 3);
    assert_eq!(ready.signatures.len(), 3);
    assert!(ready.signers.windows(2).all(|pair| pair[0] < pair[1]));
    assert_eq!(ready.request_id, 8);
    assert!(three.ready(7, &set).is_none());

    // The stand-in advances beyond #7's timeout and reports the two
    // terminal states through the actual getRequest decoder.
    let closed = Node::with_rules(vec![
        rule("eth_blockNumber", json!([]), json!({"result":"0x211"})),
        status(7, STATUS_REFUNDED),
        status(8, STATUS_FULFILLED),
    ])?;
    let rpc = closed.rpc()?;
    for (mut watcher, copy) in copies {
        let pending = watcher.work();
        assert_eq!(pending[0].request_id, 7);
        assert!(rpc.block_number()? > pending[0].timeout_height);
        for (id, state) in [(7, STATUS_REFUNDED), (8, STATUS_FULFILLED)] {
            assert_eq!(submit::request_status(&rpc, id)?, state);
            copy.exchange.forget(id);
            watcher.retire(id)?;
        }
        assert!(watcher.journal().is_empty());
    }
    Ok(())
}
