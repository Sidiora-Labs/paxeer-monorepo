const { expect } = require("chai");
const { ethers, network } = require("hardhat");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const DAY = 86400;
const MAX = ethers.MaxUint256;
const ZERO = ethers.ZeroAddress;
const item = (wallet, amount = 1, programme = 0, period = 1) => ({
  programme,
  period,
  wallet,
  amount,
});
const rpc = (method, ...params) => network.provider.send(method, params);
const at = (timestamp) => rpc("evm_setNextBlockTimestamp", timestamp);
const logs = (vault, receipt) =>
  receipt.logs.filter((l) => l.address === vault.target).map((l) => vault.interface.parseLog(l));

// Hardhat only builds contracts/ by default. Keep these adversarial mocks in test/
// and compile them in memory with Hardhat's already installed solc-js.
function reviewFactories(signer) {
  const solc = require(require.resolve("solc", { paths: [require.resolve("hardhat")] }));
  const file = "RewardReviewToken.sol";
  const output = JSON.parse(
    solc.compile(
      JSON.stringify({
        language: "Solidity",
        sources: { [file]: { content: fs.readFileSync(path.join(__dirname, file), "utf8") } },
        settings: { outputSelection: { "*": { "*": ["abi", "evm.bytecode.object"] } } },
      })
    )
  );
  expect((output.errors || []).filter((e) => e.severity === "error")).to.deep.equal([]);
  return ["RewardReviewToken", "ReviewRole"].map((name) => {
    const c = output.contracts[file][name];
    return new ethers.ContractFactory(c.abi, c.evm.bytecode.object, signer);
  });
}

