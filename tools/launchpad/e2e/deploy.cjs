const fs = require('node:fs')
const { ethers, network } = require('hardhat')
const rpc = (method, ...params) => network.provider.send(method, params)
async function deploy() {
  if (
    network.name !== 'rig' ||
    (await rpc('eth_chainId')) !== '0x7d' ||
    !(await rpc('web3_clientVersion')).toLowerCase().includes('anvil') ||
    (await rpc('eth_blockNumber')) !== '0x0'
  )
    throw Error('Expected fresh private Anvil 125')
  const [admin, ...traders] = await ethers.getSigners()
  for (const signer of [admin, ...traders]) {
    await rpc(
      'anvil_setBalance',
      signer.address,
      ethers.toQuantity(ethers.parseEther('1000')),
    )
  }
  const quote = await ethers.deployContract('MockERC20', [
    'Local USDL',
    'USDL',
    6,
  ])
  await quote.waitForDeployment()
  process.env.USDL_ADDRESS = quote.target
  process.env.TIMELOCK_DELAY = '172800'
  for (const signer of [admin, ...traders])
    await (await quote.mint(signer.address, 100000000000n)).wait()
  const addresses = await require('./scripts/deploy').main()
  const timelock = await ethers.getContractAt('Timelock', addresses.Timelock)
  const plan = addresses._governance.beaconAcceptance
  await rpc(
    'evm_setNextBlockTimestamp',
    Math.max(plan.eta, Math.floor(Date.now() / 1000)),
  )
  await (
    await timelock.executeTransaction(plan.target, 0, plan.data, plan.eta)
  ).wait()
  const beacon = await ethers.getContractAt('PoolBeacon', addresses.PoolBeacon)
  if ((await beacon.owner()) !== addresses.Timelock)
    throw Error('Beacon handoff failed')
  const router = await ethers.getContractAt('Router', addresses.Router_proxy)
  await (await quote.approve(router.target, ethers.MaxUint256)).wait()
  const args = ['Local Market', 'RIG', 0, ethers.ZeroAddress]
  const [token, pool] = await router.createMarket.staticCall(...args)
  const creation = await (await router.createMarket(...args)).wait()
  const result = {
    quoteTx: quote.deploymentTransaction().hash,
    quoteHash: ethers.keccak256(await ethers.provider.getCode(quote.target)),
    tokenHash: ethers.keccak256(await ethers.provider.getCode(token)),
    poolHash: ethers.keccak256(await ethers.provider.getCode(pool)),
    chain: 125,
    token,
    pool,
    router: router.target,
    quote: quote.target,
    creation: creation.hash,
    block: creation.blockNumber,
    wallets: [],
    genesis: (await ethers.provider.getBlock(0)).hash,
  }
  for (const signer of traders) {
    result.wallets.push({
      address: signer.address,
      balance: String(await quote.balanceOf(signer.address)),
      allowance: String(await quote.allowance(signer.address, router.target)),
    })
  }
  await rpc('evm_setIntervalMining', 1)
  fs.writeFileSync('market.json', JSON.stringify(result, null, 2))
  console.log('Local market ready', pool)
  return { traders, router, quote, result }
}
module.exports = deploy
if (require.main === module)
  deploy().catch((e) => {
    console.error(e.shortMessage || e.message.split('\n')[0])
    process.exitCode = 1
  })
