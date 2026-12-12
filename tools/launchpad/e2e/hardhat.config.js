require('@nomicfoundation/hardhat-ethers')
const { randomBytes } = require('node:crypto')
const { subtask } = require('hardhat/config')
const {
  TASK_COMPILE_SOLIDITY_GET_SOLC_BUILD,
} = require('hardhat/builtin-tasks/task-names')

subtask(TASK_COMPILE_SOLIDITY_GET_SOLC_BUILD).setAction(
  async ({ solcVersion }) => ({
    compilerPath: process.env.RIG_SOLC,
    isSolcJs: false,
    version: solcVersion,
    longVersion: '0.8.27+commit.40a35a09',
  }),
)
module.exports = {
  solidity: {
    version: '0.8.27',
    settings: { viaIR: true, optimizer: { enabled: true, runs: 200 } },
  },
  defaultNetwork: 'rig',
  networks: {
    rig: {
      url: 'http://127.0.0.1:18407',
      chainId: 125,
      accounts: Array.from(
        { length: 4 },
        () => '0x' + randomBytes(32).toString('hex'),
      ),
    },
  },
}