describe("RewardPayout independent review", function () {
  this.timeout(120000);
  let owner, key, other, a, b, c, v, t, factory, day, snapshot;
  const pay = (...items) => v.connect(key).pay(items);
  const id = (x) => v.itemId(x.programme, x.period, x.wallet);
  const rejects = (tx, error) => expect(tx).to.be.revertedWithCustomError(v, error);
  beforeEach(async function () {
    snapshot = await rpc("evm_snapshot");
    [owner, key, other, { address: a }, { address: b }, { address: c }] = await ethers.getSigners();
    day = Math.floor((await ethers.provider.getBlock("latest")).timestamp / DAY) + 1;
    await at(day * DAY + 100);
    t = await ethers.deployContract("PayoutTokenMock");
    factory = await ethers.getContractFactory("RewardPayout");
    v = await factory.deploy(t.target, owner.address, key.address, 10, 20, 30);
    await v.fund(100);
  });
  afterEach(async function () {
    await rpc("evm_revert", snapshot);
  });

  it("reconstructs ordered receipts including zero and oversized duplicates across resets", async function () {
    const x = item(a, 2),
      y = item(a, 3, 1),
      z = item(a, 5, 0, 2);
    const records = [];
    async function record(tx) {
      for (const log of logs(v, await (await tx).wait())) {
        const [hash, p, pd, w, n] = log.args;
        expect(hash).to.equal(
          ethers.keccak256(
            ethers.concat([p, pd, w].map((value) => ethers.zeroPadValue(ethers.toBeHex(value), 32)))
          )
        );
        records.push([log.name, p, pd, w, n]);
      }
    }
    await record(pay(x, item(a.toLowerCase(), 10), y));
    await v.pause();
    await rejects(pay(x), "Paused");
    await v.unpause();
    await v.setPayoutKey(other.address);
    await v.setCaps(1, 1, 1);
    await record(v.connect(other).pay([item(a, MAX), item(a, 0)]));
    await at((day + 1) * DAY);
    await v.setCaps(10, 20, 30);
    await record(v.connect(other).pay([y, z, x]));
    expect(records).to.deep.equal([
      ["Paid", 0n, 1n, a, 2n],
      ["Skipped", 0n, 1n, a, 10n],
      ["Paid", 1n, 1n, a, 3n],
      ["Skipped", 0n, 1n, a, MAX],
      ["Skipped", 0n, 1n, a, 0n],
      ["Skipped", 1n, 1n, a, 3n],
      ["Paid", 0n, 2n, a, 5n],
      ["Skipped", 0n, 1n, a, 2n],
    ]);
    expect(await v.dailySpent(day)).to.equal(5);
    expect(await v.dailySpent(day + 1)).to.equal(5);
    expect(await v.periodSpent(0, 1)).to.equal(2);
    expect(await t.balanceOf(a)).to.equal(10);
    expect(await v.balance()).to.equal(90);
  });

  it("rejects noncanonical enum, period and address words even for paid IDs", async function () {
    await pay(item(a));
    const data = v.interface.encodeFunctionData("pay", [[item(a)]]);
    for (const [index, value] of [
      [0, 2],
      [0, 255],
      [0, 256],
      [1, 2n ** 32n + 1n],
      [2, 2n ** 160n + BigInt(a)],
    ]) {
      const offset = 10 + 64 * (2 + index);
      const malformed =
        data.slice(0, offset) + ethers.toBeHex(value, 32).slice(2) + data.slice(offset + 64);
      await expect(key.sendTransaction({ to: v.target, data: malformed })).to.be.reverted;
    }
    for (const wallet of [ZERO, v.target]) await rejects(pay(item(wallet)), "InvalidAddress");
    expect(await v.balance()).to.equal(99);
  });

  it("saturates reduced budgets and enforces each exact limit and one above", async function () {
    await rejects(pay(item(a, 11)), "ItemCapExceeded");
    await pay(item(a, 10), item(b, 10));
    await rejects(pay(item(c)), "PeriodCapExceeded");
    await v.setCaps(9, 19, 19);
    expect(await v.remaining(0, 1)).to.deep.equal([9n, 0n, 0n]);
    await rejects(pay(item(c)), "PeriodCapExceeded");
    await rejects(pay(item(c, 1, 1)), "DailyCapExceeded");
    for (const [caps, error] of [
      [[0, 20, 30], "ItemCapExceeded"],
      [[10, 0, 30], "PeriodCapExceeded"],
      [[10, 20, 0], "DailyCapExceeded"],
    ]) {
      await v.setCaps(...caps);
      await rejects(pay(item(c, 1, 1)), error);
    }
    await v.setCaps(10, 20, 30);
    await pay(item(b, MAX), item(c, 10, 1), item(c, MAX, 1));
    await rejects(pay(item(a, 1, 1)), "DailyCapExceeded");
    expect(await v.dailySpent(day)).to.equal(30);
    expect(await v.balance()).to.equal(70);
  });

  it("blocks wrap in period, batch total and daily spend independently", async function () {
    await v.setCaps(MAX, MAX, MAX);
    await pay(item(a));
    for (const items of [[item(b, MAX)], [item(b, MAX, 1), item(c, 1, 0, 2)], [item(b, MAX, 1)]]) {
      await expect(pay(...items)).to.be.revertedWithPanic(0x11);
      expect(await v.paid(await id(items[0]))).to.equal(false);
      expect(await v.periodSpent(1, 1)).to.equal(0);
      expect(await v.dailySpent(day)).to.equal(1);
      expect(await v.balance()).to.equal(99);
    }
    await rejects(pay(item(b, MAX - 1n)), "InsufficientBalance");
  });

  it("uses block days without narrowing the execution day at uint32 max", async function () {
    await rejects(pay(item(a, 1, 0, 0)), "InvalidPeriod");
    await rejects(pay(item(a, 1, 0, day + 1)), "InvalidPeriod");
    await pay(item(a), item(a, 1, 0, day));
    const last = 0xffffffff;
    await at(last * DAY - 1);
    await rejects(pay(item(a, 1, 0, last)), "InvalidPeriod");
    await at(last * DAY);
    await pay(item(a, 1, 0, last));
    await at((last + 1) * DAY);
    await pay(item(b, 1, 0, last), item(a, 1, 0, last));
    expect(await v.dailySpent(last + 1)).to.equal(1);
    expect(await v.dailySpent(0)).to.equal(0);
    expect(await v.periodSpent(0, last)).to.equal(2);
  });

  it("permits exactly two daily budgets one second apart, including backdated self-payments", async function () {
    const drain = (p) => [p, p - 1, p - 2].map((pd) => item(key.address, 10, 0, pd));
    const midnight = (day + 1) * DAY;
    await at(midnight - 2);
    await rejects(pay(item(a, 1, 0, day + 1)), "InvalidPeriod");
    await at(midnight - 1);
    await pay(...drain(day));
    await at(midnight);
    await pay(item(key.address, 10, 0, day + 1), ...drain(day - 3).slice(0, 2));
    await rejects(pay(item(a)), "DailyCapExceeded");
    expect(await t.balanceOf(key.address)).to.equal(60);
    expect(await v.balance()).to.equal(40);
    await at(midnight + DAY);
    await pay(...drain(day - 5));
    expect(await t.balanceOf(key.address)).to.equal(90);
  });

  it("exercises all external reads and writes for each role, including old key reinstatement", async function () {
    const views = {
      TOKEN: [],
      OWNER: [],
      payoutKey: [],
      itemCap: [],
      periodCap: [],
      dailyCap: [],
      paid: [await id(item(a))],
      periodSpent: [0, 1],
      dailySpent: [day],
      remaining: [0, 1],
      balance: [],
      itemId: [0, 1, a],
      emergencyPaused: [],
      PAUSER_ROLE: [],
    };
    const admin = {
      fund: [1],
      withdraw: [1],
      setCaps: [10, 20, 30],
      setPayoutKey: [key.address],
      pause: [],
      unpause: [],
    };
    expect(
      v.interface.fragments
        .filter((f) => f.type === "function")
        .map((f) => f.name)
        .sort()
    ).to.deep.equal([...Object.keys(views), ...Object.keys(admin), "pay"].sort());
    for (const actor of [other, key, owner]) {
      const caller = v.connect(actor);
      for (const [name, args] of Object.entries(views))
        expect(await caller[name](...args)).to.deep.equal(await v[name](...args));
      for (const [name, args] of Object.entries(admin)) {
        if (actor === owner) await caller[name](...args);
        else await rejects(caller[name](...args), "Unauthorized");
      }
      if (actor === key) await caller.pay([item(a)]);
      else await rejects(caller.pay([item(b)]), "Unauthorized");
    }
    for (const bad of [owner.address, ZERO, t.target, v.target])
      await rejects(v.setPayoutKey(bad), "InvalidAddress");
    await v.setPayoutKey(other.address);
    await rejects(pay(item(b)), "Unauthorized");
    await v.setPayoutKey(key.address);
    await pay(item(a, 10), item(b));
    expect(await v.balance()).to.equal(98);
  });

  it("shows dust finality persists after revocation even without exhausting a budget", async function () {
    await pay(item(a));
    await v.setPayoutKey(other.address);
    await expect(v.connect(other).pay([item(a, 10)])).to.emit(v, "Skipped");
    expect(await t.balanceOf(a)).to.equal(1);
    expect(await v.remaining(0, 1)).to.deep.equal([10n, 19n, 29n]);
    await v.setCaps(10, 3, 30);
    await v.connect(other).pay([item(b), item(c)]);
    await rejects(v.connect(other).pay([item(owner.address)]), "PeriodCapExceeded");
    await v.withdraw(97);
    expect(await v.balance()).to.equal(0);
  });

  it("rejects the token as a recipient and keeps the entire deposit recoverable", async function () {
    t = await ethers.deployContract("MockERC20", ["Review", "USD", 6]);
    v = await factory.deploy(t.target, owner.address, key.address, 10, 20, 30);
    await t.mint(owner.address, 100);
    await t.approve(v.target, 100);
    await v.fund(100);
    await rejects(pay(item(t.target, 10)), "InvalidAddress");
    expect(await v.paid(await id(item(t.target)))).to.equal(false);
    expect(await t.balanceOf(t.target)).to.equal(0);
    await v.withdraw(100);
    expect(await t.balanceOf(owner.address)).to.equal(100);
  });

  it("rolls back a full vault credit when the treasury loses an extra unit", async function () {
    await t.setFault(v.target, 4);
    const before = await t.balanceOf(owner.address);
    await rejects(v.fund(10), "UnexpectedBalance");
    expect(await t.balanceOf(owner.address)).to.equal(before);
    expect(await v.balance()).to.equal(100);
  });

  it("accounts for direct deposits outside vault events and rolls back faulty transfers", async function () {
    const direct = await (await t.transfer(v.target, 7)).wait();
    expect(logs(v, direct)).to.deep.equal([]);
    for (const fault of [1, 2, 3, 4]) {
      await t.setFault(v.target, fault);
      await rejects(v.fund(10), fault < 3 ? "TransferFromFailed" : "UnexpectedBalance");
      await t.setFault(owner.address, fault);
      await rejects(v.withdraw(10), fault < 3 ? "TransferFailed" : "UnexpectedBalance");
      await t.setFault(b, fault);
      await rejects(
        pay(item(a, 10), item(b, 10)),
        fault < 3 ? "TransferFailed" : "UnexpectedBalance"
      );
      expect(await v.balance()).to.equal(107);
      expect(await t.balanceOf(owner.address)).to.equal(999893);
      for (const wallet of [a, b]) {
        expect(await t.balanceOf(wallet)).to.equal(0);
        expect(await v.paid(await id(item(wallet)))).to.equal(false);
      }
      expect(await v.dailySpent(day)).to.equal(0);
      expect(await v.periodSpent(0, 1)).to.equal(0);
    }
    await t.setFault(ZERO, 0);
    await pay(item(a, 7));
    await v.pause();
    await v.withdraw(100);
    expect(await v.balance()).to.equal(0);
    expect(await t.balanceOf(owner.address)).to.equal(999993);
  });

  it("isolates a poison recipient or invalid item without losing earlier or later awards", async function () {
    await t.setFault(b, 2);
    for (const [bad, error] of [
      [item(b), "TransferFailed"],
      [item(b, 0), "ZeroAmount"],
    ]) {
      await rejects(pay(item(a), bad, item(c)), error);
      expect(await v.balance()).to.equal(100);
      expect(await v.dailySpent(day)).to.equal(0);
      for (const wallet of [a, b, c]) expect(await v.paid(await id(item(wallet)))).to.equal(false);
    }
    await pay(item(a), item(c));
    await rejects(pay(item(b)), "TransferFailed");
    await t.setFault(ZERO, 0);
    await pay(item(a), item(b), item(c));
    expect(await v.balance()).to.equal(97);
    for (const wallet of [a, b, c]) expect(await t.balanceOf(wallet)).to.equal(1);
  });

  for (const payFirst of [true, false]) {
    it(
      "serialises withdrawal and payment in one block, pay first = " + payFirst,
      async function () {
        const opts = (priority) => ({
          gasLimit: 500000,
          maxPriorityFeePerGas: BigInt(priority) * 10n ** 9n,
          maxFeePerGas: 100n * 10n ** 9n,
        });
        await rpc("evm_setAutomine", false);
        let payment, withdrawal;
        try {
          payment = await v.connect(key).pay([item(a, 10)], opts(payFirst ? 2 : 1));
          withdrawal = await v.withdraw(100, opts(payFirst ? 1 : 2));
          await rpc("evm_mine");
        } finally {
          await rpc("evm_setAutomine", true);
        }
        const [p, w] = await Promise.all(
          [payment, withdrawal].map((tx) => ethers.provider.getTransactionReceipt(tx.hash))
        );
        expect(p.blockNumber).to.equal(w.blockNumber);
        expect([p.status, w.status]).to.deep.equal(payFirst ? [1, 0] : [0, 1]);
        expect((payFirst ? w : p).logs).to.be.empty;
        expect(await v.paid(await id(item(a)))).to.equal(payFirst);
        expect(await v.balance()).to.equal(payFirst ? 90 : 0);
        if (payFirst) await v.withdraw(90);
        expect(await v.balance()).to.equal(0);
        expect(await t.balanceOf(owner.address)).to.equal(payFirst ? 999990 : 1000000);
      }
    );
  }

  it("bounds failed oversized work to that call and leaves owner recovery independent", async function () {
    const batch = Array.from({ length: 80 }, (_, i) => item(a, 1, 0, i + 1));
    await v.setCaps(1, 1, 100);
    const tx = await v.connect(key).pay(batch, { gasLimit: 12000000 });
    const used = (await tx.wait()).gasUsed;
    const replay = (await (await v.connect(key).pay(batch)).wait()).gasUsed;
    console.log("80 fresh / duplicate gas", String(used), String(replay));
    expect(used).to.be.greaterThan(replay);
    await expect(v.connect(key).pay(batch, { gasLimit: 150000 })).to.be.rejected;
    await v.withdraw(20);
    expect(await v.balance()).to.equal(0);
  });

  it("blocks all nine authorised cross-call combinations during token callbacks", async function () {
    const [Token, Role] = reviewFactories(owner);
    const token = await Token.deploy(),
      treasury = await Role.deploy(),
      signer = await Role.deploy();
    const vault = await factory.deploy(token.target, treasury.target, signer.target, 10, 20, 30);
    await token.mint(treasury.target, 100);
    const operations = [
      [treasury, vault.interface.encodeFunctionData("fund", [10])],
      [treasury, vault.interface.encodeFunctionData("withdraw", [1])],
      [signer, vault.interface.encodeFunctionData("pay", [[item(b)]])],
    ];
    for (const [role, data] of operations) {
      for (const [outer, call] of [
        ...operations.slice(0, 2),
        [
          signer,
          vault.interface.encodeFunctionData("pay", [
            [item(a, 1, 0, Number(await token.balanceOf(a)) + 1)],
          ]),
        ],
      ]) {
        // Reset the recorded revert selector for each attempt.
        await token.hook(
          role.target,
          role.interface.encodeFunctionData("invoke", [vault.target, data])
        );
        await outer.invoke(vault.target, call);
        expect(await token.failure()).to.equal(
          vault.interface.getError("ReentrancyGuardReentrantCall").selector
        );
      }
    }
    expect(await vault.balance()).to.equal(24);
    expect(await token.balanceOf(treasury.target)).to.equal(73);
    expect(await token.balanceOf(a)).to.equal(3);
    expect(await token.balanceOf(b)).to.equal(0);
  });

  it("rejects owner callbacks while the token lets the batch finish", async function () {
    const [Token, Role] = reviewFactories(owner);
    const token = await Token.deploy();
    const treasury = await Role.deploy();
    const vault = await factory.deploy(token.target, treasury.target, key.address, 10, 20, 30);
    await token.mint(vault.target, 8);
    const pause = vault.interface.encodeFunctionData("pause");
    const calls = [
      pause,
      vault.interface.encodeFunctionData("unpause"),
      vault.interface.encodeFunctionData("setPayoutKey", [other.address]),
      vault.interface.encodeFunctionData("setCaps", [0, 0, 0]),
    ];
    for (const [i, data] of calls.entries()) {
      await token.hook(
        treasury.target,
        treasury.interface.encodeFunctionData("invoke", [vault.target, data])
      );
      const batch = [item(a, 1, 0, i + 1), item(b, 1, 0, i + 1)];
      const receipt = await (await vault.connect(key).pay(batch)).wait();
      expect(await token.failure()).to.equal(
        vault.interface.getError("ReentrancyGuardReentrantCall").selector
      );
      expect(logs(vault, receipt).map((e) => e.name)).to.deep.equal(["Paid", "Paid"]);
    }
    expect(await vault.emergencyPaused()).to.equal(false);
    expect(await vault.balance()).to.equal(0);
    await treasury.invoke(vault.target, pause);
    await expect(vault.connect(key).pay([item(c)])).to.be.revertedWithCustomError(vault, "Paused");
  });

  it("accepts uint256 max once and refuses another unit even after direct replenishment", async function () {
    const [Token] = reviewFactories(owner);
    const token = await Token.deploy();
    const vault = await factory.deploy(token.target, owner.address, key.address, MAX, MAX, MAX);
    await token.mint(owner.address, MAX);
    await vault.fund(MAX);
    await vault.connect(key).pay([item(a, MAX)]);
    expect(await token.balanceOf(a)).to.equal(MAX);
    expect(await vault.remaining(0, 1)).to.deep.equal([MAX, 0n, 0n]);
    await token.mint(vault.target, 1);
    for (const programme of [0, 1]) {
      await expect(vault.connect(key).pay([item(b, 1, programme)])).to.be.revertedWithPanic(0x11);
    }
    expect(await vault.dailySpent(day)).to.equal(MAX);
    expect(await vault.periodSpent(0, 1)).to.equal(MAX);
    expect(await vault.balance()).to.equal(1);
  });

  it("demonstrates the trust boundary of per-transfer Paid checks", async function () {
    const [Token] = reviewFactories(owner);
    const token = await Token.deploy();
    const vault = await factory.deploy(token.target, owner.address, key.address, 10, 20, 30);
    await token.mint(owner.address, 20);
    await vault.fund(20);
    await token.clawBackOnSecondCredit(a, b);
    const receipt = await (await vault.connect(key).pay([item(a, 10), item(b, 10)])).wait();
    expect(logs(vault, receipt).map((e) => [e.name, e.args.wallet, e.args.amount])).to.deep.equal([
      ["Paid", a, 10n],
      ["Paid", b, 10n],
    ]);
    expect(await token.balanceOf(a)).to.equal(9);
    expect(await token.balanceOf(b)).to.equal(10);
    expect(await token.balanceOf(token.target)).to.equal(1);
    expect(await vault.balance()).to.equal(0);
  });

  it("rejects a predicted vault address in either constructor role", async function () {
    for (const asOwner of [true, false]) {
      const predicted = ethers.getCreateAddress({
        from: owner.address,
        nonce: await owner.getNonce(),
      });
      await rejects(
        factory.deploy(
          t.target,
          asOwner ? predicted : owner.address,
          asOwner ? key.address : predicted,
          10,
          20,
          30
        ),
        "InvalidAddress"
      );
    }
  });
});

