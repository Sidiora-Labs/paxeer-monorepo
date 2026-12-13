// Independent chain-to-projection diagnostic for when the production UI cannot activate.
const { ethers } = require('hardhat')
const fs = require('node:fs')
const { setTimeout: sleep } = require('node:timers/promises')
const out = process.env.LPW_OUT

async function diagnostic(
  { traders, router, quote, result },
  count = 20,
  observe = async () => {},
) {
  const token = await ethers.getContractAt('MockERC20', result.token)
  for (let n = 0; !fs.existsSync(out + '/service-status.json'); n++) {
    if (n > 480) throw Error('Stack did not start')
    await sleep(500)
  }
  const record = (event) =>
    fs.appendFileSync(out + '/direct.ndjson', JSON.stringify(event) + '\n')
  async function send(wallet, contract, name, ...args) {
    const start = Date.now()
    const sent = await contract
      .connect(wallet)
      [name](...args, { gasLimit: 5000000n })
    let receipt
    for (let i = 0; i < 500; i++) {
      receipt = await ethers.provider.send('eth_getTransactionReceipt', [
        sent.hash,
      ])
      if (receipt) break
      await sleep(20)
    }
    const ms = Date.now()
    if (receipt?.status !== '0x1')
      throw Error('Missing or reverted transaction ' + sent.hash)
    const block = Number(receipt.blockNumber)
    if (name !== 'approve') await observe(ms, block, name)
    const header = await ethers.provider.getBlock(block)
    record({
      source: 'direct',
      wallet: wallet.address,
      target: sent.to,
      name,
      hash: sent.hash,
      block,
      start,
      ms,
      blockSeconds: header.timestamp,
    })
    return ms
  }
  let last = 0
  for (let i = 0; i < count; i++) {
    const trader = traders[i % 2]
    const buy = i % 4 < 2
    const asset = buy ? quote : token
    if ((await asset.allowance(trader.address, router.target)) === 0n)
      await send(trader, asset, 'approve', router.target, ethers.MaxUint256)
    await sleep(Math.max(0, last + 5000 - Date.now()))
    last = await send(
      trader,
      router,
      buy ? 'buy' : 'sell',
      result.pool,
      buy ? 10000000n : (await token.balanceOf(trader.address)) / 2n,
      0,
      Math.floor(Date.now() / 1000) + 300,
    )
  }
  await sleep(8000)
}
module.exports = diagnostic
if (require.main === module)
  require('./deploy.cjs')()
    .then((deployment) => diagnostic(deployment))
    .catch((e) => {
      console.error(e.shortMessage || e.message.split('\n')[0])
      process.exitCode = 1
    })
