package app

import (
	"bytes"
	"encoding/json"
	"fmt"
	"maps"
	"slices"

	abci "github.com/Sidiora-Labs/Paxeer-X-Network/consensus/abci/types"
	evmkeeper "github.com/Sidiora-Labs/Paxeer-X-Network/modules/evm/keeper"
	"github.com/Sidiora-Labs/Paxeer-X-Network/precompiles/names"
	"github.com/Sidiora-Labs/Paxeer-X-Network/sdk/client"
	"github.com/Sidiora-Labs/Paxeer-X-Network/sdk/codec"
	cdctypes "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/codec/types"
	sdk "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/types"
	"github.com/Sidiora-Labs/Paxeer-X-Network/sdk/types/module"
	upgradetypes "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/x/upgrade/types"
	"github.com/ethereum/go-ethereum/common"
	"github.com/gorilla/mux"
	"github.com/grpc-ecosystem/grpc-gateway/runtime"
	"github.com/spf13/cobra"
)

var (
	_ module.AppModuleBasic   = namesModule{}
	_ module.AppModuleGenesis = namesModule{}
)

type namesModule struct{ app *App }

type appModuleManager struct{ *module.Manager }

// Historical plans must neither install names before its plan nor drop it
// from the version map of a chain that already has it at genesis.
func (m appModuleManager) RunMigrations(ctx sdk.Context, cfg module.Configurator, from module.VersionMap) (module.VersionMap, error) {
	manager := *m.Manager
	if _, installed := from[names.ModuleName]; !installed {
		order := manager.OrderMigrations
		if order == nil {
			order = module.DefaultMigrationsOrder(manager.ModuleNames())
		}
		manager.OrderMigrations = slices.DeleteFunc(slices.Clone(order), func(name string) bool { return name == names.ModuleName })
	}
	return manager.RunMigrations(ctx, cfg, from)
}

func (namesModule) Name() string                                                { return names.ModuleName }
func (namesModule) RegisterLegacyAminoCodec(*codec.LegacyAmino)                 {}
func (namesModule) RegisterInterfaces(cdctypes.InterfaceRegistry)               {}
func (namesModule) RegisterRESTRoutes(client.Context, *mux.Router)              {}
func (namesModule) RegisterGRPCGatewayRoutes(client.Context, *runtime.ServeMux) {}
func (namesModule) GetTxCmd() *cobra.Command                                    { return nil }
func (namesModule) GetQueryCmd() *cobra.Command                                 { return nil }

func (namesModule) DefaultGenesis(codec.JSONCodec) json.RawMessage {
	b, err := json.Marshal(names.Defaults())
	if err != nil {
		panic(err)
	}
	return b
}
func (namesModule) ValidateGenesis(_ codec.JSONCodec, _ client.TxEncodingConfig, b json.RawMessage) error {
	_, err := genesisNames(b)
	return err
}
func (m namesModule) ValidateGenesisStream(cdc codec.JSONCodec, config client.TxEncodingConfig, ch <-chan json.RawMessage) error {
	for b := range ch {
		if err := m.ValidateGenesis(cdc, config, b); err != nil {
			return err
		}
	}
	return nil
}

// EVM export carries the state, so its empty module object is valid.
func genesisNames(b json.RawMessage) (*names.Parameters, error) {
	if len(b) == 0 {
		return nil, nil
	}
	var fields map[string]json.RawMessage
	if err := json.Unmarshal(b, &fields); err != nil {
		return nil, err
	}
	if fields != nil && len(fields) == 0 {
		return nil, nil
	}
	p, err := names.ParseParameters(b)
	if err != nil {
		return nil, err
	}
	return &p, nil
}

func (m namesModule) InitGenesis(ctx sdk.Context, _ codec.JSONCodec, b json.RawMessage) []abci.ValidatorUpdate {
	p, err := genesisNames(b)
	if err != nil {
		logger.Error("invalid names genesis; writes disabled", "error", err)
	}
	code := m.app.EvmKeeper.GetCode(ctx, names.Contract)
	if len(code) > 0 {
		if !bytes.Equal(code, []byte{0xfe}) {
			panic("unexpected code at names address")
		}
		return nil
	}
	if p != nil {
		m.app.installNames(ctx, *p)
	} else {
		logger.Info("names unconfigured at genesis; writes disabled")
		m.app.EvmKeeper.SetCode(ctx, names.Contract, []byte{0xfe})
	}
	return nil
}

// EVM export carries all current parameters and records.
func (namesModule) ExportGenesis(sdk.Context, codec.JSONCodec) json.RawMessage {
	return json.RawMessage("{}")
}
func (m namesModule) ExportGenesisStream(ctx sdk.Context, cdc codec.JSONCodec) <-chan json.RawMessage {
	ch := make(chan json.RawMessage, 1)
	ch <- m.ExportGenesis(ctx, cdc)
	close(ch)
	return ch
}

func namesGate() evmkeeper.CustomPrecompileActivation {
	return evmkeeper.CustomPrecompileActivation{Upgrade: NamesUpgrade, Modules: map[common.Address][]string{names.Contract: {names.ModuleName}}}
}
func (app *App) installNames(ctx sdk.Context, p names.Parameters) {
	p.Write(func(k, v common.Hash) { app.EvmKeeper.SetState(ctx, names.Contract, k, v) })
	app.EvmKeeper.SetCode(ctx, names.Contract, []byte{0xfe})
}
func (app *App) runNamesUpgrade(ctx sdk.Context, plan upgradetypes.Plan, from module.VersionMap) (module.VersionMap, error) {
	if plan.Name != NamesUpgrade || plan.Height <= 0 || plan.Height != ctx.BlockHeight() {
		return nil, fmt.Errorf("invalid names plan %q at %d", plan.Name, plan.Height)
	}
	if len(app.EvmKeeper.GetCode(ctx, names.Contract)) != 0 {
		return nil, fmt.Errorf("names address already has code")
	}
	defaults := names.Defaults()
	occupied := false
	defaults.Write(func(k, v common.Hash) {
		if app.EvmKeeper.GetState(ctx, names.Contract, k) != (common.Hash{}) {
			occupied = true
		}
	})
	if occupied || app.EvmKeeper.GetState(ctx, names.Contract, names.Slot("param.paused")) != (common.Hash{}) || app.EvmKeeper.GetState(ctx, names.Contract, names.Slot("param.pendingGovernance")) != (common.Hash{}) {
		return nil, fmt.Errorf("names address already initialized")
	}
	var info struct {
		UpgradeType string          `json:"upgradeType"`
		Names       json.RawMessage `json:"names"`
	}
	if plan.Info != "" {
		if err := json.Unmarshal([]byte(plan.Info), &info); err != nil {
			return nil, err
		}
	}
	source := "code"
	if info.Names != nil {
		source = "plan"
	} else {
		info.Names = namesModule{}.DefaultGenesis(nil)
	}
	p, err := names.ParseParameters(info.Names)
	if err != nil {
		return nil, err
	}
	if source == "plan" {
		p.Write(func(k, _ common.Hash) {
			if app.EvmKeeper.GetState(ctx, names.Contract, k) != (common.Hash{}) {
				occupied = true
			}
		})
		if occupied {
			return nil, fmt.Errorf("names parameter already initialized")
		}
	}
	logger.Info("installing names", "source", source)
	app.installNames(ctx, p)
	versions := maps.Clone(from)
	if versions == nil {
		versions = module.VersionMap{}
	}
	versions[names.ModuleName] = 1
	return versions, nil
}
