"""Generate a private variant of the repository validator fixture outside git."""
import os
from pathlib import Path
import shlex

root = Path(__file__).resolve().parents[5]
out = Path(os.environ["LPW_OUT"]).resolve()
assert root not in out.parents and out != root
script = (root / "tools/qualification/localnode/v6120-node.sh").read_text()


def change(old, new, count=1):
    global script
    assert script.count(old) == count, old
    script = script.replace(old, new)


change('ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/../../.." && pwd)',
       "ROOT=" + shlex.quote(str(root)))
change("NAMES=(deployer test validator)", "NAMES=(deployer test validator pilot taker)")
change("for index in 0 1 2; do", "for index in 0 1 2 3 4; do", 2)
change("return subprocess.check_output(['openssl', 'dgst', '-keccak-256', '-binary'], input=value)",
       "return bytes.fromhex(subprocess.check_output(['cast','keccak'], input=('0x'+value.hex()).encode()).decode().strip()[2:])")
change('jq -n --arg feeder', 'jq -n --arg btc "$(cat "$NODE_HOME/btc")" --arg feeder')
change('observations:(["60000"', 'observations:([$btc')
change('PUBKEY=$(python3', r'''echo 60000 > "$NODE_HOME/btc"
for index in 3 4; do
    name=${NAMES[$index]}
    printf -v MINT_DATA '40c10f19000000000000000000000000%s%064x' "${ETH_ADDRESSES[$index]#0x}" 10000000000
    evm_call deployer "$USDL" "$MINT_DATA"
    printf -v APPROVE_DATA '095ea7b3000000000000000000000000%s%064x' "${PERPS#0x}" 10000000000
    evm_call "$name" "$USDL" "$APPROVE_DATA"
    printf -v DEPOSIT_DATA '47e7ef24000000000000000000000000%s%064x' "${USDL#0x}" 10000000000
    evm_call "$name" "$PERPS" "$DEPOSIT_DATA"
    printf 'y\n' | "$PAXD" keys export "$name" --unsafe --unarmored-hex --home "$NODE_HOME" --keyring-backend test > "$NODE_HOME/$name.hex" 2>/dev/null
done
PUBKEY=$(python3''')
change('    wait_receipt "$hash"\n', '''    wait_receipt "$hash"
    echo "$sender $hash $LAST_RECEIPT_HEIGHT" >> "$NODE_HOME/setup.tsv"
''')
(out / "validator.sh").write_text(script)
