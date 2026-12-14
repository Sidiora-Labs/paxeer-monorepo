const { expect } = require("chai");
const { ethers, network } = require("hardhat");
const { execFileSync } = require("node:child_process");

const day = 86400;
const zero = ethers.ZeroAddress;
function item(wallet, amount = 10, programme = 0, period = 19000) {
  return { programme, period, wallet, amount };
}
function id({ programme, period, wallet }) {
  return ethers.keccak256(
    ethers.AbiCoder.defaultAbiCoder().encode(
      ["uint8", "uint32", "address"],
      [programme, period, wallet]
    )
  );
}
function events(receipt, contract) {
  return receipt.logs
    .filter((log) => log.address === contract.target)
    .map((log) => contract.interface.parseLog(log));
}
function batch(n) {
  return Array.from({ length: n }, (_, i) =>
    item(ethers.getAddress(ethers.id(String(i)).slice(0, 42)), 1_000_000)
  );
}

describe("RewardPayout", function () {
  this.timeout(120000);
  let owner, key, other, a, b, c, token, vault, factory, pay;
  beforeEach(async function () {
    [owner, key, other, { address: a }, { address: b }, { address: c }] = await ethers.getSigners();
    token = await ethers.deployContract("MockERC20", ["Test USDL", "USDL", 6]);
    factory = await ethers.getContractFactory("RewardPayout");
    vault = await factory.deploy(token.target, owner.address, key.address, 100, 200, 300);
    await token.mint(owner.address, 2_000_000_000);
    await token.approve(vault.target, 2_000_000_000);
    await vault.fund(1000);
    pay = (items) => vault.connect(key).pay(items);
  });

  it("validates token precision and distinct roles, including rotation", async function () {
    const wrong = await ethers.deployContract("MockERC20", ["Wrong", "W", 18]);
    for (const addr of [zero, a, wrong.target]) {
      await expect(
        factory.deploy(addr, owner.address, key.address, 1, 2, 3)
      ).to.be.revertedWithCustomError(vault, "InvalidToken");
    }
    for (const addr of [zero, token.target]) {
      await expect(
        factory.deploy(token.target, addr, key.address, 1, 2, 3)
      ).to.be.revertedWithCustomError(vault, "InvalidAddress");
    }
    for (const addr of [zero, token.target, owner.address, vault.target]) {
      await expect(vault.setPayoutKey(addr)).to.be.revertedWithCustomError(vault, "InvalidAddress");
    }
    await expect(factory.deploy(token.target, a, a, 1, 2, 3)).to.be.revertedWithCustomError(
      vault,
      "InvalidAddress"
    );
    expect(await vault.TOKEN()).to.equal(token.target);
    expect(await vault.OWNER()).to.equal(owner.address);
    expect(await vault.payoutKey()).to.equal(key.address);
    const receipt = await vault.deploymentTransaction().wait();
    expect(events(receipt, vault).map((e) => Array.from(e.args))).to.deep.equal([
      [zero, key.address],
      [100n, 200n, 300n],
    ]);
  });

  it("restricts all administration to the owner and batches to the service", async function () {
    for (const actor of [key, other]) {
      const v = vault.connect(actor);
      for (const [op, args] of [
        ["fund", [1]],
        ["withdraw", [1]],
        ["setCaps", [1, 2, 3]],
        ["setPayoutKey", [b]],
        ["pause", []],
        ["unpause", []],
      ]) {
        await expect(v[op](...args)).to.be.revertedWithCustomError(vault, "Unauthorized");
      }
    }
    for (const actor of [owner, other]) {
      await expect(vault.connect(actor).pay([item(a)])).to.be.revertedWithCustomError(
        vault,
        "Unauthorized"
      );
    }
  });

  it("pauses immediately, allows treasury recovery and funding, then resumes", async function () {
    await pay([item(a)]);
    await expect(vault.pause()).to.emit(vault, "PauseToggled").withArgs(true);
    expect(await vault.emergencyPaused()).to.equal(true);
    await expect(vault.pause()).to.be.revertedWithCustomError(vault, "Paused");
    await expect(pay([item(b)])).to.be.revertedWithCustomError(vault, "Paused");
    await expect(vault.withdraw(991)).to.be.revertedWithCustomError(vault, "InsufficientBalance");
    await expect(vault.withdraw(990)).to.emit(vault, "Withdrawn").withArgs(owner.address, 990);
    expect(await token.balanceOf(owner.address)).to.equal(1_999_999_990);
    expect(await vault.balance()).to.equal(0);
    await expect(vault.fund(10)).to.emit(vault, "Funded").withArgs(owner.address, 10);
    await expect(vault.unpause()).to.emit(vault, "PauseToggled").withArgs(false);
    await expect(vault.unpause()).to.be.revertedWithCustomError(vault, "NotPaused");
    await pay([item(a), item(b)]);
    expect(await vault.balance()).to.equal(0);
    expect(await vault.periodSpent(0, 19000)).to.equal(20);
  });

  it("rejects malformed new items and zero flows atomically", async function () {
    for (const op of ["fund", "withdraw"])
      await expect(vault[op](0)).to.be.revertedWithCustomError(vault, "ZeroAmount");
    await expect(pay([])).to.be.revertedWithCustomError(vault, "EmptyBatch");
    for (const [bad, reason] of [
      [item(zero), "InvalidAddress"],
      [item(vault.target), "InvalidAddress"],
      [item(token.target), "InvalidAddress"],
      [item(b, 0), "ZeroAmount"],
      [item(b, 1, 0, 0), "InvalidPeriod"],
      [item(b, 1, 1, 0xffffffff), "InvalidPeriod"],
    ]) {
      await expect(pay([item(a), bad])).to.be.revertedWithCustomError(vault, reason);
    }
    await expect(pay([item(b, 1, 2)])).to.be.reverted;
    expect(await vault.paid(id(item(a)))).to.equal(false);
    expect(await vault.balance()).to.equal(1000);
  });

  it("derives the id on chain, skips replays and keeps the first amount in order", async function () {
    const x = item(a),
      y = item(b, 20),
      z = item(c, 30);
    expect(await vault.itemId(0, 19000, a)).to.equal(id(x));
    const first = events(await (await pay([x, item(a, 99), y])).wait(), vault);
    expect(first.map((e) => e.name)).to.deep.equal(["Paid", "Skipped", "Paid"]);
    expect(Array.from(first[0].args)).to.deep.equal([id(x), 0n, 19000n, a, 10n]);
    expect(Array.from(first[1].args)).to.deep.equal([id(x), 0n, 19000n, a, 99n]);
    await expect(pay([x])).to.emit(vault, "Skipped");
    await expect(pay([x, y])).not.to.emit(vault, "Paid");
    await expect(pay([y, item(a, 101), z]))
      .to.emit(vault, "Paid")
      .withArgs(id(z), 0, 19000, c, 30);
    expect(await vault.balance()).to.equal(940);
    expect(await token.balanceOf(a)).to.equal(10);
    expect(await vault.remaining(0, 19000)).to.deep.equal([100n, 140n, 240n]);
    await vault.setCaps(0, 0, 0);
    await vault.withdraw(940);
    await expect(pay([z, y, x])).not.to.emit(vault, "Paid");
  });

  it("enforces the single-item boundary", async function () {
    await expect(pay([item(a, 101)])).to.be.revertedWithCustomError(vault, "ItemCapExceeded");
    await pay([item(a, 100)]);
    expect(await vault.paid(id(item(a)))).to.equal(true);
  });

  it("keeps programme totals and replay state through key rotation and cap edits", async function () {
    await pay([item(a, 100)]);
    await expect(vault.setPayoutKey(other.address))
      .to.emit(vault, "PayoutKeyChanged")
      .withArgs(key.address, other.address);
    await expect(pay([item(b)])).to.be.revertedWithCustomError(vault, "Unauthorized");
    const v = vault.connect(other);
    await expect(v.pay([item(b, 100), item(c, 1)])).to.be.revertedWithCustomError(
      vault,
      "PeriodCapExceeded"
    );
    await v.pay([item(a), item(b, 100)]);
    expect(await vault.remaining(0, 19000)).to.deep.equal([100n, 0n, 100n]);
    await expect(vault.setCaps(99, 150, 180))
      .to.emit(vault, "CapsChanged")
      .withArgs(99, 150, 180);
    expect(await vault.remaining(0, 19000)).to.deep.equal([99n, 0n, 0n]);
    await expect(v.pay([item(c, 1)])).to.be.revertedWithCustomError(vault, "PeriodCapExceeded");
    await vault.setCaps(100, 200, 300);
    await v.pay([item(a, 100, 1)]);
    expect(await token.balanceOf(a)).to.equal(200);
  });

  it("shares the execution-day limit across periods and programmes and resets only that limit at midnight", async function () {
    const now = (await ethers.provider.getBlock("latest")).timestamp;
    const today = Math.floor(now / day) + 1;
    await network.provider.send("evm_setNextBlockTimestamp", [(today + 1) * day - 10]);
    await pay([item(a, 100, 0, today), item(a, 100, 1, today)]);
    await expect(pay([item(a, 100), item(b, 1)])).to.be.revertedWithCustomError(
      vault,
      "DailyCapExceeded"
    );
    await pay([item(a, 100)]);
    expect(await vault.dailySpent(today)).to.equal(300);
    await network.provider.send("evm_setNextBlockTimestamp", [(today + 1) * day]);
    await pay([item(a, 100), item(b, 1)]);
    expect(await vault.remaining(0, 19000)).to.deep.equal([100n, 99n, 299n]);
    expect(await vault.dailySpent(today + 1)).to.equal(1);
  });

  it("checks liquidity for fresh items before transfers", async function () {
    await vault.withdraw(980);
    await pay([item(a)]);
    await expect(pay([item(a), item(b), item(c)])).to.be.revertedWithCustomError(
      vault,
      "InsufficientBalance"
    );
    expect(await vault.paid(id(item(b)))).to.equal(false);
    await pay([item(a), item(b)]);
    expect(await vault.balance()).to.equal(0);
  });

  it("pays a contract rejecting empty calldata because ERC20 has no recipient callback", async function () {
    const recipient = await ethers.deployContract("PayoutTokenMock");
    await expect(owner.sendTransaction({ to: recipient.target, data: "0x", value: 0 })).to.be
      .reverted;
    await pay([item(recipient.target)]);
    expect(await token.balanceOf(recipient.target)).to.equal(10);
  });

  it("rolls back false returns, reverts, short credits and extra debits even on the last transfer", async function () {
    const mock = await ethers.deployContract("PayoutTokenMock");
    const v = await factory.deploy(mock.target, owner.address, key.address, 100, 200, 300);
    await mock.setFault(v.target, 1);
    await expect(v.fund(100)).to.be.revertedWithCustomError(v, "TransferFromFailed");
    await mock.setFault(v.target, 3);
    await expect(v.fund(100)).to.be.revertedWithCustomError(v, "UnexpectedBalance");
    await mock.setFault(zero, 0);
    await v.fund(100);
    await mock.setFault(owner.address, 4);
    await expect(v.withdraw(10)).to.be.revertedWithCustomError(v, "UnexpectedBalance");
    for (const fault of [1, 2, 3, 4]) {
      await mock.setFault(b, fault);
      await expect(v.connect(key).pay([item(a), item(b)])).to.be.revertedWithCustomError(
        v,
        fault < 3 ? "TransferFailed" : "UnexpectedBalance"
      );
      expect(await mock.balanceOf(a)).to.equal(0);
      expect(await v.balance()).to.equal(100);
      expect(await v.remaining(0, 19000)).to.deep.equal([100n, 200n, 300n]);
      expect(await v.paid(id(item(a)))).to.equal(false);
      expect(await v.paid(id(item(b)))).to.equal(false);
    }
  });

  it("conserves raw balances and pays each id once across seeded overlapping batches", async function () {
    let seed = 0x125;
    const random = (n) => {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed % n;
    };
    const pool = Array.from({ length: 80 }, (_, i) =>
      item([a, b, c][i % 3], 1 + random(10), Math.floor(i / 3) % 2, 18000 + Math.floor(i / 6))
    );
    await vault.setCaps(10, 1000, 1000);
    const seen = new Map();
    const totals = new Map([
      [a, 0n],
      [b, 0n],
      [c, 0n],
    ]);
    for (let round = 0; round < 24; round++) {
      const items = Array.from({ length: 1 + random(18) }, () => pool[random(pool.length)]);
      const before = await vault.balance();
      const logs = events(await (await pay(items)).wait(), vault);
      let delta = 0n;
      expect(logs.length).to.equal(items.length);
      for (const [i, x] of items.entries()) {
        const hash = id(x);
        expect(logs[i].args.id).to.equal(hash);
        expect(logs[i].name).to.equal(seen.has(hash) ? "Skipped" : "Paid");
        if (logs[i].name === "Paid") {
          const amount = logs[i].args.amount;
          seen.set(hash, (seen.get(hash) ?? 0n) + amount);
          expect(seen.get(hash)).to.equal(BigInt(x.amount));
          delta += amount;
          totals.set(x.wallet, totals.get(x.wallet) + amount);
        }
      }
      expect(before - (await vault.balance())).to.equal(delta);
      for (const [wallet, total] of totals) expect(await token.balanceOf(wallet)).to.equal(total);
    }
    expect(seen.size).to.be.greaterThan(40);
  });

  for (const size of [1, 50, 200]) {
    it(`settles ${size} fresh wallets in one batch`, async function () {
      await vault.setCaps(1_000_000, 1_000_000_000, 1_000_000_000);
      await vault.fund(1_000_000_000);
      const items = batch(size);
      const receipt = await (await pay(items)).wait();
      console.log("Batch gas", size, receipt.gasUsed.toString());
      expect(events(receipt, vault).length).to.equal(size);
      expect(await vault.balance()).to.equal(BigInt(1_000_001_000 - size * 1_000_000));
      expect(await vault.paid(id(items[size - 1]))).to.equal(true);
    });
  }

  it("prints exactly one offline creation transaction and rejects unrecognized flags", async function () {
    const args = [
      "scripts/deploy-reward-payout.js",
      token.target,
      owner.address,
      key.address,
      "100",
      "200",
      "300",
    ];
    const run = (extra = []) =>
      execFileSync(process.execPath, [...args, ...extra], { env: {}, stdio: "pipe" });
    const plan = JSON.parse(run().toString());
    expect(plan.mode).to.equal("dry-run");
    expect(plan.expectedChainId).to.equal(125);
    expect(plan.constructorArguments).to.deep.equal(args.slice(1));
    expect(plan.bytecodeHash).to.equal(ethers.keccak256(factory.bytecode));
    const tx = await factory.getDeployTransaction(...args.slice(1));
    expect(plan.transactions).to.deep.equal([{ to: null, value: "0", data: tx.data }]);
    expect(plan.initCodeHash).to.equal(ethers.keccak256(tx.data));
    expect(() => run(["--deploy=true"])).to.throw();
    expect(() => run(["--local-test-chain"])).to.throw();
  });
});