// Execute the actual CLI source with real ethers encoding but no RPC or signing capability.
describe("RewardPayout offline deployment review", function () {
  const source = fs.readFileSync(
    path.resolve(__dirname, "../../scripts/deploy-reward-payout.js"),
    "utf8"
  );
  const artifact = require("../../artifacts/contracts/protocol/RewardPayout.sol/RewardPayout.json");
  const args = ["a", "b", "c"]
    .map((x) => "0x" + x.repeat(40))
    .concat(["0", "9007199254740993", String(MAX)]);
  async function run(argv, chainId = 125n, expected = "125", fail = false) {
    const marker = ethers.hexlify(ethers.randomBytes(32));
    const calls = [],
      output = [];
    const processStub = {
      argv: ["node", "script", ...argv],
      env: { PRIVATE_KEY: marker, CHAIN_ID: expected, RPC_URL: "https://invalid.invalid" },
      exitCode: 0,
    };
    let sent;
    class Provider {
      constructor() {
        calls.push("provider");
      }
      async getNetwork() {
        calls.push("network");
        return { chainId };
      }
      destroy() {
        calls.push("destroy");
      }
    }
    class Wallet {
      constructor() {
        calls.push("wallet");
      }
      async sendTransaction(tx) {
        calls.push("send");
        if (fail) throw new Error(marker);
        sent = tx;
        return { hash: "mock", wait: async () => ({ contractAddress: "mock" }) };
      }
    }
    const capture = (...parts) => output.push(parts.join(" "));
    await vm.runInNewContext(source, {
      process: processStub,
      console: { log: capture, error: capture, warn: capture },
      require(name) {
        if (name === "ethers") return { ethers: { ...ethers, JsonRpcProvider: Provider, Wallet } };
        if (name === "../artifacts/contracts/protocol/RewardPayout.sol/RewardPayout.json")
          return artifact;
        throw new Error("Unexpected CLI dependency");
      },
    });
    expect(output.join(" ").includes(marker)).to.equal(false);
    return { code: processStub.exitCode, calls, output, sent };
  }
  it("does not touch a provider without the exact seventh flag, even with credentials present", async function () {
    const dry = await run(args);
    expect(dry.calls).to.be.empty;
    expect(dry.code).to.equal(0);
    expect(JSON.parse(dry.output[0]).mode).to.equal("dry-run");
    const invalid = [
      [],
      args.slice(1),
      [...args, "--deploy=true"],
      [...args, "--deploy", "extra"],
      [...args, "--local-test-chain"],
      [...args, "--deploy", "--local-test-chain", "extra"],
      [...args.slice(0, 5), String(MAX + 1n), "--deploy"],
      [...args.slice(0, 5), "-1"],
      [ZERO, ...args.slice(1)],
      [args[1], ...args.slice(1)],
    ];
    for (let i = 0; i < 6; i++) invalid.push([...args.slice(0, i), "--deploy", ...args.slice(i)]);
    for (const argv of invalid) {
      const r = await run(argv);
      expect(r.code).to.equal(1);
      expect(r.calls).to.be.empty;
    }
  });
  it("checks configured chain before wallet construction and hides errors containing credentials", async function () {
    for (const expected of ["", "126", "bad"]) {
      const r = await run([...args, "--deploy"], 125n, expected);
      expect(r.code).to.equal(1);
      expect(r.calls).to.deep.equal(expected ? ["provider", "network", "destroy"] : []);
    }
    const r = await run([...args, "--deploy"], 125n, "125", true);
    expect(r.code).to.equal(1);
    expect(r.calls).to.deep.equal(["provider", "network", "wallet", "send", "destroy"]);
  });
  it("pins the network before signing and matches printed constructor data byte for byte", async function () {
    const dry = JSON.parse((await run(args)).output[0]);
    expect(dry.expectedChainId).to.equal(125);
    const deploy = [...args, "--deploy"];
    const local = [...deploy, "--local-test-chain"];
    for (const [argv, chain] of [
      [deploy, 1n],
      [deploy, 31337n],
      [local, 1n],
      [local, 125n],
    ]) {
      const r = await run(argv, chain, String(chain));
      expect(r.code).to.equal(1);
      expect(r.calls).to.deep.equal(["provider", "network", "destroy"]);
    }
    for (const [argv, chain] of [
      [deploy, 125n],
      [local, 31337n],
    ]) {
      const r = await run(argv, chain, String(chain));
      expect(r.code).to.equal(0);
      expect(r.calls).to.deep.equal(["provider", "network", "wallet", "send", "destroy"]);
      expect(r.sent.chainId).to.equal(chain);
      const plan = JSON.parse(r.output[0]);
      expect(plan).to.deep.equal({ ...dry, mode: "deploy", expectedChainId: Number(chain) });
      const encoded = ethers.AbiCoder.defaultAbiCoder().encode(
        ["address", "address", "address", "uint256", "uint256", "uint256"],
        plan.constructorArguments
      );
      expect(plan.constructorArguments).to.deep.equal([
        ...args.slice(0, 3).map(ethers.getAddress),
        ...args.slice(3),
      ]);
      expect(r.sent.data).to.equal(artifact.bytecode + encoded.slice(2));
      expect(plan.transactions).to.deep.equal([{ to: null, value: "0", data: r.sent.data }]);
      expect(plan.initCodeHash).to.equal(ethers.keccak256(r.sent.data));
    }
  });
});
