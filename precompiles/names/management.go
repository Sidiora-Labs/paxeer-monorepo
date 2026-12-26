package names

func (c *call) manage(m method, a args) []byte {
	switch m.RawName {
	case "setRecordsApprovalForAll":
		c.put("records.operator", flag(a[1].(bool)), addressWord(c.caller), addressWord(a.addr(0)))
		c.emit("RecordsApprovalForAll(address,address,bool)", c.caller, a.addr(0), a[1])
	case "setPrice":
		tier := a[0].(uint8)
		check(tier >= 3 && tier <= 5, "InvalidConfiguration")
		c.put("param.price", vToHash(a.num(1)), word(uint64(tier)))
		c.emit("PriceSet(uint8,uint256)", tier, a.num(1))
	case "setReserved":
		c.put("param.reserved", flag(a[1].(bool)), a.hash(0))
		c.emit("ReservedSet(bytes32,bool)", a.hash(0), a[1])
	case "setCommitmentAges":
		check(a.num(0).Sign() > 0 && a.num(0).Cmp(a.num(1)) < 0, "InvalidConfiguration")
		c.put("param.minCommitmentAge", vToHash(a.num(0)))
		c.put("param.maxCommitmentAge", vToHash(a.num(1)))
		c.emit("CommitmentAgesSet(uint256,uint256)", a.num(0), a.num(1))
	case "setTreasury":
		check(validAuthority(a.addr(0)), "InvalidConfiguration")
		c.put("param.treasury", addressWord(a.addr(0)))
		c.emit("TreasurySet(address)", a.addr(0))
	case "setEmergencyCouncil":
		check(validAuthority(a.addr(0)), "InvalidConfiguration")
		c.put("param.emergency", addressWord(a.addr(0)))
		c.emit("EmergencyCouncilSet(address)", a.addr(0))
	case "proposeGovernance":
		next := a.addr(0)
		check(validAuthority(next), "InvalidConfiguration")
		if next == c.caller {
			next = Address{}
		}
		c.put("param.pendingGovernance", addressWord(next))
		c.emit("GovernanceProposed(address)", a.addr(0))
	case "acceptGovernance":
		c.put("param.governance", addressWord(c.caller))
		c.put("param.pendingGovernance", Hash{})
		c.emit("GovernanceSet(address)", c.caller)
	case "setMinRegistrationDuration":
		check(a.num(0).Sign() > 0 && a.num(0).Cmp(c.num("param.maxDuration")) <= 0, "InvalidConfiguration")
		c.put("param.minDuration", vToHash(a.num(0)))
		c.emit("MinRegistrationDurationSet(uint256)", a.num(0))
	case "setMaxRegistrationDuration":
		check(a.num(0).Sign() > 0 && a.num(0).Cmp(c.num("param.minDuration")) >= 0, "InvalidConfiguration")
		c.put("param.maxDuration", vToHash(a.num(0)))
		c.emit("MaxRegistrationDurationSet(uint256)", a.num(0))
	case "setResolvers":
		check(a.addr(0) == Contract && a.addr(1) == Contract, "InvalidConfiguration")
		c.emit("ResolversSet(address,address)", Contract, Contract)
	case "setRegistrarController":
		check(a.addr(0) == Contract, "InvalidConfiguration")
		c.emit("RegistrarControllerSet(address)", Contract)
	case "addController":
		check(a.addr(0) != Contract, "InvalidConfiguration")
		check(a.addr(0) != (Address{}), "InvalidRecipient")
		c.put("controller.enabled", word(1), addressWord(a.addr(0)))
		c.emit("ControllerAdded(address)", a.addr(0))
	case "removeController":
		check(a.addr(0) != Contract, "InvalidConfiguration")
		c.put("controller.enabled", Hash{}, addressWord(a.addr(0)))
		c.emit("ControllerRemoved(address)", a.addr(0))
	case "freeze":
		n := a.hash(0)
		c.put("resolver.frozen", word(1), n)
		c.store(c.digest(n), Hash{})
		c.emit("ContenthashChanged(bytes32,bytes)", n, []byte{})
		c.emit("Frozen(bytes32)", n)
	case "unfreeze":
		c.put("resolver.frozen", Hash{}, a.hash(0))
		c.emit("Unfrozen(bytes32)", a.hash(0))
	case "pause":
		c.put("param.paused", word(1))
		c.emit("Paused(address)", c.caller)
	case "unpause":
		c.put("param.paused", Hash{})
		c.emit("Unpaused(address)", c.caller)
	default:
		panic(m.Sig)
	}
	return nil
}
