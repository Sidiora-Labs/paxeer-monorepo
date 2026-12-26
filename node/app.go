package app

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"math/big"
	"net/http"
	"os"
	"path/filepath"
	"reflect"
	"regexp"
	"runtime/debug"
	"strings"
	"sync"
	"sync/atomic"
	"time"

	"github.com/Sidiora-Labs/Paxeer-X-Network/admin"
	"github.com/Sidiora-Labs/Paxeer-X-Network/consensus/crypto/merkle"
	"github.com/Sidiora-Labs/Paxeer-X-Network/engine/deps/tasks"
	layerxcodec "github.com/Sidiora-Labs/Paxeer-X-Network/layerxproof/codec"
	"github.com/Sidiora-Labs/Paxeer-X-Network/sdk/baseapp"
	"github.com/Sidiora-Labs/Paxeer-X-Network/sdk/client"
	"github.com/Sidiora-Labs/Paxeer-X-Network/sdk/client/grpc/tmservice"
	"github.com/Sidiora-Labs/Paxeer-X-Network/sdk/client/rpc"
	"github.com/Sidiora-Labs/Paxeer-X-Network/sdk/codec"
	"github.com/Sidiora-Labs/Paxeer-X-Network/sdk/codec/types"
	cryptotypes "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/crypto/types"
	"github.com/Sidiora-Labs/Paxeer-X-Network/sdk/server/api"
	"github.com/Sidiora-Labs/Paxeer-X-Network/sdk/server/config"
	servergrpc "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/server/grpc"
	servertypes "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/server/types"
	storetypes "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/store/types"
	storev2_rootmulti "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/storev2/rootmulti"
	sdk "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/types"
	sdkerrors "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/types/errors"
	genesistypes "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/types/genesis"
	"github.com/Sidiora-Labs/Paxeer-X-Network/sdk/types/module"
	"github.com/Sidiora-Labs/Paxeer-X-Network/sdk/types/occ"
	"github.com/Sidiora-Labs/Paxeer-X-Network/sdk/version"
	"github.com/Sidiora-Labs/Paxeer-X-Network/sdk/x/auth"
	"github.com/Sidiora-Labs/Paxeer-X-Network/sdk/x/auth/ante"
	authrest "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/x/auth/client/rest"
	authkeeper "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/x/auth/keeper"
	authsims "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/x/auth/simulation"
	authtx "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/x/auth/tx"
	authtypes "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/x/auth/types"
	"github.com/Sidiora-Labs/Paxeer-X-Network/sdk/x/auth/vesting"
	vestingtypes "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/x/auth/vesting/types"
	"github.com/Sidiora-Labs/Paxeer-X-Network/sdk/x/authz"
	authzkeeper "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/x/authz/keeper"
	authzmodule "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/x/authz/module"
	"github.com/Sidiora-Labs/Paxeer-X-Network/sdk/x/bank"
	bankkeeper "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/x/bank/keeper"
	banktypes "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/x/bank/types"
	"github.com/Sidiora-Labs/Paxeer-X-Network/sdk/x/capability"
	capabilitykeeper "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/x/capability/keeper"
	capabilitytypes "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/x/capability/types"
	distr "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/x/distribution"
	distrclient "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/x/distribution/client"
	distrkeeper "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/x/distribution/keeper"
	distrtypes "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/x/distribution/types"
	"github.com/Sidiora-Labs/Paxeer-X-Network/sdk/x/evidence"
	evidencekeeper "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/x/evidence/keeper"
	evidencetypes "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/x/evidence/types"
	"github.com/Sidiora-Labs/Paxeer-X-Network/sdk/x/feegrant"
	feegrantkeeper "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/x/feegrant/keeper"
	feegrantmodule "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/x/feegrant/module"
	"github.com/Sidiora-Labs/Paxeer-X-Network/sdk/x/genutil"
	genutiltypes "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/x/genutil/types"
	"github.com/Sidiora-Labs/Paxeer-X-Network/sdk/x/gov"
	govclient "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/x/gov/client"
	govkeeper "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/x/gov/keeper"
	govtypes "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/x/gov/types"
	"github.com/Sidiora-Labs/Paxeer-X-Network/sdk/x/params"
	paramsclient "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/x/params/client"
	paramskeeper "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/x/params/keeper"
	paramstypes "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/x/params/types"
	paramproposal "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/x/params/types/proposal"
	"github.com/Sidiora-Labs/Paxeer-X-Network/sdk/x/slashing"
	slashingkeeper "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/x/slashing/keeper"
	slashingtypes "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/x/slashing/types"
	"github.com/Sidiora-Labs/Paxeer-X-Network/sdk/x/staking"
	stakingkeeper "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/x/staking/keeper"
	stakingtypes "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/x/staking/types"
	"github.com/Sidiora-Labs/Paxeer-X-Network/sdk/x/upgrade"
	upgradeclient "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/x/upgrade/client"
	upgradekeeper "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/x/upgrade/keeper"
	upgradetypes "github.com/Sidiora-Labs/Paxeer-X-Network/sdk/x/upgrade/types"
	storekeys "github.com/Sidiora-Labs/Paxeer-X-Network/storage/common/keys"
	paxdb "github.com/Sidiora-Labs/Paxeer-X-Network/storage/db_engine/types"
	"github.com/ethereum/go-ethereum/common"
	"github.com/ethereum/go-ethereum/core"
	"github.com/ethereum/go-ethereum/core/tracing"
	ethtypes "github.com/ethereum/go-ethereum/core/types"
	"github.com/ethereum/go-ethereum/core/vm"
	"github.com/ethereum/go-ethereum/ethclient"
	ethparams "github.com/ethereum/go-ethereum/params"
	ethrpc "github.com/ethereum/go-ethereum/rpc"
	"github.com/holiman/uint256"
	"github.com/paxeer-network/paxlog"
	"golang.org/x/sync/errgroup"
	"google.golang.org/grpc"

	abci "github.com/Sidiora-Labs/Paxeer-X-Network/consensus/abci/types"
	tmcfg "github.com/Sidiora-Labs/Paxeer-X-Network/consensus/config"
	tmos "github.com/Sidiora-Labs/Paxeer-X-Network/consensus/libs/os"
	tmutils "github.com/Sidiora-Labs/Paxeer-X-Network/consensus/libs/utils"
	tmproto "github.com/Sidiora-Labs/Paxeer-X-Network/consensus/proto/tendermint/types"
	tmtypes "github.com/Sidiora-Labs/Paxeer-X-Network/consensus/types"
	gigaexecutor "github.com/Sidiora-Labs/Paxeer-X-Network/engine/executor"
	gigaconfig "github.com/Sidiora-Labs/Paxeer-X-Network/engine/executor/config"
	gigalib "github.com/Sidiora-Labs/Paxeer-X-Network/engine/executor/lib"
	gigaprecompiles "github.com/Sidiora-Labs/Paxeer-X-Network/engine/executor/precompiles"
	gigautils "github.com/Sidiora-Labs/Paxeer-X-Network/engine/executor/utils"
	"github.com/Sidiora-Labs/Paxeer-X-Network/interchain/modules/apps/transfer"
	ibctransferkeeper "github.com/Sidiora-Labs/Paxeer-X-Network/interchain/modules/apps/transfer/keeper"
	ibctransfertypes "github.com/Sidiora-Labs/Paxeer-X-Network/interchain/modules/apps/transfer/types"
	ibc "github.com/Sidiora-Labs/Paxeer-X-Network/interchain/modules/core"
	ibcclient "github.com/Sidiora-Labs/Paxeer-X-Network/interchain/modules/core/02-client"
	ibcclientclient "github.com/Sidiora-Labs/Paxeer-X-Network/interchain/modules/core/02-client/client"
	ibcclienttypes "github.com/Sidiora-Labs/Paxeer-X-Network/interchain/modules/core/02-client/types"
	ibcporttypes "github.com/Sidiora-Labs/Paxeer-X-Network/interchain/modules/core/05-port/types"
	ibchost "github.com/Sidiora-Labs/Paxeer-X-Network/interchain/modules/core/24-host"
	ibckeeper "github.com/Sidiora-Labs/Paxeer-X-Network/interchain/modules/core/keeper"
	appante "github.com/Sidiora-Labs/Paxeer-X-Network/node/ante"
	"github.com/Sidiora-Labs/Paxeer-X-Network/node/antedecorators"
	"github.com/Sidiora-Labs/Paxeer-X-Network/node/benchmark"
	"github.com/Sidiora-Labs/Paxeer-X-Network/node/legacyabci"
	appparams "github.com/Sidiora-Labs/Paxeer-X-Network/node/params"
	"github.com/Sidiora-Labs/Paxeer-X-Network/node/upgrades"
	"github.com/Sidiora-Labs/Paxeer-X-Network/precompiles"
	launchpadprecompile "github.com/Sidiora-Labs/Paxeer-X-Network/precompiles/launchpad"
	launchpadv610precompile "github.com/Sidiora-Labs/Paxeer-X-Network/precompiles/launchpad/legacy/v610"
	layerxexchangeprecompile "github.com/Sidiora-Labs/Paxeer-X-Network/precompiles/layerxexchange"
	"github.com/Sidiora-Labs/Paxeer-X-Network/precompiles/names"
	perpsprecompile "github.com/Sidiora-Labs/Paxeer-X-Network/precompiles/perps"
	"github.com/Sidiora-Labs/Paxeer-X-Network/precompiles/pmmmath"
	pricefeedprecompile "github.com/Sidiora-Labs/Paxeer-X-Network/precompiles/pricefeed"
	spotprecompile "github.com/Sidiora-Labs/Paxeer-X-Network/precompiles/spot"
	putils "github.com/Sidiora-Labs/Paxeer-X-Network/precompiles/utils"
	evmrpc "github.com/Sidiora-Labs/Paxeer-X-Network/rpc"
	evmrpcconfig "github.com/Sidiora-Labs/Paxeer-X-Network/rpc/config"
	wasmkeeper "github.com/Sidiora-Labs/Paxeer-X-Network/wasm/x/wasm/keeper"
	"github.com/gogo/protobuf/proto"
	"github.com/gorilla/mux"
	"github.com/rakyll/statik/fs"

	epochmodule "github.com/Sidiora-Labs/Paxeer-X-Network/modules/epoch"
	epochmodulekeeper "github.com/Sidiora-Labs/Paxeer-X-Network/modules/epoch/keeper"
	epochmoduletypes "github.com/Sidiora-Labs/Paxeer-X-Network/modules/epoch/types"
	"github.com/Sidiora-Labs/Paxeer-X-Network/modules/evm"
	evmante "github.com/Sidiora-Labs/Paxeer-X-Network/modules/evm/ante"
	"github.com/Sidiora-Labs/Paxeer-X-Network/modules/evm/blocktest"
	evmconfig "github.com/Sidiora-Labs/Paxeer-X-Network/modules/evm/config"
	evmkeeper "github.com/Sidiora-Labs/Paxeer-X-Network/modules/evm/keeper"
	"github.com/Sidiora-Labs/Paxeer-X-Network/modules/evm/querier"
	"github.com/Sidiora-Labs/Paxeer-X-Network/modules/evm/replay"
	evmstate "github.com/Sidiora-Labs/Paxeer-X-Network/modules/evm/state"
	evmtypes "github.com/Sidiora-Labs/Paxeer-X-Network/modules/evm/types"
	launchpadmodule "github.com/Sidiora-Labs/Paxeer-X-Network/modules/launchpad"
	launchpadkeeper "github.com/Sidiora-Labs/Paxeer-X-Network/modules/launchpad/keeper"
	launchpadv610keeper "github.com/Sidiora-Labs/Paxeer-X-Network/modules/launchpad/legacy/v610/keeper"
	launchpadtypes "github.com/Sidiora-Labs/Paxeer-X-Network/modules/launchpad/types"
	layerxagentmodule "github.com/Sidiora-Labs/Paxeer-X-Network/modules/layerxagent"
	layerxagentkeeper "github.com/Sidiora-Labs/Paxeer-X-Network/modules/layerxagent/keeper"
	layerxagenttypes "github.com/Sidiora-Labs/Paxeer-X-Network/modules/layerxagent/types"
	layerxanchormodule "github.com/Sidiora-Labs/Paxeer-X-Network/modules/layerxanchor"
	layerxanchorkeeper "github.com/Sidiora-Labs/Paxeer-X-Network/modules/layerxanchor/keeper"
	layerxanchortypes "github.com/Sidiora-Labs/Paxeer-X-Network/modules/layerxanchor/types"
	layerxauthmodule "github.com/Sidiora-Labs/Paxeer-X-Network/modules/layerxauth"
	layerxauthkeeper "github.com/Sidiora-Labs/Paxeer-X-Network/modules/layerxauth/keeper"
	layerxauthtypes "github.com/Sidiora-Labs/Paxeer-X-Network/modules/layerxauth/types"
	layerxbridgemodule "github.com/Sidiora-Labs/Paxeer-X-Network/modules/layerxbridge"
	layerxbridgeclient "github.com/Sidiora-Labs/Paxeer-X-Network/modules/layerxbridge/client/cli"
	layerxbridgekeeper "github.com/Sidiora-Labs/Paxeer-X-Network/modules/layerxbridge/keeper"
	layerxbridgetypes "github.com/Sidiora-Labs/Paxeer-X-Network/modules/layerxbridge/types"
	layerxchainsmodule "github.com/Sidiora-Labs/Paxeer-X-Network/modules/layerxchains"
	layerxchainskeeper "github.com/Sidiora-Labs/Paxeer-X-Network/modules/layerxchains/keeper"
	layerxchainstypes "github.com/Sidiora-Labs/Paxeer-X-Network/modules/layerxchains/types"
	layerxcustodymodule "github.com/Sidiora-Labs/Paxeer-X-Network/modules/layerxcustody"
	layerxcustodykeeper "github.com/Sidiora-Labs/Paxeer-X-Network/modules/layerxcustody/keeper"
	layerxcustodytypes "github.com/Sidiora-Labs/Paxeer-X-Network/modules/layerxcustody/types"
	layerxexchangemodule "github.com/Sidiora-Labs/Paxeer-X-Network/modules/layerxexchange"
	layerxexchangekeeper "github.com/Sidiora-Labs/Paxeer-X-Network/modules/layerxexchange/keeper"
	layerxexchangetypes "github.com/Sidiora-Labs/Paxeer-X-Network/modules/layerxexchange/types"
	layerxgov "github.com/Sidiora-Labs/Paxeer-X-Network/modules/layerxgov"
	layerxgovclient "github.com/Sidiora-Labs/Paxeer-X-Network/modules/layerxgov/client/cli"
	layerxgovtypes "github.com/Sidiora-Labs/Paxeer-X-Network/modules/layerxgov/types"
	layerxledgermodule "github.com/Sidiora-Labs/Paxeer-X-Network/modules/layerxledger"
	layerxledgerkeeper "github.com/Sidiora-Labs/Paxeer-X-Network/modules/layerxledger/keeper"
	layerxledgertypes "github.com/Sidiora-Labs/Paxeer-X-Network/modules/layerxledger/types"
	layerxpaymodule "github.com/Sidiora-Labs/Paxeer-X-Network/modules/layerxpay"
	layerxpaykeeper "github.com/Sidiora-Labs/Paxeer-X-Network/modules/layerxpay/keeper"
	layerxpaytypes "github.com/Sidiora-Labs/Paxeer-X-Network/modules/layerxpay/types"
	"github.com/Sidiora-Labs/Paxeer-X-Network/modules/lxphost"
	"github.com/Sidiora-Labs/Paxeer-X-Network/modules/mint"
	mintclient "github.com/Sidiora-Labs/Paxeer-X-Network/modules/mint/client/cli"
	mintkeeper "github.com/Sidiora-Labs/Paxeer-X-Network/modules/mint/keeper"
	minttypes "github.com/Sidiora-Labs/Paxeer-X-Network/modules/mint/types"
	oraclemodule "github.com/Sidiora-Labs/Paxeer-X-Network/modules/oracle"
	oraclekeeper "github.com/Sidiora-Labs/Paxeer-X-Network/modules/oracle/keeper"
	oracletypes "github.com/Sidiora-Labs/Paxeer-X-Network/modules/oracle/types"
	perpsmodule "github.com/Sidiora-Labs/Paxeer-X-Network/modules/perps"
	perpskeeper "github.com/Sidiora-Labs/Paxeer-X-Network/modules/perps/keeper"
	perpstypes "github.com/Sidiora-Labs/Paxeer-X-Network/modules/perps/types"
	pricefeedmodule "github.com/Sidiora-Labs/Paxeer-X-Network/modules/pricefeed"
	pricefeedkeeper "github.com/Sidiora-Labs/Paxeer-X-Network/modules/pricefeed/keeper"
	pricefeedtypes "github.com/Sidiora-Labs/Paxeer-X-Network/modules/pricefeed/types"
	sequencermodule "github.com/Sidiora-Labs/Paxeer-X-Network/modules/sequencer"
	seqkeeper "github.com/Sidiora-Labs/Paxeer-X-Network/modules/sequencer/keeper"
	seqtypes "github.com/Sidiora-Labs/Paxeer-X-Network/modules/sequencer/types"
	spotmodule "github.com/Sidiora-Labs/Paxeer-X-Network/modules/spot"
	spotkeeper "github.com/Sidiora-Labs/Paxeer-X-Network/modules/spot/keeper"
	spottypes "github.com/Sidiora-Labs/Paxeer-X-Network/modules/spot/types"
	tokenfactorymodule "github.com/Sidiora-Labs/Paxeer-X-Network/modules/tokenfactory"
	tokenfactorykeeper "github.com/Sidiora-Labs/Paxeer-X-Network/modules/tokenfactory/keeper"
	tokenfactorytypes "github.com/Sidiora-Labs/Paxeer-X-Network/modules/tokenfactory/types"
	xwebmodule "github.com/Sidiora-Labs/Paxeer-X-Network/modules/xweb"
	xwebkeeper "github.com/Sidiora-Labs/Paxeer-X-Network/modules/xweb/keeper"
	xwebtypes "github.com/Sidiora-Labs/Paxeer-X-Network/modules/xweb/types"
	"github.com/Sidiora-Labs/Paxeer-X-Network/node/wasmbinding"
	"github.com/Sidiora-Labs/Paxeer-X-Network/utils"
	utilmetrics "github.com/Sidiora-Labs/Paxeer-X-Network/utils/metrics"
	dbm "github.com/tendermint/tm-db"
	"go.opentelemetry.io/otel/attribute"
	otelmetric "go.opentelemetry.io/otel/metric"

	// this line is used by starport scaffolding # stargate/app/moduleImport

	"github.com/Sidiora-Labs/Paxeer-X-Network/wasm/x/wasm"
	wasmclient "github.com/Sidiora-Labs/Paxeer-X-Network/wasm/x/wasm/client"
	wasmtypes "github.com/Sidiora-Labs/Paxeer-X-Network/wasm/x/wasm/types"

	// unnamed import of statik for openapi/swagger UI support
	_ "github.com/Sidiora-Labs/Paxeer-X-Network/docs/swagger"
	receipt "github.com/Sidiora-Labs/Paxeer-X-Network/storage/ledger_db/receipt"

	gigastore "github.com/Sidiora-Labs/Paxeer-X-Network/engine/deps/store"
	gigabankkeeper "github.com/Sidiora-Labs/Paxeer-X-Network/engine/deps/xbank/keeper"
	gigaevmkeeper "github.com/Sidiora-Labs/Paxeer-X-Network/engine/deps/xevm/keeper"
	gigaevmstate "github.com/Sidiora-Labs/Paxeer-X-Network/engine/deps/xevm/state"
)

// this line is used by starport scaffolding # stargate/wasm/app/enabledProposals
func getGovProposalHandlers() []govclient.ProposalHandler {
	govProposalHandlers := append(wasmclient.ProposalHandlers, //nolint:gocritic // ignore: appending to a slice is OK
		paramsclient.ProposalHandler,
		distrclient.ProposalHandler,
		upgradeclient.ProposalHandler,
		upgradeclient.CancelProposalHandler,
		ibcclientclient.UpdateClientProposalHandler,
		ibcclientclient.UpgradeProposalHandler,
		mintclient.UpdateMinterHandler,
		layerxbridgeclient.BridgeProposalHandler,
		layerxgovclient.LayerXProposalHandler,
		// this line is used by starport scaffolding # stargate/app/govProposalHandler
	)

	return govProposalHandlers
}

var (
	logger = paxlog.NewLogger("app")

	// DefaultNodeHome default home directories for the application daemon
	DefaultNodeHome string

	// upgradePanicRe matches upgrade panic messages using Cosmovisor-compatible regex
	// Matches multiple upgrade-related panic patterns:
	// 1. UPGRADE "name" NEEDED at height: 123 (or height123)
	// 2. Wrong app version X, upgrade handler is missing for name upgrade plan
	// 3. BINARY UPDATED BEFORE TRIGGER! UPGRADE "name"
	upgradePanicRe = regexp.MustCompile(`^(UPGRADE "[^"]+" NEEDED at height:?\s*\d+|Wrong app version \d+, upgrade handler is missing for .+ upgrade plan|BINARY UPDATED BEFORE TRIGGER! UPGRADE "[^"]+")`)

	// ModuleBasics defines the module BasicManager is in charge of setting up basic,
	// non-dependant module elements, such as codec registration
	// and genesis verification.
	ModuleBasics = module.NewBasicManager(
		auth.AppModuleBasic{},
		authzmodule.AppModuleBasic{},
		genutil.AppModuleBasic{},
		bank.AppModuleBasic{},
		capability.AppModuleBasic{},
		staking.AppModuleBasic{},
		mint.AppModuleBasic{},
		distr.AppModuleBasic{},
		layerXGovernanceBasic{gov.NewAppModuleBasic(getGovProposalHandlers()...)},
		params.AppModuleBasic{},
		slashing.AppModuleBasic{},
		feegrantmodule.AppModuleBasic{},
		ibc.AppModuleBasic{},
		upgrade.AppModuleBasic{},
		evidence.AppModuleBasic{},
		transfer.AppModuleBasic{},
		vesting.AppModuleBasic{},
		oraclemodule.AppModuleBasic{},
		evm.AppModuleBasic{},
		wasm.AppModuleBasic{},
		epochmodule.AppModuleBasic{},
		tokenfactorymodule.AppModuleBasic{},
		layerxcustodymodule.AppModuleBasic{},
		layerxanchormodule.AppModuleBasic{},
		layerxexchangemodule.AppModuleBasic{},
		layerxbridgemodule.AppModuleBasic{},
		launchpadmodule.NewAppModuleBasic(),
		perpsmodule.AppModuleBasic{},
		spotmodule.AppModuleBasic{},
		pricefeedmodule.AppModuleBasic{},
		xwebmodule.AppModuleBasic{},
		sequencermodule.AppModuleBasic{},
		lxphost.StoreAppModuleBasic{},
		layerxledgermodule.AppModuleBasic{},
		layerxauthmodule.AppModuleBasic{},
		layerxpaymodule.AppModuleBasic{},
		layerxchainsmodule.AppModuleBasic{},
		layerxagentmodule.AppModuleBasic{},
		namesModule{},
		// this line is used by starport scaffolding # stargate/app/moduleBasic
	)

	// module account permissions
	maccPerms = map[string][]string{
		evmtypes.FeeTokenHoldingAccount: nil,
		authtypes.FeeCollectorName:      nil,
		distrtypes.ModuleName:           nil,
		minttypes.ModuleName:            {authtypes.Minter},
		stakingtypes.BondedPoolName:     {authtypes.Burner, authtypes.Staking},
		stakingtypes.NotBondedPoolName:  {authtypes.Burner, authtypes.Staking},
		govtypes.ModuleName:             {authtypes.Burner},
		ibctransfertypes.ModuleName:     {authtypes.Minter, authtypes.Burner},
		oracletypes.ModuleName:          nil,
		wasm.ModuleName:                 {authtypes.Burner},
		evmtypes.ModuleName:             {authtypes.Minter, authtypes.Burner},
		tokenfactorytypes.ModuleName:    {authtypes.Minter, authtypes.Burner},
		layerxcustodytypes.ModuleName:   nil,
		layerxanchortypes.ModuleName:    {authtypes.Burner},
		layerxledgertypes.ModuleName:    {authtypes.Minter, authtypes.Burner},
		layerxchainstypes.ModuleName:    nil,
		spottypes.ModuleName:            {authtypes.Minter, authtypes.Burner},
		// launchpad, launchpad_treasury and layerxbridge are deliberately absent:
		// the bank keeper blocks every maccPerms address as a receiver, and each
		// of them receives tokenfactory mints or fees by plain sends while
		// needing no mint or burn permission of its own.
		// this line is used by starport scaffolding # stargate/app/maccPerms
	}

	allowedReceivingModAcc = map[string]bool{
		oracletypes.ModuleName: true,
		spottypes.ModuleName:   true,
	}

	// kvStoreKeyNames is the canonical, in-order list of module KV store
	// names mounted on the PaxDB / memiavl backend. It is the single source
	// of truth consumed by sdk.NewKVStoreKeys in app.New, and is cross-
	// checked against keys.MemIAVLStoreKeys (storage/common/keys) by tests
	// in this package. Adding or removing an entry here MUST be matched in
	// storage/common/keys/store_keys.go.
	kvStoreKeyNames = []string{
		authtypes.StoreKey, authzkeeper.StoreKey, banktypes.StoreKey, stakingtypes.StoreKey,
		minttypes.StoreKey, distrtypes.StoreKey, slashingtypes.StoreKey,
		govtypes.StoreKey, paramstypes.StoreKey, ibchost.StoreKey, upgradetypes.StoreKey, feegrant.StoreKey,
		evidencetypes.StoreKey, ibctransfertypes.StoreKey, capabilitytypes.StoreKey, oracletypes.StoreKey,
		evmtypes.StoreKey, wasm.StoreKey,
		epochmoduletypes.StoreKey,
		tokenfactorytypes.StoreKey,
		layerxcustodytypes.StoreKey,
		layerxanchortypes.StoreKey,
		layerxexchangetypes.StoreKey,
		layerxbridgetypes.StoreKey,
		launchpadtypes.StoreKey,
		perpstypes.StoreKey,
		spottypes.StoreKey,
		pricefeedtypes.StoreKey,
		xwebtypes.StoreKey,
		seqtypes.StoreKey,
		storekeys.LayerXLedgerStoreKey,
		storekeys.LayerXAuthStoreKey,
		storekeys.LayerXPayStoreKey,
		storekeys.LayerXChainsStoreKey,
		storekeys.LayerXProgramsStoreKey,
		storekeys.LayerXAgentStoreKey,
		storekeys.LayerXHostStoreKey,
		// this line is used by starport scaffolding # stargate/app/storeKey
	}

	// WasmProposalsEnabled selects all ten x/wasm proposal kinds when its value is "true"
	// and EnableSpecificWasmProposals is empty. Otherwise, all x/wasm proposals
	// are disabled.
	// Used as a flag to turn it on and off
	WasmProposalsEnabled = "true"

	// EnableSpecificWasmProposals, if set, must be comma-separated list of values
	// that are all a subset of "EnableAllProposals", which takes precedence over
	// WasmProposalsEnabled.
	//
	// See: https://github.com/CosmWasm/wasmd/blob/02a54d33ff2c064f3539ae12d75d027d9c665f05/x/wasm/internal/types/proposal.go#L28-L34
	EnableSpecificWasmProposals = ""

	// EmptyWasmOpts defines a type alias for a list of wasm options.
	EmptyWasmOpts []wasm.Option

	// Boolean to only emit paxd version and git commit metric once per chain initialization
	EmittedPaxdVersionMetric = false
	// EnableOCC allows tests to override default OCC enablement behavior
	EnableOCC       = true
	EmptyAppOptions []AppOption
)

var (
	_ servertypes.Application = (*App)(nil)
)

const (
	MinGasEVMTx = 21000

	// NewHeadsNotifierCapacity bounds the in-process eth_newHeads
	// notifier buffer. Capacity 1 pairs with the notifier's
	// overwrite-on-full semantics: if a consumer lags, the latest head
	// always wins and stale heads are dropped. Anything larger only
	// buffers staleness — newHeads subscribers care about the current
	// head, not a backlog.
	NewHeadsNotifierCapacity = 1
)

func init() {
	userHomeDir, err := os.UserHomeDir()
	if err != nil {
		panic(err)
	}

	DefaultNodeHome = filepath.Join(userHomeDir, "."+AppName)
}

// GetWasmEnabledProposals parses the WasmProposalsEnabled and
// EnableSpecificWasmProposals values to produce a list of enabled proposals to
// pass into the application. Callers must pass this result to honor the build
// overrides; passing wasm.EnableAllProposals directly bypasses this selection.
func GetWasmEnabledProposals() []wasm.ProposalType {
	if EnableSpecificWasmProposals == "" {
		if WasmProposalsEnabled == "true" {
			return wasm.EnableAllProposals
		}

		return wasm.DisableAllProposals
	}

	chunks := strings.Split(EnableSpecificWasmProposals, ",")

	proposals, err := wasm.ConvertToProposals(chunks)
	if err != nil {
		panic(err)
	}

	return proposals
}

// App extends an ABCI application, but with most of its parameters exported.
// They are exported for convenience in creating helper functions, as object
// capabilities aren't needed for testing.
// gigaBlockCache holds block-constant values that are identical for all txs in a block.
// Populated once before block execution, read-only during parallel execution, cleared after.
type gigaBlockCache struct {
	chainID     *big.Int
	blockCtx    vm.BlockContext
	chainConfig *ethparams.ChainConfig
	baseFee     *big.Int
}

func newGigaBlockCache(ctx sdk.Context, keeper *gigaevmkeeper.Keeper) (*gigaBlockCache, error) {
	chainID := keeper.ChainID(ctx)
	gp := keeper.GetGasPool()
	blockCtx, err := keeper.GetVMBlockContext(ctx, gp)
	if err != nil {
		return nil, err
	}
	sstore := keeper.GetSstoreSetGasEIP2200(ctx)
	chainConfig := evmtypes.DefaultChainConfig().EthereumConfigWithSstore(chainID, &sstore)
	baseFee := keeper.GetBaseFee(ctx)
	return &gigaBlockCache{
		chainID:     chainID,
		blockCtx:    *blockCtx,
		chainConfig: chainConfig,
		baseFee:     baseFee,
	}, nil
}

type App struct {
	*baseapp.BaseApp

	cdc               *codec.LegacyAmino
	appCodec          codec.Codec
	interfaceRegistry types.InterfaceRegistry

	// keys to access the substores
	keys    map[string]*sdk.KVStoreKey
	tkeys   map[string]*sdk.TransientStoreKey
	memKeys map[string]*sdk.MemoryStoreKey

	// keepers
	AccountKeeper    authkeeper.AccountKeeper
	AuthzKeeper      authzkeeper.Keeper
	BankKeeper       bankkeeper.Keeper
	GigaBankKeeper   *gigabankkeeper.BaseKeeper
	CapabilityKeeper *capabilitykeeper.Keeper
	StakingKeeper    stakingkeeper.Keeper
	SlashingKeeper   slashingkeeper.Keeper
	MintKeeper       mintkeeper.Keeper
	DistrKeeper      distrkeeper.Keeper
	GovKeeper        govkeeper.Keeper
	UpgradeKeeper    upgradekeeper.Keeper
	ParamsKeeper     paramskeeper.Keeper
	IBCKeeper        *ibckeeper.Keeper // IBC Keeper must be a pointer in the app, so we can SetRouter on it correctly
	EvidenceKeeper   evidencekeeper.Keeper
	TransferKeeper   ibctransferkeeper.Keeper
	FeeGrantKeeper   feegrantkeeper.Keeper
	WasmKeeper       wasm.Keeper
	OracleKeeper     oraclekeeper.Keeper
	EvmKeeper        evmkeeper.Keeper
	GigaEvmKeeper    gigaevmkeeper.Keeper

	// make scoped keepers public for test purposes
	ScopedIBCKeeper      capabilitykeeper.ScopedKeeper
	ScopedTransferKeeper capabilitykeeper.ScopedKeeper
	ScopedWasmKeeper     capabilitykeeper.ScopedKeeper

	EpochKeeper epochmodulekeeper.Keeper

	TokenFactoryKeeper     tokenfactorykeeper.Keeper
	LayerXAnchorKeeper     layerxanchorkeeper.Keeper
	LayerXLedgerKeeper     *layerxledgerkeeper.Keeper
	LayerXAuthKeeper       *layerxauthkeeper.Keeper
	LayerXAgentKeeper      LayerXAgentKeeper
	LayerXPayKeeper        *layerxpaykeeper.Keeper
	LayerXChainsKeeper     *layerxchainskeeper.Keeper
	LayerXHost             *lxphost.Host
	hostedProgramsGuestABI uint16
	retiredLayerXHosts     []*lxphost.Host

	LayerXCustodyKeeper *layerxcustodykeeper.Keeper

	LayerXExchangeKeeper *layerxexchangekeeper.Keeper
	LayerXBridgeKeeper   layerxbridgekeeper.Keeper
	LaunchpadKeeper      *launchpadkeeper.Keeper
	PricefeedKeeper      pricefeedkeeper.Keeper
	PerpsKeeper          *perpskeeper.Keeper
	SpotKeeper           *spotkeeper.Keeper
	XWebKeeper           xwebkeeper.Keeper
	SequencerKeeper      seqkeeper.Keeper

	// customPrecompiles is the full custom precompile set of LatestUpgrade;
	// the EVM keeper serves it without the xweb entry until the xweb module
	// is live in state.
	customPrecompiles map[common.Address]putils.VersionedPrecompiles

	// v6120HookTable is the ordered hook table the v6.12.0 plan runs.
	v6120HookTable []v6120Hook

	// v6120Live reports whether the v6.12.0 precompile set is served, and
	// v6120Next holds, per address, the contracts that set adds or switches.
	v6120Live      bool
	v6120Next      map[common.Address][2]vm.PrecompiledContract
	perpsV2        vm.PrecompiledContract
	goal2Live      bool
	goal2Pricefeed vm.PrecompiledContract
	goal2Math      vm.PrecompiledContract

	BeginBlockKeepers legacyabci.BeginBlockKeepers
	EndBlockKeepers   legacyabci.EndBlockKeepers
	CheckTxKeepers    legacyabci.CheckTxKeepers
	DeliverTxKeepers  legacyabci.DeliverTxKeepers

	// mm is the module manager
	mm *appModuleManager

	// sm is the simulation manager
	sm *module.SimulationManager

	configurator module.Configurator

	optimisticProcessingInfo      OptimisticProcessingInfo
	optimisticProcessingInfoMutex sync.RWMutex
	programsOccupancyDuration     time.Duration

	txDecoder         sdk.TxDecoder
	AnteHandler       sdk.AnteHandler
	TracerAnteHandler sdk.AnteHandler

	versionInfo version.Info

	// Stores mapping counter name to counter value
	metricCounter *map[string]float32

	mounter func()

	HardForkManager *upgrades.HardForkManager

	encodingConfig       appparams.EncodingConfig
	legacyEncodingConfig appparams.EncodingConfig
	evmRPCConfig         evmrpcconfig.Config
	// blockHeaderNotifier is non-nil only when Autobahn is enabled. It
	// owns the FinalizeBlock→Commit pairing for eth_subscribe("newHeads"):
	// FinalizeBlocker calls Stash with the (hash, header, response)
	// tuple, App.Commit calls PublishStashed after a successful
	// BaseApp.Commit, and FinalizeBlocker entry calls ClearStash to
	// defend against stale tuples from prior failed commits or
	// non-stashing return paths (EthReplay/EthBlockTest).
	blockHeaderNotifier   tmutils.Option[*evmrpc.BlockHeaderNotifier]
	pendingBlockHeader    *tmproto.Header
	adminConfig           admin.Config
	adminServer           *grpc.Server
	lightInvarianceConfig LightInvarianceConfig
	lightInvarianceErr    error

	genesisImportConfig genesistypes.GenesisImportConfig

	stateStore   paxdb.StateStore
	receiptStore receipt.ReceiptStore

	forkInitializer func(sdk.Context)

	httpServerStartSignal     chan struct{}
	wsServerStartSignal       chan struct{}
	httpServerStartSignalSent bool
	wsServerStartSignalSent   bool
	evmServersMu              sync.Mutex
	evmServersClosed          bool
	evmServersDone            chan struct{}
	evmHTTPServer             evmrpc.EVMServer
	evmWSServer               evmrpc.EVMServer

	txPrioritizer sdk.TxPrioritizer

	benchmarkManager *benchmark.Manager

	// GigaExecutorEnabled controls whether to use the Giga executor.
	GigaExecutorEnabled bool
	// GigaOCCEnabled controls whether to use OCC with the Giga executor
	GigaOCCEnabled bool

	// openBlock is the sequencer executor's open block; nil in full-node mode.
	openBlock             OpenBlock
	sequencerSource       tmtypes.SequencerSource
	sequencerRPC          evmrpc.SequencerOption
	sequencerReceipt      evmrpc.SequencerReceiptOption
	commitListener        func(height int64, appHash []byte) error
	lastBlockIDMutex      sync.RWMutex
	committedBlockID      tmproto.BlockID
	committedLeaders      atomic.Pointer[committedLeaderSchedule]
	committingBlockID     tmproto.BlockID
	committingBlockHeight int64
}

const LayerXHostStoreKey = storekeys.LayerXHostStoreKey

func NewHost(storeKey sdk.StoreKey, networkID uint32) (*lxphost.Host, error) {
	return newHostWithProgramsABI(storeKey, networkID, 4)
}

func newHostWithProgramsABI(storeKey sdk.StoreKey, networkID uint32, abi uint16) (*lxphost.Host, error) {
	return lxphost.NewHost(lxphost.Config{
		StoreKey: storeKey, NetworkID: networkID, Epoch: 1, ProgramsGuestABI: abi,
		ParameterVersion: 1, TimestampWindowMs: 60_000, GasLimit: 10_000_000,
	})
}

const hostedProgramsGuestABIKey = "node/programs-guest-abi"

func (app *App) refreshHostedKernelProgramsABI(ctx sdk.Context) {
	record := ctx.KVStore(app.keys[LayerXHostStoreKey]).Get([]byte(hostedProgramsGuestABIKey))
	abi := uint16(4)
	if record != nil {
		if !bytes.Equal(record, []byte{0, 5}) {
			panic(fmt.Errorf("invalid hosted programs guest ABI selection: %x", record))
		}
		abi = 5
	}
	if app.hostedProgramsGuestABI == abi {
		return
	}
	networkID := evmconfig.GetEVMChainID(app.ChainID)
	if !networkID.IsUint64() || networkID.Uint64() > math.MaxUint32 {
		panic(fmt.Errorf("LayerX network ID out of range: %s", networkID))
	}
	host, err := newHostWithProgramsABI(app.keys[LayerXHostStoreKey], uint32(networkID.Uint64()), abi)
	if err != nil {
		panic(fmt.Errorf("creating hosted programs ABI %d: %w", abi, err))
	}
	authority := layerxgovtypes.GovernanceAuthority()
	pay, err := layerxpaykeeper.NewKeeper(app.appCodec, app.keys[storekeys.LayerXPayStoreKey],
		app.keys[LayerXHostStoreKey], host, &app.EvmKeeper, app.LayerXCustodyKeeper, authority)
	if err != nil {
		host.Close()
		panic(fmt.Errorf("rebinding hosted pay keeper: %w", err))
	}
	previous := app.LayerXHost
	app.LayerXHost = host
	*app.LayerXLedgerKeeper = *layerxledgerkeeper.NewKeeperWithIssuer(app.appCodec, app.keys[storekeys.LayerXLedgerStoreKey],
		host, app.BankKeeper, &app.EvmKeeper, authority,
		layerxledgerkeeper.NewTokenfactoryIssuerKeeper(app.TokenFactoryKeeper))
	*app.LayerXAuthKeeper = *layerxauthkeeper.NewKeeper(app.appCodec, app.keys[storekeys.LayerXAuthStoreKey],
		host, &app.AuthzKeeper, &app.EvmKeeper, authority)
	*app.LayerXPayKeeper = pay
	app.LayerXAgentKeeper.host = host
	if app.customPrecompiles != nil {
		custom, err := precompiles.GetCustomPrecompilesE(LatestUpgrade, app.GetPrecompileKeepers())
		if err != nil {
			panic(fmt.Errorf("rebinding hosted precompiles: %w", err))
		}
		next, err := app.v6120Contracts()
		if err != nil {
			panic(fmt.Errorf("rebinding hosted v6.12.0 precompiles: %w", err))
		}
		app.customPrecompiles = custom
		app.v6120Next = next
		app.refreshXWebPrecompile(ctx)
	}
	app.hostedProgramsGuestABI = abi
	// Readers of an earlier precompile set may still be using the old host.
	// Drain all generations together when the application closes.
	app.retiredLayerXHosts = append(app.retiredLayerXHosts, previous)
}

type LayerXAgentKeeper struct {
	layerxagentkeeper.Keeper
	host *lxphost.Host
}

func (k LayerXAgentKeeper) Host() *lxphost.Host { return k.host }

type AppOption func(*App)

// New returns a reference to an initialized blockchain app
func New(
	db dbm.DB,
	traceStore io.Writer,
	_ bool,
	skipUpgradeHeights map[int64]bool,
	homePath string,
	_ uint,
	enableCustomEVMPrecompiles bool,
	tmConfig *tmcfg.Config,
	encodingConfig appparams.EncodingConfig,
	enabledProposals []wasm.ProposalType,
	appOpts servertypes.AppOptions,
	wasmOpts []wasm.Option,
	appOptions []AppOption,
	baseAppOptions ...func(*baseapp.BaseApp),
) *App {
	appCodec := encodingConfig.Marshaler
	cdc := encodingConfig.Amino
	interfaceRegistry := encodingConfig.InterfaceRegistry

	bAppOptions, stateStore := SetupPaxDB(homePath, appOpts, baseAppOptions)

	bApp := baseapp.NewBaseApp(AppName, db, encodingConfig.TxConfig.TxDecoder(), tmConfig, appOpts, bAppOptions...)
	bApp.SetCommitMultiStoreTracer(traceStore)
	bApp.SetVersion(version.Version)
	bApp.SetInterfaceRegistry(interfaceRegistry)

	// Bind OTEL metrics provider once at application construction
	if err := utilmetrics.SetupOtelMetricsProvider(); err != nil {
		logger.Error(err.Error())
	}

	keys := sdk.NewKVStoreKeys(kvStoreKeyNames...)
	tkeys := sdk.NewTransientStoreKeys(paramstypes.TStoreKey, evmtypes.TransientStoreKey)
	memKeys := sdk.NewMemoryStoreKeys(capabilitytypes.MemStoreKey, banktypes.DeferredCacheStoreKey, oracletypes.MemStoreKey)

	app := &App{
		BaseApp:               bApp,
		cdc:                   cdc,
		appCodec:              appCodec,
		interfaceRegistry:     interfaceRegistry,
		keys:                  keys,
		tkeys:                 tkeys,
		memKeys:               memKeys,
		txDecoder:             encodingConfig.TxConfig.TxDecoder(),
		versionInfo:           version.NewInfo(),
		metricCounter:         &map[string]float32{},
		encodingConfig:        encodingConfig,
		legacyEncodingConfig:  MakeLegacyEncodingConfig(),
		stateStore:            stateStore,
		httpServerStartSignal: make(chan struct{}, 1),
		wsServerStartSignal:   make(chan struct{}, 1),
		evmServersDone:        make(chan struct{}),
	}

	for _, option := range appOptions {
		option(app)
	}

	app.ParamsKeeper = initParamsKeeper(appCodec, cdc, keys[paramstypes.StoreKey], tkeys[paramstypes.TStoreKey])

	// set the BaseApp's parameter store
	bApp.SetParamStore(app.ParamsKeeper.Subspace(baseapp.Paramspace).WithKeyTable(paramskeeper.ConsensusParamsKeyTable()))

	// add capability keeper and ScopeToModule for ibc module
	app.CapabilityKeeper = capabilitykeeper.NewKeeper(appCodec, keys[capabilitytypes.StoreKey], memKeys[capabilitytypes.MemStoreKey])

	// grant capabilities for the ibc and ibc-transfer modules
	scopedIBCKeeper := app.CapabilityKeeper.ScopeToModule(ibchost.ModuleName)
	scopedTransferKeeper := app.CapabilityKeeper.ScopeToModule(ibctransfertypes.ModuleName)
	scopedWasmKeeper := app.CapabilityKeeper.ScopeToModule(wasm.ModuleName)
	// this line is used by starport scaffolding # stargate/app/scopedKeeper

	// add keepers
	app.AccountKeeper = authkeeper.NewAccountKeeper(
		appCodec, keys[authtypes.StoreKey], app.GetSubspace(authtypes.ModuleName), authtypes.ProtoBaseAccount, maccPerms,
	)
	app.BankKeeper = bankkeeper.NewBaseKeeperWithDeferredCache(
		appCodec, keys[banktypes.StoreKey], app.AccountKeeper, app.GetSubspace(banktypes.ModuleName), app.BlacklistedAccAddrs(), memKeys[banktypes.DeferredCacheStoreKey],
	)
	gigaBankKeeper := gigabankkeeper.NewBaseKeeperWithDeferredCache(
		appCodec, keys[banktypes.StoreKey], app.AccountKeeper, app.GetSubspace(banktypes.ModuleName), app.BlacklistedAccAddrs(), memKeys[banktypes.DeferredCacheStoreKey],
	)
	app.GigaBankKeeper = &gigaBankKeeper
	stakingKeeper := stakingkeeper.NewKeeper(
		appCodec, keys[stakingtypes.StoreKey], app.AccountKeeper, app.BankKeeper, app.GetSubspace(stakingtypes.ModuleName),
	)
	app.AuthzKeeper = authzkeeper.NewKeeper(keys[authzkeeper.StoreKey], appCodec, app.MsgServiceRouter())
	app.MintKeeper = mintkeeper.NewKeeper(
		appCodec, keys[minttypes.StoreKey], app.GetSubspace(minttypes.ModuleName), &stakingKeeper,
		app.AccountKeeper, app.BankKeeper, app.EpochKeeper, authtypes.FeeCollectorName,
	)
	app.DistrKeeper = distrkeeper.NewKeeper(
		appCodec, keys[distrtypes.StoreKey], app.GetSubspace(distrtypes.ModuleName), app.AccountKeeper, app.BankKeeper,
		&stakingKeeper, authtypes.FeeCollectorName, app.ModuleAccountAddrs(),
	)
	app.SlashingKeeper = slashingkeeper.NewKeeper(
		appCodec, keys[slashingtypes.StoreKey], &stakingKeeper, app.GetSubspace(slashingtypes.ModuleName),
	)

	app.FeeGrantKeeper = feegrantkeeper.NewKeeper(appCodec, keys[feegrant.StoreKey], app.AccountKeeper)
	app.UpgradeKeeper = upgradekeeper.NewKeeper(skipUpgradeHeights, keys[upgradetypes.StoreKey], appCodec, homePath, app.BaseApp)

	// register the staking hooks
	// NOTE: stakingKeeper above is passed by reference, so that it will contain these hooks
	app.StakingKeeper = *stakingKeeper.SetHooks(
		stakingtypes.NewMultiStakingHooks(app.DistrKeeper.Hooks(), app.SlashingKeeper.Hooks()),
	)

	// ... other modules keepers

	// Create IBC Keeper
	app.IBCKeeper = ibckeeper.NewKeeper(
		appCodec, keys[ibchost.StoreKey], app.GetSubspace(ibchost.ModuleName), app.StakingKeeper, app.UpgradeKeeper, scopedIBCKeeper,
	)

	// Create Transfer Keepers
	app.TransferKeeper = ibctransferkeeper.NewKeeperWithAddressHandler(
		appCodec,
		keys[ibctransfertypes.StoreKey],
		app.GetSubspace(ibctransfertypes.ModuleName),
		app.IBCKeeper.ChannelKeeper,
		app.IBCKeeper.ChannelKeeper,
		&app.IBCKeeper.PortKeeper,
		app.AccountKeeper,
		app.BankKeeper,
		scopedTransferKeeper,
		evmkeeper.NewEvmAddressHandler(&app.EvmKeeper),
	)
	transferModule := transfer.NewAppModule(app.TransferKeeper)
	transferIBCModule := transfer.NewIBCModule(app.TransferKeeper)

	// No evidence submission routes are approved; seal this policy before service registration.
	evidenceKeeper := evidencekeeper.NewKeeper(
		appCodec, keys[evidencetypes.StoreKey], &app.StakingKeeper, app.SlashingKeeper,
	)
	evidenceKeeper.SetRouter(evidencetypes.NewRouter())
	app.EvidenceKeeper = *evidenceKeeper

	app.OracleKeeper = oraclekeeper.NewKeeper(
		appCodec, keys[oracletypes.StoreKey], memKeys[oracletypes.MemStoreKey], app.GetSubspace(oracletypes.ModuleName),
		app.AccountKeeper, app.BankKeeper, app.DistrKeeper, &stakingKeeper, distrtypes.ModuleName,
	)

	wasmDir := filepath.Join(homePath, "wasm")
	wasmConfig, err := wasm.ReadWasmConfig(appOpts)
	if err != nil {
		panic(fmt.Sprintf("error while reading wasm config: %s", err))
	}

	app.EpochKeeper = *epochmodulekeeper.NewKeeper(
		appCodec,
		keys[epochmoduletypes.StoreKey],
		keys[epochmoduletypes.MemStoreKey],
		app.GetSubspace(epochmoduletypes.ModuleName),
	).SetHooks(epochmoduletypes.NewMultiEpochHooks(
		app.MintKeeper.Hooks()))

	app.TokenFactoryKeeper = tokenfactorykeeper.NewKeeper(
		appCodec,
		app.keys[tokenfactorytypes.StoreKey],
		app.GetSubspace(tokenfactorytypes.ModuleName),
		app.AccountKeeper,
		app.BankKeeper.(bankkeeper.BaseKeeper).WithMintCoinsRestriction(tokenfactorytypes.NewTokenFactoryDenomMintCoinsRestriction()),
	)
	app.BankKeeper.RegisterSendEnabledChecker(app.TokenFactoryKeeper.SendEnabledChecker)
	app.LayerXAnchorKeeper = layerxanchorkeeper.NewKeeper(keys[layerxanchortypes.StoreKey], app.AccountKeeper, app.BankKeeper)

	// The last arguments can contain custom message handlers, and custom query handlers,
	// if we want to allow any custom callbacks
	supportedFeatures := "iterator,staking,stargate,pax"
	wasmOpts = append(
		wasmbinding.RegisterCustomPlugins(
			&app.OracleKeeper,
			&app.EpochKeeper,
			&app.TokenFactoryKeeper,
			&app.AccountKeeper,
			app.MsgServiceRouter(),
			app.IBCKeeper.ChannelKeeper,
			scopedWasmKeeper,
			app.BankKeeper,
			appCodec,
			app.TransferKeeper,
			&app.EvmKeeper,
			app.StakingKeeper,
		),
		wasmOpts...,
	)
	app.WasmKeeper = wasm.NewKeeper(
		appCodec,
		keys[wasm.StoreKey],
		app.ParamsKeeper,
		app.GetSubspace(wasm.ModuleName),
		app.AccountKeeper,
		app.BankKeeper,
		app.StakingKeeper,
		app.DistrKeeper,
		app.IBCKeeper.ChannelKeeper,
		&app.IBCKeeper.PortKeeper,
		scopedWasmKeeper,
		app.UpgradeKeeper,
		app.TransferKeeper,
		app.MsgServiceRouter(),
		app.GRPCQueryRouter(),
		wasmDir,
		wasmConfig,
		supportedFeatures,
		wasmOpts...,
	)

	receiptConfig, err := readReceiptStoreConfig(homePath, appOpts)
	if err != nil {
		panic(fmt.Sprintf("error reading receipt store config: %s", err))
	}
	if app.receiptStore == nil {
		receiptStore, err := receipt.NewReceiptStore(receiptConfig, keys[evmtypes.StoreKey])
		if err != nil {
			panic(fmt.Sprintf("error while creating receipt store: %s", err))
		}
		app.receiptStore = receiptStore
	}
	app.EvmKeeper = *evmkeeper.NewKeeper(keys[evmtypes.StoreKey],
		tkeys[evmtypes.TransientStoreKey], app.GetSubspace(evmtypes.ModuleName), app.receiptStore, app.BankKeeper,
		&app.AccountKeeper, &app.StakingKeeper, app.TransferKeeper,
		wasmkeeper.NewDefaultPermissionKeeper(app.WasmKeeper), &app.WasmKeeper, &app.UpgradeKeeper)
	app.BankKeeper.RegisterRecipientChecker(app.EvmKeeper.CanAddressReceive)
	app.LayerXCustodyKeeper = layerxcustodykeeper.NewKeeper(appCodec, keys[layerxcustodytypes.StoreKey],
		app.AccountKeeper, app.BankKeeper, &app.EvmKeeper, app.UpgradeKeeper)
	authority := layerxgovtypes.GovernanceAuthority()
	networkID := evmconfig.GetEVMChainID(app.ChainID)
	if !networkID.IsUint64() || networkID.Uint64() > math.MaxUint32 {
		panic(fmt.Sprintf("LayerX network ID out of range: %s", networkID))
	}
	app.LayerXHost, err = NewHost(keys[storekeys.LayerXHostStoreKey], uint32(networkID.Uint64()))
	app.hostedProgramsGuestABI = 4
	if err != nil {
		panic(fmt.Sprintf("error creating shared LayerX host: %s", err))
	}
	app.LayerXLedgerKeeper = layerxledgerkeeper.NewKeeperWithIssuer(appCodec, keys[storekeys.LayerXLedgerStoreKey],
		app.LayerXHost, app.BankKeeper, &app.EvmKeeper, authority,
		layerxledgerkeeper.NewTokenfactoryIssuerKeeper(app.TokenFactoryKeeper))
	app.LayerXAuthKeeper = layerxauthkeeper.NewKeeper(appCodec, keys[storekeys.LayerXAuthStoreKey],
		app.LayerXHost, &app.AuthzKeeper, &app.EvmKeeper, authority)
	app.LayerXAgentKeeper = LayerXAgentKeeper{
		Keeper: layerxagentkeeper.NewKeeper(keys[storekeys.LayerXAgentStoreKey], &app.EvmKeeper, MergeUpgrade),
		host:   app.LayerXHost,
	}
	payKeeper, err := layerxpaykeeper.NewKeeper(appCodec, keys[storekeys.LayerXPayStoreKey],
		keys[storekeys.LayerXHostStoreKey], app.LayerXHost, &app.EvmKeeper, app.LayerXCustodyKeeper, authority)
	if err != nil {
		panic(fmt.Sprintf("error creating LayerX pay keeper: %s", err))
	}
	app.LayerXPayKeeper = &payKeeper
	app.LayerXChainsKeeper, err = layerxchainskeeper.NewKeeperWithAddressResolver(appCodec, keys[storekeys.LayerXChainsStoreKey],
		app.BankKeeper, app.EvmKeeper.GetBaseDenom, &app.EvmKeeper)
	if err != nil {
		panic(fmt.Sprintf("error creating LayerX chains keeper: %s", err))
	}
	app.EvmKeeper.SetChainsBinding(evmChainsBinding{app.LayerXChainsKeeper})
	app.LayerXExchangeKeeper = layerxexchangekeeper.NewKeeper(appCodec, keys[layerxexchangetypes.StoreKey],
		app.LayerXCustodyKeeper, &app.EvmKeeper)
	app.LayerXExchangeKeeper.SetUpgradeKeeper(app.UpgradeKeeper)
	app.LayerXBridgeKeeper = layerxbridgekeeper.NewKeeper(keys[layerxbridgetypes.StoreKey], app.BankKeeper,
		&app.EvmKeeper, app.TokenFactoryKeeper)
	app.LaunchpadKeeper = launchpadkeeper.NewKeeper(keys[launchpadtypes.StoreKey], app.BankKeeper,
		tokenfactorykeeper.NewMsgServerImpl(app.TokenFactoryKeeper), &app.EvmKeeper)
	app.LaunchpadKeeper.SetChainRegistry(app.LayerXChainsKeeper)
	app.PricefeedKeeper = pricefeedkeeper.NewKeeper(keys[pricefeedtypes.StoreKey], &app.StakingKeeper, app.AccountKeeper, &app.EvmKeeper)
	app.PricefeedKeeper.SetAggregateLogSink(&app.EvmKeeper)
	app.PerpsKeeper = perpskeeper.NewKeeper(keys[perpstypes.StoreKey], &app.EvmKeeper, app.PricefeedKeeper)
	// The module and served spot precompiles share this stateless keeper;
	// every view reads the store attached to its call context.
	app.SpotKeeper = spotkeeper.NewKeeper(keys[spottypes.StoreKey], app.BankKeeper, &app.EvmKeeper, app.PricefeedKeeper)
	app.XWebKeeper = xwebkeeper.NewKeeper(keys[xwebtypes.StoreKey], app.BankKeeper, &app.EvmKeeper)
	app.SequencerKeeper = seqkeeper.NewKeeper(keys[seqtypes.StoreKey])

	bApp.SetPreCommitHandler(app.HandlePreCommit)
	bApp.SetCloseHandler(app.HandleClose)

	app.evmRPCConfig, err = ReadEVMRPCConfig(appOpts)
	if err != nil {
		panic(err)
	}
	// TODO: remove the mode gate and always construct the notifier once
	// non-Autobahn is also producer-wired to feed it (i.e. a listener
	// invocation in consensus/internal/state/execution.go next to
	// PublishEventNewBlockHeader). That switch is blocked on parity work:
	// the legacy event-bus path encodes a real Tendermint Header (real
	// parentHash/receiptsRoot/transactionsRoot, pre-execution stateRoot)
	// while encodeCommittedBlock zeroes those fields and uses
	// post-execution stateRoot. We need to either verify both encoders
	// produce identical headers for the same block under legacy, or
	// reconcile the encoder so swapping the consumer is a no-op for
	// non-Autobahn subscribers. Until that's verified, keep this gate
	// so non-Autobahn newHeads semantics are unchanged by this PR.
	if tmConfig != nil && tmConfig.AutobahnConfigFile != "" {
		app.blockHeaderNotifier = tmutils.Some(evmrpc.NewBlockHeaderNotifier(NewHeadsNotifierCapacity))
	}
	if app.evmRPCConfig.TraceBakeEnabled {
		traceDB, dbErr := evmkeeper.NewTraceDB(homePath)
		if dbErr != nil {
			panic(fmt.Sprintf("failed to open trace db: %s", dbErr))
		}
		app.EvmKeeper.SetTraceDB(traceDB)

		if app.evmRPCConfig.TraceBakeUseSnapshot {
			if rs, ok := app.CommitMultiStore().(*storev2_rootmulti.Store); ok {
				app.EvmKeeper.SetTraceSnapshotStore(evmkeeper.NewTraceSnapshotStore(app.evmRPCConfig.TraceBakeSnapshotWindow))
				app.EvmKeeper.SetTraceSnapshotCapture(rs.SnapshotSCStore)
			} else {
				logger.Info("trace_bake_use_snapshot set but commit multistore is not storev2 rootmulti; falling back to SS-pebble")
			}
		}
	}
	app.adminConfig, err = admin.ReadConfig(appOpts)
	if err != nil {
		panic(fmt.Sprintf("error reading admin config due to %s", err))
	}
	evmQueryConfig, err := querier.ReadConfig(appOpts)
	if err != nil {
		panic(fmt.Sprintf("error reading evm query config due to %s", err))
	}
	app.EvmKeeper.QueryConfig = &evmQueryConfig
	ethReplayConfig, err := replay.ReadConfig(appOpts)
	if err != nil {
		panic(fmt.Sprintf("error reading eth replay config due to %s", err))
	}
	app.EvmKeeper.EthReplayConfig = ethReplayConfig
	ethBlockTestConfig, err := blocktest.ReadConfig(appOpts)
	if err != nil {
		panic(fmt.Sprintf("error reading eth block test config due to %s", err))
	}
	app.EvmKeeper.EthBlockTestConfig = ethBlockTestConfig
	if ethReplayConfig.Enabled {
		rpcclient, err := ethrpc.Dial(ethReplayConfig.EthRPC)
		if err != nil {
			panic(fmt.Sprintf("error dialing %s due to %s", ethReplayConfig.EthRPC, err))
		}
		app.EvmKeeper.EthClient = ethclient.NewClient(rpcclient)
	}

	app.GigaEvmKeeper = *gigaevmkeeper.NewKeeper(keys[evmtypes.StoreKey],
		tkeys[evmtypes.TransientStoreKey], app.GetSubspace(evmtypes.ModuleName), app.receiptStore, app.GigaBankKeeper,
		&app.AccountKeeper, &app.StakingKeeper, app.TransferKeeper,
		wasmkeeper.NewDefaultPermissionKeeper(app.WasmKeeper), &app.WasmKeeper, &app.UpgradeKeeper)
	app.GigaEvmKeeper.UseRegularStore = true
	app.GigaBankKeeper.UseRegularStore = true
	app.GigaBankKeeper.RegisterRecipientChecker(app.GigaEvmKeeper.CanAddressReceive)
	app.GigaBankKeeper.RegisterSendEnabledChecker(app.TokenFactoryKeeper.SendEnabledChecker)
	// Read Giga Executor config
	gigaExecutorConfig, err := gigaconfig.ReadConfig(appOpts)
	if err != nil {
		panic(fmt.Sprintf("error reading giga executor config due to %s", err))
	}
	app.GigaExecutorEnabled = gigaExecutorConfig.Enabled
	app.GigaOCCEnabled = gigaExecutorConfig.OCCEnabled

	if gigaExecutorConfig.Enabled {
		// evmone is loaded best-effort
		if evmoneVM, err := gigalib.InitEvmoneVM(); err == nil {
			app.GigaEvmKeeper.EvmoneVM = evmoneVM
		} else {
			logger.Debug("failed to load evmone VM", "error", err)
		}
		if gigaExecutorConfig.OCCEnabled {
			logger.Info("benchmark: Giga Executor with OCC is ENABLED - using new EVM execution path with parallel execution")
		} else {
			logger.Info("benchmark: Giga Executor is ENABLED - using new EVM execution path (sequential)")
		}
	} else {
		logger.Info("benchmark: Giga Executor is DISABLED - using default GETH interpreter")
	}

	lightInvarianceConfig, err := ReadLightInvarianceConfig(appOpts)
	if err != nil {
		panic(fmt.Sprintf("error reading light invariance config due to %s", err))
	}
	app.lightInvarianceConfig = lightInvarianceConfig

	genesisImportConfig, err := ReadGenesisImportConfig(appOpts)
	if err != nil {
		panic(fmt.Sprintf("error reading genesis import config due to %s", err))
	}
	app.genesisImportConfig = genesisImportConfig

	epochModule := epochmodule.NewAppModule(appCodec, app.EpochKeeper, app.AccountKeeper, app.BankKeeper)

	// register the proposal types
	govRouter := govtypes.NewRouter()
	govRouter.AddRoute(govtypes.RouterKey, govtypes.ProposalHandler).
		AddRoute(paramproposal.RouterKey, sequencermodule.NewParamChangeProposalHandler(app.SequencerKeeper, app.GetSubspace(seqtypes.ModuleName),
			evm.NewParamChangeProposalHandler(&app.EvmKeeper, app.ParamsKeeper))).
		AddRoute(distrtypes.RouterKey, distr.NewCommunityPoolSpendProposalHandler(app.DistrKeeper)).
		AddRoute(upgradetypes.RouterKey, upgrade.NewSoftwareUpgradeProposalHandler(app.UpgradeKeeper)).
		AddRoute(ibcclienttypes.RouterKey, ibcclient.NewClientProposalHandler(app.IBCKeeper.ClientKeeper)).
		AddRoute(minttypes.RouterKey, mint.NewProposalHandler(app.MintKeeper)).
		AddRoute(tokenfactorytypes.RouterKey, tokenfactorymodule.NewProposalHandler(app.TokenFactoryKeeper)).
		AddRoute(evmtypes.RouterKey, evm.NewProposalHandler(app.EvmKeeper)).
		AddRoute(layerxbridgetypes.RouterKey, layerxbridgemodule.NewProposalHandler(app.LayerXBridgeKeeper)).
		AddRoute(layerxgovtypes.RouterKey, layerxgov.NewProposalHandler(app.MsgServiceRouter())).
		AddRoute(layerxcustodytypes.RouterKey, layerxcustodymodule.NewProposalHandler(app.LayerXCustodyKeeper))
	if len(enabledProposals) != 0 {
		govRouter.AddRoute(wasm.RouterKey, wasm.NewWasmProposalHandler(app.WasmKeeper, enabledProposals))
	}

	app.GovKeeper = govkeeper.NewKeeper(
		appCodec, keys[govtypes.StoreKey], app.GetSubspace(govtypes.ModuleName), app.AccountKeeper, app.BankKeeper,
		&stakingKeeper, app.ParamsKeeper, govRouter,
	)

	// this line is used by starport scaffolding # stargate/app/keeperDefinition

	// Mainnet ICA is intentionally unsupported: no controller/host keepers,
	// stores, capabilities, module account, authentication middleware, services,
	// genesis entry or IBC routes are mounted. The library and simapp do not
	// enable it. Availability contract: interchain/modules/apps/27-interchain-accounts/README.md.
	// Create static IBC router, add transfer route, then set and seal it
	ibcRouter := ibcporttypes.NewRouter()
	ibcRouter.AddRoute(ibctransfertypes.ModuleName, transferIBCModule)
	ibcRouter.AddRoute(wasm.ModuleName, wasm.NewIBCHandler(app.WasmKeeper, app.IBCKeeper.ChannelKeeper))
	// this line is used by starport scaffolding # ibc/app/router
	app.IBCKeeper.SetRouter(ibcRouter)

	if enableCustomEVMPrecompiles {
		custom, err := precompiles.GetCustomPrecompilesE(LatestUpgrade, app.GetPrecompileKeepers())
		if err != nil {
			panic(fmt.Sprintf("error building the custom precompiles due to %s", err))
		}
		app.customPrecompiles = custom
		next, err := app.v6120Contracts()
		if err != nil {
			panic(fmt.Sprintf("error building the v6.12.0 precompiles due to %s", err))
		}
		app.v6120Next = next
		app.EvmKeeper.SetContextVersion(app.exchangeVersion)
		app.setPrecompileGates(false)
		app.setV6120Live(false)
	}
	app.bindV6120Hooks()

	// NOTE: Any module instantiated in the module manager that is later modified
	// must be passed by reference here.

	app.mm = &appModuleManager{module.NewManager(
		genutil.NewAppModule(
			app.AccountKeeper, app.StakingKeeper, app.BaseApp.DeliverTx,
			encodingConfig.TxConfig,
		),
		auth.NewAppModule(appCodec, app.AccountKeeper, nil),
		vesting.NewAppModule(app.AccountKeeper, app.BankKeeper),
		bank.NewAppModule(appCodec, app.BankKeeper, app.AccountKeeper),
		capability.NewAppModule(appCodec, *app.CapabilityKeeper),
		feegrantmodule.NewAppModule(appCodec, app.AccountKeeper, app.BankKeeper, app.FeeGrantKeeper, app.interfaceRegistry),
		gov.NewAppModule(appCodec, app.GovKeeper, app.AccountKeeper, app.BankKeeper),
		mint.NewAppModule(appCodec, app.MintKeeper, app.AccountKeeper),
		slashing.NewAppModule(appCodec, app.SlashingKeeper, app.AccountKeeper, app.BankKeeper, app.StakingKeeper),
		distr.NewAppModule(appCodec, app.DistrKeeper, app.AccountKeeper, app.BankKeeper, app.StakingKeeper),
		staking.NewAppModule(appCodec, app.StakingKeeper, app.AccountKeeper, app.BankKeeper),
		upgrade.NewAppModule(app.UpgradeKeeper),
		evidence.NewAppModule(app.EvidenceKeeper),
		ibc.NewAppModule(app.IBCKeeper),
		params.NewAppModule(app.ParamsKeeper),
		oraclemodule.NewAppModule(appCodec, app.OracleKeeper, app.AccountKeeper, app.BankKeeper),
		wasm.NewAppModule(appCodec, &app.WasmKeeper, app.StakingKeeper, app.AccountKeeper, app.BankKeeper),
		evm.NewAppModule(appCodec, &app.EvmKeeper),
		transferModule,
		epochModule,
		tokenfactorymodule.NewAppModule(app.TokenFactoryKeeper, app.AccountKeeper, app.BankKeeper),
		authzmodule.NewAppModule(appCodec, app.AuthzKeeper, app.AccountKeeper, app.BankKeeper, app.interfaceRegistry),
		layerxcustodymodule.NewAppModule(app.LayerXCustodyKeeper),
		layerxexchangemodule.NewAppModule(app.LayerXExchangeKeeper),
		layerxbridgemodule.NewAppModule(app.LayerXBridgeKeeper),
		launchpadmodule.NewAppModule(app.LaunchpadKeeper),
		perpsmodule.NewAppModule(app.PerpsKeeper),
		spotmodule.NewAppModule(app.SpotKeeper),
		pricefeedmodule.NewAppModule(app.PricefeedKeeper),
		xwebmodule.NewAppModule(app.XWebKeeper),
		sequencermodule.NewAppModule(app.SequencerKeeper, app.GetSubspace(seqtypes.ModuleName)),
		lxphost.NewStoreAppModule(keys[storekeys.LayerXHostStoreKey]),
		layerxledgermodule.NewAppModule(app.LayerXLedgerKeeper),
		layerxauthmodule.NewAppModule(app.LayerXAuthKeeper),
		layerxpaymodule.NewAppModule(*app.LayerXPayKeeper),
		layerxchainsmodule.NewAppModule(app.LayerXChainsKeeper),
		layerxagentmodule.NewAppModule(app.LayerXAgentKeeper.Keeper, authority),
		module.NewGenesisOnlyAppModule(namesModule{app: app}),
		// this line is used by starport scaffolding # stargate/app/appModule
	)}

	app.BeginBlockKeepers = legacyabci.BeginBlockKeepers{
		BeginQuotes:      app.beginQuotes,
		EpochKeeper:      &app.EpochKeeper,
		UpgradeKeeper:    &app.UpgradeKeeper,
		CapabilityKeeper: app.CapabilityKeeper,
		DistrKeeper:      &app.DistrKeeper,
		SlashingKeeper:   &app.SlashingKeeper,
		EvidenceKeeper:   &app.EvidenceKeeper,
		StakingKeeper:    &app.StakingKeeper,
		IBCKeeper:        app.IBCKeeper,
		EvmKeeper:        &app.EvmKeeper,
	}
	app.EndBlockKeepers = legacyabci.EndBlockKeepers{
		GovKeeper:     &app.GovKeeper,
		StakingKeeper: &app.StakingKeeper,
		OracleKeeper:  &app.OracleKeeper,
		EvmKeeper:     &app.EvmKeeper,
		PerpsKeeper:   app.PerpsKeeper,
		SpotKeeper:    app.SpotKeeper,
		V6120Live:     func() bool { return app.v6120Live },
		AgentKeeper:   &app.LayerXAgentKeeper.Keeper,
		MergeLive: func() bool {
			ctx := app.DeliverContext()
			return ctx != nil && app.Sequenced(*ctx, ctx.BlockHeight())
		},
	}
	app.CheckTxKeepers = legacyabci.CheckTxKeepers{
		AccountKeeper:   app.AccountKeeper,
		BankKeeper:      app.BankKeeper,
		FeeGrantKeeper:  &app.FeeGrantKeeper,
		IBCKeeper:       app.IBCKeeper,
		OracleKeeper:    app.OracleKeeper,
		EvmKeeper:       &app.EvmKeeper,
		ParamsKeeper:    app.ParamsKeeper,
		UpgradeKeeper:   &app.UpgradeKeeper,
		PricefeedKeeper: app.PricefeedKeeper,
	}
	app.DeliverTxKeepers = legacyabci.DeliverTxKeepers{
		AccountKeeper:   app.AccountKeeper,
		BankKeeper:      app.BankKeeper,
		FeeGrantKeeper:  &app.FeeGrantKeeper,
		OracleKeeper:    app.OracleKeeper,
		EvmKeeper:       &app.EvmKeeper,
		ParamsKeeper:    app.ParamsKeeper,
		UpgradeKeeper:   &app.UpgradeKeeper,
		PricefeedKeeper: app.PricefeedKeeper,
	}

	app.mm.SetOrderMidBlockers(
		oracletypes.ModuleName,
		pricefeedtypes.ModuleName,
	)

	// NOTE: The genutils module must occur after staking so that pools are
	// properly initialized with tokens from genesis accounts.
	// NOTE: Capability module must occur first so that it can initialize any capabilities
	// so that other modules that want to create or claim capabilities afterwards in InitChain
	// can do so safely.
	app.mm.SetOrderInitGenesis(
		upgradetypes.ModuleName,
		paramstypes.ModuleName,
		capabilitytypes.ModuleName,
		authtypes.ModuleName,
		banktypes.ModuleName,
		distrtypes.ModuleName,
		stakingtypes.ModuleName,
		slashingtypes.ModuleName,
		govtypes.ModuleName,
		minttypes.ModuleName,
		vestingtypes.ModuleName,
		ibchost.ModuleName,
		genutiltypes.ModuleName,
		evidencetypes.ModuleName,
		ibctransfertypes.ModuleName,
		authz.ModuleName,
		feegrant.ModuleName,
		oracletypes.ModuleName,
		tokenfactorytypes.ModuleName,
		epochmoduletypes.ModuleName,
		wasm.ModuleName,
		evmtypes.ModuleName,
		layerxcustodytypes.ModuleName,
		layerxexchangetypes.ModuleName,
		layerxbridgetypes.ModuleName,
		launchpadtypes.ModuleName,
		perpstypes.ModuleName,
		spottypes.ModuleName,
		pricefeedtypes.ModuleName,
		xwebtypes.ModuleName,
		seqtypes.ModuleName,
		storekeys.LayerXHostStoreKey,
		layerxledgertypes.ModuleName,
		layerxauthtypes.ModuleName,
		layerxpaytypes.ModuleName,
		layerxchainstypes.ModuleName,
		layerxagenttypes.ModuleName,
		names.ModuleName,
		// this line is used by starport scaffolding # stargate/app/initGenesis
	)

	app.mm.RegisterRoutes(app.Router(), app.QueryRouter(), encodingConfig.Amino)
	app.configurator = module.NewConfigurator(app.appCodec, app.MsgServiceRouter(), app.GRPCQueryRouter())
	app.mm.RegisterServices(app.configurator)
	// Keep the retirement-gated message route without restoring the anchor's
	// genesis, export or migration lifecycle after its store is deleted.
	layerxanchormodule.NewAppModule(app.LayerXAnchorKeeper, &app.UpgradeKeeper).RegisterServices(app.configurator)

	// create the simulation manager and define the order of the modules for deterministic simulations
	app.sm = module.NewSimulationManager(
		auth.NewAppModule(appCodec, app.AccountKeeper, authsims.RandomGenesisAccounts),
		bank.NewAppModule(appCodec, app.BankKeeper, app.AccountKeeper),
		capability.NewAppModule(appCodec, *app.CapabilityKeeper),
		feegrantmodule.NewAppModule(appCodec, app.AccountKeeper, app.BankKeeper, app.FeeGrantKeeper, app.interfaceRegistry),
		gov.NewAppModule(appCodec, app.GovKeeper, app.AccountKeeper, app.BankKeeper),
		mint.NewAppModule(appCodec, app.MintKeeper, app.AccountKeeper),
		staking.NewAppModule(appCodec, app.StakingKeeper, app.AccountKeeper, app.BankKeeper),
		distr.NewAppModule(appCodec, app.DistrKeeper, app.AccountKeeper, app.BankKeeper, app.StakingKeeper),
		slashing.NewAppModule(appCodec, app.SlashingKeeper, app.AccountKeeper, app.BankKeeper, app.StakingKeeper),
		params.NewAppModule(app.ParamsKeeper),
		evidence.NewAppModule(app.EvidenceKeeper),
		oraclemodule.NewAppModule(appCodec, app.OracleKeeper, app.AccountKeeper, app.BankKeeper),
		wasm.NewAppModule(appCodec, &app.WasmKeeper, app.StakingKeeper, app.AccountKeeper, app.BankKeeper),
		ibc.NewAppModule(app.IBCKeeper),
		transferModule,
		epochModule,
		tokenfactorymodule.NewAppModule(app.TokenFactoryKeeper, app.AccountKeeper, app.BankKeeper),
		// this line is used by starport scaffolding # stargate/app/appModule
	)
	app.sm.RegisterStoreDecoders()

	app.RegisterUpgradeHandlers()
	app.SetStoreUpgradeHandlers()

	// initialize stores
	app.mounter = func() {
		app.MountKVStores(keys)
		app.MountTransientStores(tkeys)
		app.MountMemoryStores(memKeys)
	}
	app.mounter()

	// initialize BaseApp
	app.SetInitChainer(app.InitChainer)

	signModeHandler := encodingConfig.TxConfig.SignModeHandler()

	anteHandler, tracerAnteHandler, err := NewAnteHandler(
		HandlerOptions{
			HandlerOptions: ante.HandlerOptions{
				AccountKeeper:   app.AccountKeeper,
				BankKeeper:      app.BankKeeper,
				FeegrantKeeper:  app.FeeGrantKeeper,
				ParamsKeeper:    app.ParamsKeeper,
				SignModeHandler: signModeHandler,
				SigGasConsumer:  ante.DefaultSigVerificationGasConsumer,
				// BatchVerifier:   app.batchVerifier,
			},
			IBCKeeper:         app.IBCKeeper,
			TXCounterStoreKey: keys[wasm.StoreKey],
			WasmConfig:        &wasmConfig,
			WasmKeeper:        &app.WasmKeeper,
			OracleKeeper:      &app.OracleKeeper,
			PricefeedKeeper:   app.PricefeedKeeper,
			EVMKeeper:         &app.EvmKeeper,
			LayerXAuthKeeper:  app.LayerXAuthKeeper,
			UpgradeKeeper:     &app.UpgradeKeeper,
			TracingInfo:       app.GetBaseApp().TracingInfo,
			LatestCtxGetter:   app.LatestCtx,
		},
	)
	if err != nil {
		panic(err)
	}
	app.AnteHandler = anteHandler
	app.TracerAnteHandler = tracerAnteHandler

	app.SetAnteHandler(anteHandler)
	app.SetMidBlocker(app.MidBlocker)

	// benchmarkEnabled is enabled via build flag (make install-bench)
	if benchmarkEnabled {
		evmChainID := evmconfig.GetEVMChainID(app.ChainID).Int64()
		app.InitBenchmark(context.Background(), app.ChainID, evmChainID)
	}

	app.SetProcessProposalHandler(app.ProcessProposalHandler)
	app.SetFinalizeBlocker(app.FinalizeBlocker)
	app.SetInplaceTestnetInitializer(app.inplacetestnetInitializer)

	// Register snapshot extensions to enable state-sync for wasm.
	if manager := app.SnapshotManager(); manager != nil {
		err := manager.RegisterExtensions(
			wasmkeeper.NewWasmSnapshotter(app.CommitMultiStore(), &app.WasmKeeper),
		)
		if err != nil {
			panic(fmt.Errorf("failed to register snapshot extension: %s", err))
		}
	}

	// State sync restores the stores after startup, bypassing InitChain and
	// LoadLatestVersion. Select the live precompiles and end blockers again.
	app.SetLoadVersionHandler(func() error {
		app.RefreshPrecompiles(app.NewUncachedContext(true, tmproto.Header{}))
		return nil
	})

	loadVersionHandler := func() error {
		if err := app.LoadLatestVersion(); err != nil {
			tmos.Exit(err.Error())
		}

		// Host construction precedes LoadLatestVersion, so select from the store
		// only now; BeginBlock observes it again through applyNamedUpgrade.
		ctx := app.NewUncachedContext(true, tmproto.Header{})
		if app.LastBlockHeight() > 0 {
			app.publishLeaderSchedule()
		}
		app.refreshHostedKernelProgramsABI(ctx)
		if bz := ctx.KVStore(app.GetKey(upgradetypes.StoreKey)).Get(committedBlockIdentityKey); len(bz) != 0 {
			if err := app.committedBlockID.Unmarshal(bz); err != nil {
				return fmt.Errorf("load committed block identity: %w", err)
			}
		} else if height := app.LastBlockHeight(); height > 0 {
			// A database committed by an older binary has no identity key. Its
			// staking history carries the decided header of the committed tip.
			historical, found := app.StakingKeeper.GetHistoricalInfo(ctx, height)
			if !found {
				return fmt.Errorf("committed block identity missing at height %d", height)
			}
			header, err := tmtypes.HeaderFromProto(&historical.Header)
			if err != nil {
				return fmt.Errorf("recover committed block identity: %w", err)
			}
			app.committedBlockID.Hash = header.Hash()
			if len(app.committedBlockID.Hash) == 0 {
				return fmt.Errorf("committed header hash missing at height %d", height)
			}
		}
		if err := app.WasmKeeper.InitializePinnedCodes(ctx); err != nil {
			tmos.Exit(fmt.Sprintf("failed initialize pinned codes %s", err))
		}
		app.v6120Live = app.v6120LiveInState(ctx)
		app.refreshXWebPrecompile(ctx)
		return nil
	}

	if err := loadVersionHandler(); err != nil {
		panic(err)
	}

	app.ScopedIBCKeeper = scopedIBCKeeper
	app.ScopedTransferKeeper = scopedTransferKeeper
	app.ScopedWasmKeeper = scopedWasmKeeper

	// Create hard fork manager and register all hard fork upgrade handlers. Note,
	// when creating the manager, BaseApp must already be instantiated.
	//
	// example: app.HardForkManager.RegisterHandler(myHandler)
	app.HardForkManager = upgrades.NewHardForkManager(app.ChainID)

	app.RegisterDeliverTxHook(app.AddCosmosEventsToEVMReceiptIfApplicable)

	app.txPrioritizer = NewPaxTxPrioritizer(&app.EvmKeeper, &app.UpgradeKeeper, &app.ParamsKeeper).GetTxPriorityHint
	app.SetTxPrioritizer(app.txPrioritizer)

	return app
}

func (app *App) sendEVMServerStartSignals() {
	if !app.httpServerStartSignalSent {
		app.httpServerStartSignalSent = true
		app.httpServerStartSignal <- struct{}{}
	}
	if !app.wsServerStartSignalSent {
		app.wsServerStartSignalSent = true
		app.wsServerStartSignal <- struct{}{}
	}
}

func (app *App) SendEVMServerStartSignals() {
	app.sendEVMServerStartSignals()
}

func (app *App) ServeEVMServers(httpServer, wsServer evmrpc.EVMServer) {
	app.serveEVMServers(httpServer, wsServer)
}

func (app *App) serveEVMServers(httpServer, wsServer evmrpc.EVMServer) {
	app.evmServersMu.Lock()
	app.evmHTTPServer = httpServer
	app.evmWSServer = wsServer
	done := app.evmServersDone
	app.evmServersMu.Unlock()
	if httpServer != nil {
		go app.startEVMServerOnSignal(app.httpServerStartSignal, done, httpServer)
	}
	if wsServer != nil {
		go app.startEVMServerOnSignal(app.wsServerStartSignal, done, wsServer)
	}
}

func (app *App) startEVMServerOnSignal(signal <-chan struct{}, done <-chan struct{}, server evmrpc.EVMServer) {
	select {
	case <-signal:
	case <-done:
		return
	}
	app.evmServersMu.Lock()
	defer app.evmServersMu.Unlock()
	if app.evmServersClosed {
		return
	}
	if err := server.Start(); err != nil {
		panic(err)
	}
}

func (app *App) stopEVMServers() {
	app.evmServersMu.Lock()
	defer app.evmServersMu.Unlock()
	if app.evmServersClosed {
		return
	}
	app.evmServersClosed = true
	if app.evmServersDone != nil {
		close(app.evmServersDone)
	}
	if app.evmHTTPServer != nil {
		app.evmHTTPServer.Stop()
	}
	if app.evmWSServer != nil {
		app.evmWSServer.Stop()
	}
}

func (app *App) Close() error {
	app.stopEVMServers()
	return app.BaseApp.Close()
}

var committedBlockIdentityKey = []byte("node/committed-block-id")

// HandlePreCommit happens right before the block is committed
func (app *App) HandlePreCommit(ctx sdk.Context) error {
	if err := app.EvmKeeper.FlushTransientReceipts(ctx); err != nil {
		return err
	}
	id := tmproto.BlockID{Hash: ctx.HeaderHash()}
	bz, err := id.Marshal()
	if err != nil {
		return fmt.Errorf("persist committed block identity: %w", err)
	}
	ctx.KVStore(app.GetKey(upgradetypes.StoreKey)).Set(committedBlockIdentityKey, bz)
	committed := app.LastBlockID()
	app.lastBlockIDMutex.Lock()
	defer app.lastBlockIDMutex.Unlock()
	app.committedBlockID = committed
	app.committingBlockID = id
	app.committingBlockHeight = ctx.BlockHeight()
	return nil
}

// Close closes all items that needs closing (called by baseapp)
func (app *App) HandleClose() error {
	var errs []error
	if app.LayerXHost != nil {
		app.LayerXHost.Close()
	}
	for _, host := range app.retiredLayerXHosts {
		host.Close()
	}

	// Close trace db so its WAL is flushed; baker writes use NoSync.
	if tc := app.EvmKeeper.TraceDB(); tc != nil {
		if err := tc.Close(); err != nil {
			logger.Error("failed to close trace db", "err", err)
			errs = append(errs, fmt.Errorf("failed to close trace db: %w", err))
		}
	}
	if ts := app.EvmKeeper.TraceSnapshotStore(); ts != nil {
		ts.Close()
	}

	// Close receipt store
	if app.receiptStore != nil {
		if err := app.receiptStore.Close(); err != nil {
			logger.Error("failed to close receipt store", "err", err)
			errs = append(errs, fmt.Errorf("failed to close receipt store: %w", err))
		}
	}

	// Stop admin gRPC server
	if app.adminServer != nil {
		if !servergrpc.StopGRPCServer(app.adminServer, 5*time.Second) {
			logger.Warn("admin gRPC shutdown grace period elapsed; canceled outstanding RPCs")
		}
	}

	// Note: stateStore (ssStore) is already closed by cms.Close() in BaseApp.Close()
	// No need to close it again here.

	if len(errs) > 0 {
		return fmt.Errorf("errors during close: %v", errs)
	}
	return nil
}

// Add (or remove) keepers when they are introduced / removed in different versions
func (app *App) SetStoreUpgradeHandlers() {
	upgradeInfo, err := app.UpgradeKeeper.ReadUpgradeInfoFromDisk()
	if err != nil {
		panic(err)
	}

	accesscontrolStoreKeyName := "aclaccesscontrol"

	if upgradeInfo.Name == "1.0.4beta" && !app.UpgradeKeeper.IsSkipHeight(upgradeInfo.Height) {
		storeUpgrades := storetypes.StoreUpgrades{
			Added: []string{oracletypes.StoreKey},
		}

		// configure store loader that checks if version == upgradeHeight and applies store upgrades
		app.SetStoreLoader(upgradetypes.UpgradeStoreLoader(upgradeInfo.Height, &storeUpgrades))
	}

	if upgradeInfo.Name == "1.1.1beta" && !app.UpgradeKeeper.IsSkipHeight(upgradeInfo.Height) {
		storeUpgrades := storetypes.StoreUpgrades{
			Added: []string{tokenfactorytypes.StoreKey},
		}

		// configure store loader that checks if version == upgradeHeight and applies store upgrades
		app.SetStoreLoader(upgradetypes.UpgradeStoreLoader(upgradeInfo.Height, &storeUpgrades))
	}

	if upgradeInfo.Name == "1.2.2beta" && !app.UpgradeKeeper.IsSkipHeight(upgradeInfo.Height) {
		storeUpgrades := storetypes.StoreUpgrades{}

		// configure store loader that checks if version == upgradeHeight and applies store upgrades
		app.SetStoreLoader(upgradetypes.UpgradeStoreLoader(upgradeInfo.Height, &storeUpgrades))
	}

	if upgradeInfo.Name == "2.0.0beta" && !app.UpgradeKeeper.IsSkipHeight(upgradeInfo.Height) {
		storeUpgrades := storetypes.StoreUpgrades{
			Added: []string{accesscontrolStoreKeyName},
		}

		// configure store loader that checks if version == upgradeHeight and applies store upgrades
		app.SetStoreLoader(upgradetypes.UpgradeStoreLoader(upgradeInfo.Height, &storeUpgrades))
	}

	if upgradeInfo.Name == "3.0.6" && !app.UpgradeKeeper.IsSkipHeight(upgradeInfo.Height) {
		storeUpgrades := storetypes.StoreUpgrades{
			Added: []string{authzkeeper.StoreKey},
		}

		// configure store loader that checks if version == upgradeHeight and applies store upgrades
		app.SetStoreLoader(upgradetypes.UpgradeStoreLoader(upgradeInfo.Height, &storeUpgrades))
	}

	if (upgradeInfo.Name == "v5.1.0" || upgradeInfo.Name == "v5.5.2") && !app.UpgradeKeeper.IsSkipHeight(upgradeInfo.Height) {
		storeUpgrades := storetypes.StoreUpgrades{
			Added: []string{evmtypes.StoreKey},
		}

		// configure store loader that checks if version == upgradeHeight and applies store upgrades
		app.SetStoreLoader(upgradetypes.UpgradeStoreLoader(upgradeInfo.Height, &storeUpgrades))
	}

	if (upgradeInfo.Name == "v5.8.0") && !app.UpgradeKeeper.IsSkipHeight(upgradeInfo.Height) {
		dexStoreKeyName := "dex"
		storeUpgrades := storetypes.StoreUpgrades{
			Deleted: []string{dexStoreKeyName},
		}

		// configure store loader that checks if version == upgradeHeight and applies store upgrades
		app.SetStoreLoader(upgradetypes.UpgradeStoreLoader(upgradeInfo.Height, &storeUpgrades))
	}

	if (upgradeInfo.Name == "v6.3.0") && !app.UpgradeKeeper.IsSkipHeight(upgradeInfo.Height) {
		storeUpgrades := storetypes.StoreUpgrades{
			Deleted: []string{accesscontrolStoreKeyName},
		}

		// configure store loader that checks if version == upgradeHeight and applies store upgrades
		app.SetStoreLoader(upgradetypes.UpgradeStoreLoader(upgradeInfo.Height, &storeUpgrades))
	}

	if storeUpgrades, ok := layerxStoreUpgrades(upgradeInfo.Name); ok && !app.UpgradeKeeper.IsSkipHeight(upgradeInfo.Height) {
		if upgradeInfo.Name == MergeUpgrade {
			app.SetStoreLoader(func(ms sdk.CommitMultiStore) error {
				reporter, reportsPending := ms.(pendingStoreReporter)
				if !reportsPending {
					return upgradetypes.UpgradeStoreLoader(upgradeInfo.Height, &storeUpgrades)(ms)
				}
				// Load the committed tree inventory before deciding what to add:
				// full genesis already carries these stores, while an older
				// database exposes the missing trees as pending stores.
				if err := baseapp.DefaultStoreLoader(ms); err != nil {
					return err
				}
				if upgradeInfo.Height != ms.LastCommitID().Version+1 {
					return nil
				}
				missing := storetypes.StoreUpgrades{}
				for _, name := range storeUpgrades.Added {
					if reporter.IsPendingStore(name) {
						missing.Added = append(missing.Added, name)
					}
				}
				if len(missing.Added) == 0 {
					return nil
				}
				return upgradetypes.UpgradeStoreLoader(upgradeInfo.Height, &missing)(ms)
			})
			return
		}
		// configure store loader that checks if version == upgradeHeight and applies store upgrades
		app.SetStoreLoader(upgradetypes.UpgradeStoreLoader(upgradeInfo.Height, &storeUpgrades))
	}
}

const retiredAnchorStoreName = "layerxanchor"

// layerxStoreUpgrades returns the store upgrades of the named LayerX upgrade plan.
func layerxStoreUpgrades(name string) (storetypes.StoreUpgrades, bool) {
	switch name {
	case "v6.5":
		return v65StoreUpgrades(), true
	case "v6.6":
		return v66StoreUpgrades(), true
	case xwebUpgrade:
		return v68StoreUpgrades(), true
	case ActivationUpgrade:
		return activationStoreUpgrades(), true
	case MergeUpgrade:
		return mergeStoreUpgrades(), true
	case AnchorStoreDeleteUpgrade:
		return storetypes.StoreUpgrades{Deleted: []string{retiredAnchorStoreName}}, true
	case V6120Upgrade:
		return v6120StoreUpgrades(), true
	}
	return storetypes.StoreUpgrades{}, false
}

// v65StoreUpgrades mounts the custody store, as the v6.5 upgrade embedded in the
// running mainnet binary does.
func v65StoreUpgrades() storetypes.StoreUpgrades {
	return storetypes.StoreUpgrades{
		Added: []string{layerxcustodytypes.StoreKey},
	}
}

// v66StoreUpgrades mounts the stores of every module the Paxeer X fork adds to a
// v6.4.0 chain.
func v66StoreUpgrades() storetypes.StoreUpgrades {
	return storetypes.StoreUpgrades{
		Added: []string{
			layerxcustodytypes.StoreKey, layerxanchortypes.StoreKey,
			layerxexchangetypes.StoreKey, layerxbridgetypes.StoreKey, launchpadtypes.StoreKey,
		},
	}
}

// AppName returns the name of the App
func (app *App) Name() string { return app.BaseApp.Name() }

// GetBaseApp returns the base app of the application
func (app *App) GetBaseApp() *baseapp.BaseApp { return app.BaseApp }

// GetStateStore returns the state store of the application
func (app *App) GetStateStore() paxdb.StateStore { return app.stateStore }

// MidBlocker application updates every mid block
func (app *App) MidBlocker(ctx sdk.Context, height int64) []abci.Event {
	return app.mm.MidBlock(ctx, height)
}

// InitChainer application update at chain initialization
func (app *App) InitChainer(ctx sdk.Context, req abci.RequestInitChain) abci.ResponseInitChain {
	var genesisState GenesisState
	if app.genesisImportConfig.StreamGenesisImport {
		// The streaming reader reports open errors only on stdout and otherwise
		// returns an empty stream. Refuse an unavailable input before writing state.
		file, err := os.Open(filepath.Clean(app.genesisImportConfig.GenesisStreamFile))
		if err != nil {
			panic(fmt.Errorf("open genesis stream: %w", err))
		}
		info, statErr := file.Stat()
		closeErr := file.Close()
		if statErr != nil {
			panic(fmt.Errorf("stat genesis stream: %w", statErr))
		}
		if closeErr != nil {
			panic(fmt.Errorf("close genesis stream: %w", closeErr))
		}
		if !info.Mode().IsRegular() {
			panic(fmt.Errorf("genesis stream %q must be a regular file", file.Name()))
		}
	} else {
		if err := json.Unmarshal(req.AppStateBytes, &genesisState); err != nil {
			panic(err)
		}
	}
	app.UpgradeKeeper.SetModuleVersionMap(ctx, app.mm.GetVersionMap())
	res := app.mm.InitGenesis(ctx, app.appCodec, genesisState, app.genesisImportConfig)
	if app.PerpsKeeper.QuoteRules(ctx.WithBlockHeight(math.MaxInt64)) {
		versions := app.UpgradeKeeper.GetModuleVersionMap(ctx)
		versions[perpstypes.ModuleName] = 2
		app.UpgradeKeeper.SetModuleVersionMap(ctx, versions)
	}
	// Legacy genesis files omit this module. Expose the read-only surface.
	if len(app.EvmKeeper.GetCode(ctx, names.Contract)) == 0 {
		namesModule{app: app}.InitGenesis(ctx, app.appCodec, nil)
	}
	app.v6120Live = app.v6120LiveInState(ctx)
	app.refreshXWebPrecompile(ctx)
	return res
}

func (app *App) GetOptimisticProcessingInfo() OptimisticProcessingInfo {
	app.optimisticProcessingInfoMutex.RLock()
	defer app.optimisticProcessingInfoMutex.RUnlock()
	return app.optimisticProcessingInfo
}

func (app *App) ClearOptimisticProcessingInfo() {
	app.optimisticProcessingInfoMutex.Lock()
	defer app.optimisticProcessingInfoMutex.Unlock()
	app.optimisticProcessingInfo = OptimisticProcessingInfo{}
}

func (app *App) ProcessProposalHandler(ctx sdk.Context, req *abci.RequestProcessProposal) (resp *abci.ResponseProcessProposal, err error) {
	// Start block processing timing (ends at FinalizeBlock)
	app.StartBenchmarkBlockProcessing()

	// From the keeper activation height tx 0 is the sequence batch, decoded on its own; the gas check
	// covers the sequenced transactions behind it.
	sequenced := app.Sequenced(ctx, req.Header.Height)
	var batch seqtypes.MsgSequenceBatch
	blockTxs := req.Txs
	if sequenced {
		if len(req.Txs) == 0 {
			logger.Error("sequenced proposal has no sequence batch", "height", req.Header.Height)
			recordSequencedReject(ctx.Context(), sequencedRejectNoBatch)
			return &abci.ResponseProcessProposal{Status: abci.ResponseProcessProposal_REJECT}, nil
		}
		if batch, err = DecodeSequenceBatch(req.Txs[0]); err != nil {
			logger.Error("sequenced proposal tx 0 is not a sequence batch", "height", req.Header.Height, "err", err)
			recordSequencedReject(ctx.Context(), sequencedRejectBatchDecode)
			return &abci.ResponseProcessProposal{Status: abci.ResponseProcessProposal_REJECT}, nil
		}
		blockTxs = req.Txs[1:]
	}

	typedTxs, err := app.DecodeTxBytesConcurrently(ctx.Context(), blockTxs)
	if err != nil {
		utilmetrics.IncrFailedTotalGasWantedCheck(string(req.Header.ProposerAddress)) // TODO(PLT-327): remove once app_failed_total_gas_wanted_check_total verified
		appMetrics.failedGasWantedCheck.Add(ctx.Context(), 1,
			otelmetric.WithAttributes(attribute.String("proposer", hex.EncodeToString(req.Header.ProposerAddress))))
		return &abci.ResponseProcessProposal{
			Status: abci.ResponseProcessProposal_REJECT,
		}, nil
	}

	// Keep validation on the clean context; ProcessBlock writes to ctx downstream.
	checkCtx := app.GetProcessProposalCleanContext()
	if sequenced {
		if err := seqtypes.VerifyBatchTxs(batch, app.sequencedActivityIDs(blockTxs, typedTxs)); err != nil {
			logger.Error("sequence batch differs from block transactions", "height", req.Header.Height, "err", err)
			recordSequencedReject(ctx.Context(), sequencedRejectBatchTxs)
			return &abci.ResponseProcessProposal{Status: abci.ResponseProcessProposal_REJECT}, nil
		}
		if err := app.checkSequencerOrder(checkCtx, batch); err != nil {
			logger.Error("sequence batch order check failed", "height", req.Header.Height, "err", err)
			recordSequencedReject(ctx.Context(), sequencedRejectOrder)
			return &abci.ResponseProcessProposal{Status: abci.ResponseProcessProposal_REJECT}, nil
		}
		if err := app.checkSequencerProposer(checkCtx, req.Header.ProposerAddress); err != nil {
			logger.Error("sequenced proposal proposer check failed", "height", req.Header.Height, "err", err)
			recordSequencedReject(ctx.Context(), sequencedRejectProposer)
			return &abci.ResponseProcessProposal{Status: abci.ResponseProcessProposal_REJECT}, nil
		}
	}

	// Invariant: at this point nil entries in typedTxs are proto decode failures only.
	// EVM preprocessing runs later inside ProcessBlock; do not reorder that before this check.
	if !app.checkTotalBlockGas(checkCtx, typedTxs) {
		utilmetrics.IncrFailedTotalGasWantedCheck(string(req.Header.ProposerAddress)) // TODO(PLT-327): remove once app_failed_total_gas_wanted_check_total verified
		appMetrics.failedGasWantedCheck.Add(ctx.Context(), 1,
			otelmetric.WithAttributes(attribute.String("proposer", hex.EncodeToString(req.Header.ProposerAddress))))
		return &abci.ResponseProcessProposal{
			Status: abci.ResponseProcessProposal_REJECT,
		}, nil
	}

	if sequenced {
		// ProcessBlock takes one decoded slot per block tx; the batch slot stays undecoded.
		typedTxs = append([]sdk.Tx{nil}, typedTxs...)
	}

	app.optimisticProcessingInfoMutex.Lock()
	shouldStartOptimisticProcessing := app.optimisticProcessingInfo.Completion == nil
	if shouldStartOptimisticProcessing {
		completionSignal := make(chan struct{}, 1)
		app.optimisticProcessingInfo = OptimisticProcessingInfo{
			Height:     req.Header.Height,
			Hash:       req.Hash,
			Completion: completionSignal,
			StateCtx:   ctx,
		}
	}
	app.optimisticProcessingInfoMutex.Unlock()

	if shouldStartOptimisticProcessing {
		plan, found := app.UpgradeKeeper.GetUpgradePlan(ctx)
		if found && plan.ShouldExecute(ctx) {
			logger.Info("Potential upgrade planned; skipping optimistic processing", "height", plan.Height)
			app.optimisticProcessingInfoMutex.Lock()
			app.optimisticProcessingInfo.Aborted = true
			completion := app.optimisticProcessingInfo.Completion
			app.optimisticProcessingInfoMutex.Unlock()
			close(completion)
		} else {
			go func() {
				// ProcessBlock has panic recovery and returns error for any processing failures
				// All panics (including GetSigners) are handled in ProcessBlock, not affecting proposal acceptance
				bpreq := &BlockProcessRequest{
					Hash:                req.Hash,
					ByzantineValidators: req.ByzantineValidators,
					Height:              req.Header.Height,
					Time:                req.Header.Time,
				}
				events, txResults, endBlockResp, processErr := app.ProcessBlock(ctx, req.Txs, bpreq, req.ProposedLastCommit, false, typedTxs)

				app.optimisticProcessingInfoMutex.Lock()
				if processErr != nil {
					// ProcessBlock failed (including GetSigners panics), mark as aborted
					logger.Info("ProcessBlock failed in optimistic processing", "err", processErr)
					app.optimisticProcessingInfo.Aborted = true
				} else {
					// ProcessBlock succeeded, store results
					app.optimisticProcessingInfo.Events = events
					app.optimisticProcessingInfo.TxRes = txResults
					app.optimisticProcessingInfo.EndBlockResp = endBlockResp
				}
				completion := app.optimisticProcessingInfo.Completion
				app.optimisticProcessingInfoMutex.Unlock()
				close(completion)
			}()
		}
	} else {
		// Optimistic processing already running, check if hash matches
		if !bytes.Equal(app.GetOptimisticProcessingInfo().Hash, req.Hash) {
			app.optimisticProcessingInfoMutex.Lock()
			app.optimisticProcessingInfo.Aborted = true
			app.optimisticProcessingInfoMutex.Unlock()
		}
	}

	resp = &abci.ResponseProcessProposal{
		Status: abci.ResponseProcessProposal_ACCEPT,
	}

	return resp, nil
}

func (app *App) FinalizeBlocker(ctx sdk.Context, req *abci.RequestFinalizeBlock) (*abci.ResponseFinalizeBlock, error) {
	// Drop any leftover stash so only the current FinalizeBlock can be
	// published by the next Commit. Defends against return paths that
	// don't Stash (EthReplay/EthBlockTest) and prior Commit failures.
	headNotifier, hasHeadNotifier := app.blockHeaderNotifier.Get()
	if hasHeadNotifier {
		headNotifier.ClearStash()
	}
	app.pendingBlockHeader = nil
	startTime := time.Now()
	defer func() {
		app.ClearOptimisticProcessingInfo()
		duration := time.Since(startTime)
		logger.Info("FinalizeBlock complete", "took-ms", duration/time.Millisecond)
		// End block processing timing (started at ProcessProposal)
		app.EndBenchmarkBlockProcessing()
		// Process receipts for benchmark deployment tracking
		app.ProcessBenchmarkReceipts(ctx)
	}()

	// Get all optimistic processing info atomically
	app.optimisticProcessingInfoMutex.RLock()
	completion := app.optimisticProcessingInfo.Completion
	app.optimisticProcessingInfoMutex.RUnlock()

	if completion != nil {
		<-completion
	}

	if source, ok := app.sequencerSource.(interface {
		SealForFinalize(height int64, txs [][]byte) error
	}); ok {
		if err := source.SealForFinalize(req.Header.Height, req.Txs); err != nil {
			return nil, err
		}
	}
	sealed, err := app.sealedBlockForFinalize()
	if err != nil {
		return nil, err
	}
	if sealed != nil && sealed.Height == req.Header.Height && app.Sequenced(ctx, req.Header.Height) {
		matches := len(sealed.Txs) == len(req.Txs)
		for i := 0; matches && i < len(req.Txs); i++ {
			matches = bytes.Equal(sealed.Txs[i], req.Txs[i])
		}
		if matches {
			sealedCtx := sealed.ctx.WithBlockHeader(*req.Header).WithHeaderHash(req.Hash)
			ms, ok := sealedCtx.MultiStore().(sdk.CacheMultiStore)
			if !ok {
				return nil, errors.New("sealed block context has no cache multistore")
			}
			if err := app.StoreVotes(sealedCtx, req.Header.Height, req.DecidedLastCommit.Votes); err != nil {
				return nil, err
			}
			if historical, found := app.StakingKeeper.GetHistoricalInfo(sealedCtx, req.Header.Height); found {
				historical.Header = *req.Header
				app.StakingKeeper.SetHistoricalInfo(sealedCtx, req.Header.Height, &historical)
			}
			if err := app.SetSealedStateToCommit(sealedCtx, ms); err != nil {
				return nil, err
			}
			defer app.sendEVMServerStartSignals()
			if app.EvmKeeper.EthReplayConfig.Enabled || app.EvmKeeper.EthBlockTestConfig.Enabled {
				return &abci.ResponseFinalizeBlock{}, nil
			}
			if err := app.finalizeProgramsOccupancy(sealedCtx); err != nil {
				return nil, err
			}
			consensusParamUpdates := app.GetConsensusParamsForStateToCommit()
			cms := app.WriteState()
			if err := app.LightInvarianceChecks(ctx.Context(), cms, app.lightInvarianceConfig); err != nil {
				return nil, err
			}
			resp := app.getFinalizeBlockResponse(app.GetWorkingHash(), sealed.Events, sealed.Results, sealed.EndBlock, consensusParamUpdates)
			if hasHeadNotifier {
				if err := app.stashBlockHeader(headNotifier, req, &resp); err != nil {
					return nil, err
				}
			}
			return &resp, nil
		}
	}

	if completion != nil {
		// Get the final state atomically after completion
		app.optimisticProcessingInfoMutex.RLock()
		aborted := app.optimisticProcessingInfo.Aborted
		finalHash := app.optimisticProcessingInfo.Hash
		events := app.optimisticProcessingInfo.Events
		txRes := app.optimisticProcessingInfo.TxRes
		endBlockResp := app.optimisticProcessingInfo.EndBlockResp
		stateCtx := app.optimisticProcessingInfo.StateCtx
		app.optimisticProcessingInfoMutex.RUnlock()

		if app.sequencerSource == nil && !aborted && bytes.Equal(finalHash, req.Hash) {
			utilmetrics.IncrementOptimisticProcessingCounter(true) // TODO(PLT-327): remove once app_optimistic_processing_total verified
			appMetrics.optimisticProcessing.Add(ctx.Context(), 1,
				otelmetric.WithAttributes(attribute.Bool("enabled", true)))
			app.SetProcessProposalStateToCommit()
			if app.EvmKeeper.EthReplayConfig.Enabled || app.EvmKeeper.EthBlockTestConfig.Enabled {
				return &abci.ResponseFinalizeBlock{}, nil
			}
			if err := app.finalizeProgramsOccupancy(stateCtx.WithBlockHeader(*req.Header)); err != nil {
				return nil, err
			}
			consensusParamUpdates := app.GetConsensusParamsForStateToCommit()
			cms := app.WriteState()
			if err := app.LightInvarianceChecks(ctx.Context(), cms, app.lightInvarianceConfig); err != nil {
				return nil, err
			}
			appHash := app.GetWorkingHash()
			resp := app.getFinalizeBlockResponse(appHash, events, txRes, endBlockResp, consensusParamUpdates)
			if hasHeadNotifier {
				if err := app.stashBlockHeader(headNotifier, req, &resp); err != nil {
					return nil, err
				}
			}
			return &resp, nil
		}
	}
	utilmetrics.IncrementOptimisticProcessingCounter(false) // TODO(PLT-327): remove once app_optimistic_processing_total verified
	appMetrics.optimisticProcessing.Add(ctx.Context(), 1,
		otelmetric.WithAttributes(attribute.Bool("enabled", false)))
	logger.Info("optimistic processing ineligible")
	bpreq := NewBlockProcessRequest(req)
	events, txResults, endBlockResp, processErr := app.ProcessBlock(ctx, req.Txs, bpreq, req.DecidedLastCommit, false, nil)
	if processErr != nil {
		logger.Error("ProcessBlock failed in FinalizeBlocker", "err", processErr)
		return nil, processErr
	}

	app.SetDeliverStateToCommit()
	if app.EvmKeeper.EthReplayConfig.Enabled || app.EvmKeeper.EthBlockTestConfig.Enabled {
		return &abci.ResponseFinalizeBlock{}, nil
	}
	if err := app.finalizeProgramsOccupancy(ctx.WithBlockHeader(*req.Header)); err != nil {
		return nil, err
	}
	consensusParamUpdates := app.GetConsensusParamsForStateToCommit()
	cms := app.WriteState()
	if err := app.LightInvarianceChecks(ctx.Context(), cms, app.lightInvarianceConfig); err != nil {
		return nil, err
	}
	appHash := app.GetWorkingHash()
	resp := app.getFinalizeBlockResponse(appHash, events, txResults, endBlockResp, consensusParamUpdates)
	if hasHeadNotifier {
		if err := app.stashBlockHeader(headNotifier, req, &resp); err != nil {
			return nil, err
		}
	}
	return &resp, nil
}

func (app *App) finalizeProgramsOccupancy(ctx sdk.Context) error {
	// Calls admit new occupancy positions before this block-end transition.
	app.programsOccupancyDuration = 0
	key := app.GetKey(LayerXHostStoreKey)
	if !lxphost.ProgramsSchedulesPresent(ctx, key) {
		return nil
	}
	sequence, err := lxphost.NextSequence(ctx, key)
	if err != nil {
		return fmt.Errorf("Programs occupancy at height %d: next sequence: %w", ctx.BlockHeight(), err)
	}
	start := time.Now()
	_, err = app.LayerXHost.FinalizeProgramsOccupancy(
		lxphost.WithSequence(ctx, sequence), layerxcodec.StateCommitmentProtocolVersion,
	)
	app.programsOccupancyDuration = time.Since(start)
	if err != nil {
		return fmt.Errorf("Programs occupancy at height %d: %w", ctx.BlockHeight(), err)
	}
	return nil
}

func (app *App) stashBlockHeader(notifier *evmrpc.BlockHeaderNotifier, req *abci.RequestFinalizeBlock, resp *abci.ResponseFinalizeBlock) error {
	results, err := abci.MarshalTxResults(resp.TxResults)
	if err != nil {
		return fmt.Errorf("marshal committed header results: %w", err)
	}
	txs := make(tmtypes.Txs, len(req.Txs))
	for i, tx := range req.Txs {
		txs[i] = tx
	}
	req.Header.DataHash = txs.Hash()
	req.Header.LastResultsHash = merkle.HashFromByteSlices(results)
	app.pendingBlockHeader = req.Header
	notifier.Stash(req, resp)
	return nil
}

func (app *App) BlockHeaderNotifier() *evmrpc.BlockHeaderNotifier {
	notifier, _ := app.blockHeaderNotifier.Get()
	return notifier
}

func (app *App) DeliverTxWithResult(ctx sdk.Context, tx []byte, typedTx sdk.Tx) *abci.ExecTxResult {
	deliverTxResp := app.DeliverTx(ctx, abci.RequestDeliverTxV2{
		Tx: tx,
	}, typedTx, sha256.Sum256(tx))

	// Check if transaction is gasless before recording metrics
	// perf optimization: skip gasless check for obviously non-gasless transaction types
	shouldCheckGasless := app.couldBeGaslessTransaction(typedTx)

	var skipMetrics bool
	if shouldCheckGasless {
		// Only do expensive validation for potentially gasless transactions
		isGasless, err := antedecorators.IsTxGasless(typedTx, ctx, app.OracleKeeper, &app.EvmKeeper, app.PricefeedKeeper)
		if err != nil {
			if isExpectedGaslessMetricsError(err) {
				// ErrAggregateVoteExist is expected when checking gasless status after tx processing
				// since oracle votes will now exist in state. We know it was gasless, skip metrics.
				skipMetrics = true
			} else {
				logger.Debug("error checking if tx is gasless for metrics", "err", err)
				// If we can't determine if it's gasless, record metrics to maintain existing behavior
			}
		} else if isGasless {
			skipMetrics = true // Skip metrics for confirmed gasless transactions
		}
	}

	if !skipMetrics {
		// Record metrics for non-gasless transactions
		utilmetrics.IncrGasCounter("gas_used", deliverTxResp.GasUsed)     // TODO(PLT-327): remove once app_tx_gas_total verified
		utilmetrics.IncrGasCounter("gas_wanted", deliverTxResp.GasWanted) // TODO(PLT-327): remove once app_tx_gas_total verified
		appMetrics.txGas.Add(ctx.Context(), deliverTxResp.GasUsed,
			otelmetric.WithAttributes(attribute.String("type", "gas_used")))
		appMetrics.txGas.Add(ctx.Context(), deliverTxResp.GasWanted,
			otelmetric.WithAttributes(attribute.String("type", "gas_wanted")))
	}

	return &abci.ExecTxResult{
		Code:      deliverTxResp.Code,
		Data:      deliverTxResp.Data,
		Log:       deliverTxResp.Log,
		Info:      deliverTxResp.Info,
		GasWanted: deliverTxResp.GasWanted,
		GasUsed:   deliverTxResp.GasUsed,
		Events:    deliverTxResp.Events,
		Codespace: deliverTxResp.Codespace,
		EvmTxInfo: deliverTxResp.EvmTxInfo,
	}
}

// ProcessTxsSynchronousV2 delivers txs[firstTx:] in order, each at its block position, and
// returns their results; the txs before firstTx are not executed.
func (app *App) ProcessTxsSynchronousV2(ctx sdk.Context, txs [][]byte, typedTxs []sdk.Tx, firstTx int) []*abci.ExecTxResult {
	blockProcessStart := time.Now()
	defer func() {
		utilmetrics.BlockProcessLatency(blockProcessStart, utilmetrics.Synchronous) // TODO(PLT-327): remove once app_block_process_duration_seconds verified
		appMetrics.blockProcessDuration.Record(ctx.Context(), time.Since(blockProcessStart).Seconds(),
			otelmetric.WithAttributes(attribute.String("type", utilmetrics.Synchronous)))
	}()

	txResults := make([]*abci.ExecTxResult, 0, len(txs)-firstTx)
	for i := firstTx; i < len(txs); i++ {
		ctx = ctx.WithTxIndex(i)
		res := app.DeliverTxWithResult(ctx, txs[i], typedTxs[i])
		txResults = append(txResults, res)
		utilmetrics.IncrTxProcessTypeCounter(utilmetrics.Synchronous) // TODO(PLT-327): remove once app_tx_process_type_total verified
		appMetrics.txProcessType.Add(ctx.Context(), 1,
			otelmetric.WithAttributes(attribute.String("type", utilmetrics.Synchronous)))
	}
	return txResults
}

// ProcessTxsSynchronousGiga runs txs[firstTx:] in order through the Giga executor, each at its
// block position, and returns their results; the txs before firstTx are not executed.
func (app *App) ProcessTxsSynchronousGiga(ctx sdk.Context, txs [][]byte, typedTxs []sdk.Tx, firstTx int) ([]*abci.ExecTxResult, error) {
	blockProcessGigaStart := time.Now()
	defer func() {
		utilmetrics.BlockProcessLatency(blockProcessGigaStart, utilmetrics.Synchronous) // TODO(PLT-327): remove once app_block_process_duration_seconds verified
		appMetrics.blockProcessDuration.Record(ctx.Context(), time.Since(blockProcessGigaStart).Seconds(),
			otelmetric.WithAttributes(attribute.String("type", utilmetrics.SynchronousGiga)))
	}()

	ctx, blockCache := app.CacheContext(ctx)
	if app.hasDomainTransactions(ctx, typedTxs[firstTx:]) {
		results := app.ProcessTxsSynchronousV2(ctx, txs, typedTxs, firstTx)
		if err := validateExecutionResults(results, len(txs)-firstTx); err != nil {
			return nil, err
		}
		blockCache.Write()
		return results, nil
	}
	ms := ctx.MultiStore().CacheMultiStore()
	ctx = ctx.WithMultiStore(ms)

	// Cache block-level constants (identical for all txs in this block).
	cache, cacheErr := newGigaBlockCache(ctx, &app.GigaEvmKeeper)
	if cacheErr != nil {
		logger.Error("failed to build giga block cache", "error", cacheErr, "height", ctx.BlockHeight())
		return nil, fmt.Errorf("giga block cache: %w", cacheErr)
	}

	txResults := make([]*abci.ExecTxResult, len(txs)-firstTx)
	for i := firstTx; i < len(txs); i++ {
		tx, slot := txs[i], i-firstTx
		ctx = ctx.WithTxIndex(i)
		evmMsg := app.GetEVMMsg(typedTxs[i])
		// If not an EVM tx, fall back to v2 processing
		if evmMsg == nil {
			result := app.DeliverTxWithResult(ctx, tx, typedTxs[i])
			txResults[slot] = result
			ms.Write()
			continue
		}

		// Execute EVM transaction through giga executor with panic recovery.
		// Matches V2's recover behavior in legacyabci/deliver_tx.go.
		gigaCtx, gigaCache := app.CacheContext(ctx)
		var result *abci.ExecTxResult
		var execErr error
		// fallbackToV2: store-iteration panic; re-run this tx via v2 to match v2.
		var fallbackToV2 bool
		// IIFE (immediately-invoked function) to scope defer/recover to this tx only,
		// allowing the loop to continue processing subsequent transactions after a panic.
		func() {
			defer func() {
				if r := recover(); r != nil {
					// Handle panics by type (matches V2's recovery middleware in baseapp/recovery.go)
					if oogErr, isOOG := r.(sdk.ErrorOutOfGas); isOOG {
						result = &abci.ExecTxResult{
							Codespace: sdkerrors.RootCodespace,
							Code:      sdkerrors.ErrOutOfGas.ABCICode(),
							Log:       fmt.Sprintf("out of gas in location: %v", oogErr.Descriptor),
						}
						return
					}
					// Store-iteration panic: giga can't handle this tx; fall back to v2 (mirrors makeGigaDeliverTx).
					if err, ok := r.(error); ok && errors.Is(err, gigastore.ErrIteratorUnsupported) {
						fallbackToV2 = true
						return
					}
					// For other panics (e.g., nil deref from malformed protobuf), log and return ErrPanic
					logger.Error("panic in giga synchronous executor", "panic", r, "stack", string(debug.Stack()))
					execErr = fmt.Errorf("giga synchronous panic: %v", r)
				}
			}()

			// Validate Cosmos SDK envelope (memo, timeoutHeight, signerInfos, etc.)
			// This prevents consensus divergence if a malicious proposer includes invalid envelope fields.
			if err := appante.EvmStatelessChecks(ctx, typedTxs[i], cache.chainID); err != nil {
				codespace, code, log := sdkerrors.ABCIInfo(err, false)
				result = &abci.ExecTxResult{
					Codespace: codespace,
					Code:      code,
					Log:       log,
				}
				return
			}

			result, execErr = app.executeEVMTxWithGigaExecutor(gigaCtx, evmMsg, cache)
		}()

		// Store-iteration panic: re-run via v2 so the result matches v2 exactly.
		if fallbackToV2 {
			utilmetrics.IncrGigaFallbackToV2Counter() // TODO(PLT-327): remove once app_giga_fallback_to_v2_total verified
			appMetrics.gigaFallback.Add(ctx.Context(), 1)
			res := app.DeliverTxWithResult(ctx, tx, typedTxs[i])
			txResults[slot] = res
			ms.Write()
			continue
		}

		if execErr != nil {
			// Check if this is a fail-fast error (Cosmos precompile interop detected)
			if gigautils.ShouldExecutionAbort(execErr) {
				res := app.DeliverTxWithResult(ctx, tx, typedTxs[i])
				txResults[slot] = res
				ms.Write()
				continue
			}
			return nil, fmt.Errorf("giga transaction %d: %w", i, execErr)
		}

		txResults[slot] = result
		gigaCtx.GigaMultiStore().WriteGiga()
		gigaCache.Write()
		utilmetrics.IncrTxProcessTypeCounter(utilmetrics.Synchronous) // TODO(PLT-327): remove once app_tx_process_type_total verified
		appMetrics.txProcessType.Add(ctx.Context(), 1,
			otelmetric.WithAttributes(attribute.String("type", utilmetrics.SynchronousGiga)))
	}

	if err := validateExecutionResults(txResults, len(txs)-firstTx); err != nil {
		return nil, err
	}
	ctx.GigaMultiStore().WriteGiga()
	ms.Write()
	blockCache.Write()
	return txResults, nil
}

func (app *App) shouldProcessSingleRecipientEVMTransfersSynchronously(typedTxs []sdk.Tx) bool {
	const minSingleRecipientEVMTransfers = 64

	if len(typedTxs) < minSingleRecipientEVMTransfers {
		return false
	}

	var recipient common.Address
	for i, tx := range typedTxs {
		msg := app.GetEVMMsg(tx)
		if msg == nil {
			return false
		}
		etx, _ := msg.AsTransaction()
		if etx == nil || etx.To() == nil || len(etx.Data()) != 0 || etx.Value().Sign() <= 0 {
			return false
		}
		if i == 0 {
			recipient = *etx.To()
			continue
		}
		if *etx.To() != recipient {
			return false
		}
	}

	return true
}

// cacheContext returns a new context based off of the provided context with
// a branched multi-store.
func (app *App) CacheContext(ctx sdk.Context) (sdk.Context, sdk.CacheMultiStore) {
	ms := ctx.MultiStore()
	msCache := ms.CacheMultiStore()
	if giga, ok := msCache.(sdk.GigaMultiStore); ok {
		// Both engines must publish into this branch. The default Giga cache
		// chain points at its parent's Giga stores, which can bypass the
		// ordinary branch when a later execution stage fails.
		giga.SetGigaKVStores(func(key sdk.StoreKey, _ sdk.KVStore) sdk.KVStore {
			return gigastore.NewStore(msCache.GetKVStore(key), key, storetypes.DefaultCacheSizeLimit)
		})
	}
	return ctx.WithMultiStore(msCache), msCache
}

// ExecuteTxsConcurrently calls the appropriate function for processing transacitons. Only
// txs[firstTx:] are executed, each at its block position; the results are theirs, in order.
func validateExecutionResults(results []*abci.ExecTxResult, expected int) error {
	if len(results) != expected {
		return fmt.Errorf("incomplete execution results: got %d, want %d", len(results), expected)
	}
	for i, result := range results {
		if result == nil {
			return fmt.Errorf("nil execution result at index %d", i)
		}
		if result.Codespace == gigaInfrastructureCodespace ||
			((result.Codespace == sdkerrors.RootCodespace || result.Codespace == sdkerrors.UndefinedCodespace) &&
				(result.Code == sdkerrors.ErrPanic.ABCICode() || result.Code == sdkerrors.ErrOCCAbort.ABCICode())) {
			return fmt.Errorf("execution infrastructure failure at index %d: %s", i, result.Log)
		}
	}
	return nil
}

func (app *App) hasDomainTransactions(ctx sdk.Context, txs []sdk.Tx) bool {
	root := app.EvmKeeper.ChainID(ctx)
	for _, tx := range txs {
		if msg := app.GetEVMMsg(tx); msg != nil {
			etx, _ := msg.AsTransaction()
			if etx.Protected() && etx.ChainId().Cmp(root) != 0 {
				return true
			}
		}
	}
	return false
}

func (app *App) ExecuteTxsConcurrently(ctx sdk.Context, txs [][]byte, typedTxs []sdk.Tx, firstTx int) ([]*abci.ExecTxResult, sdk.Context, error) {
	original := ctx
	ctx, branch := app.CacheContext(ctx)
	processSynchronously := app.shouldProcessSingleRecipientEVMTransfersSynchronously(typedTxs[firstTx:])
	var results []*abci.ExecTxResult
	var err error
	if app.hasDomainTransactions(ctx, typedTxs[firstTx:]) {
		// Domain routing includes registry liveness, signature recovery, VM context,
		// fee handling and activity accounting in the ordinary handler.
		results = app.ProcessTxsSynchronousV2(ctx, txs, typedTxs, firstTx)
	} else if app.GigaExecutorEnabled && app.GigaOCCEnabled && !processSynchronously {
		results, ctx, err = app.ProcessTXsWithOCCGiga(ctx, txs, typedTxs, firstTx)
	} else if app.GigaExecutorEnabled {
		results, err = app.ProcessTxsSynchronousGiga(ctx, txs, typedTxs, firstTx)
	} else if !ctx.IsOCCEnabled() || processSynchronously {
		results = app.ProcessTxsSynchronousV2(ctx, txs, typedTxs, firstTx)
	} else {
		results, ctx = app.ProcessTXsWithOCCV2(ctx, txs, typedTxs, firstTx)
	}
	if err == nil {
		err = validateExecutionResults(results, len(txs)-firstTx)
	}
	if err != nil {
		return nil, original, err
	}
	if app.GigaExecutorEnabled {
		ctx.GigaMultiStore().WriteGiga()
	}
	branch.Write()
	return results, original, nil
}

func (app *App) GetDeliverTxEntry(ctx sdk.Context, txIndex int, bz []byte, tx sdk.Tx) (res *sdk.DeliverTxEntry) {
	res = &sdk.DeliverTxEntry{
		Request:       abci.RequestDeliverTxV2{Tx: bz},
		SdkTx:         tx,
		Checksum:      sha256.Sum256(bz),
		AbsoluteIndex: txIndex,
	}
	return
}

// ProcessTXsWithOCCV2 runs txs[firstTx:] concurrently via OCC, using the V2 executor, each with
// its block position as AbsoluteIndex
func (app *App) ProcessTXsWithOCCV2(ctx sdk.Context, txs [][]byte, typedTxs []sdk.Tx, firstTx int) ([]*abci.ExecTxResult, sdk.Context) {
	blockProcessStart := time.Now()
	defer func() {
		appMetrics.blockProcessDuration.Record(ctx.Context(), time.Since(blockProcessStart).Seconds(),
			otelmetric.WithAttributes(attribute.String("type", utilmetrics.OccConcurrent)))
	}()

	entries := make([]*sdk.DeliverTxEntry, 0, len(txs)-firstTx)
	for txIndex := firstTx; txIndex < len(txs); txIndex++ {
		entries = append(entries, app.GetDeliverTxEntry(ctx, txIndex, txs[txIndex], typedTxs[txIndex]))
	}

	batchResult := app.DeliverTxBatch(ctx, sdk.DeliverTxBatchRequest{TxEntries: entries})

	execResults := make([]*abci.ExecTxResult, 0, len(batchResult.Results))
	for slot, r := range batchResult.Results {
		i := firstTx + slot
		utilmetrics.IncrTxProcessTypeCounter(utilmetrics.OccConcurrent) // TODO(PLT-327): remove once app_tx_process_type_total verified
		appMetrics.txProcessType.Add(ctx.Context(), 1,
			otelmetric.WithAttributes(attribute.String("type", utilmetrics.OccConcurrent)))

		// Check if transaction is gasless before recording gas metrics
		var recordGasMetrics = true
		if i < len(typedTxs) {
			// perf optimization: skip gasless check for obviously non-gasless transaction types
			shouldCheckGasless := app.couldBeGaslessTransaction(typedTxs[i])
			if shouldCheckGasless {
				// Only do expensive validation for potentially gasless transactions
				isGasless, err := antedecorators.IsTxGasless(typedTxs[i], ctx, app.OracleKeeper, &app.EvmKeeper, app.PricefeedKeeper)
				if err != nil {
					if isExpectedGaslessMetricsError(err) {
						// ErrAggregateVoteExist is expected when checking gasless status after tx processing
						// since oracle votes will now exist in state. We know it was gasless, skip metrics.
						recordGasMetrics = false
					} else {
						logger.Debug("error checking if tx is gasless for OCC metrics", "error", err, "txIndex", i)
						// If we can't determine if it's gasless, record metrics to maintain existing behavior
					}
				} else if isGasless {
					recordGasMetrics = false
				}
			}
		}

		if recordGasMetrics {
			utilmetrics.IncrGasCounter("gas_used", r.Response.GasUsed)     // TODO(PLT-327): remove once app_tx_gas_total verified
			utilmetrics.IncrGasCounter("gas_wanted", r.Response.GasWanted) // TODO(PLT-327): remove once app_tx_gas_total verified
			appMetrics.txGas.Add(ctx.Context(), r.Response.GasUsed,
				otelmetric.WithAttributes(attribute.String("type", "gas_used")))
			appMetrics.txGas.Add(ctx.Context(), r.Response.GasWanted,
				otelmetric.WithAttributes(attribute.String("type", "gas_wanted")))
		}

		execResults = append(execResults, &abci.ExecTxResult{
			Code:      r.Response.Code,
			Data:      r.Response.Data,
			Log:       r.Response.Log,
			Info:      r.Response.Info,
			GasWanted: r.Response.GasWanted,
			GasUsed:   r.Response.GasUsed,
			Events:    r.Response.Events,
			Codespace: r.Response.Codespace,
			EvmTxInfo: r.Response.EvmTxInfo,
		})

	}

	return execResults, ctx
}

// ProcessTXsWithOCCGiga runs txs[firstTx:] concurrently via OCC, using the Giga executor, each
// with its block position as AbsoluteIndex
func (app *App) ProcessTXsWithOCCGiga(ctx sdk.Context, txs [][]byte, typedTxs []sdk.Tx, firstTx int) ([]*abci.ExecTxResult, sdk.Context, error) {
	blockProcessStart := time.Now()
	delegatedToV2 := false
	defer func() {
		if !delegatedToV2 {
			appMetrics.blockProcessDuration.Record(ctx.Context(), time.Since(blockProcessStart).Seconds(),
				otelmetric.WithAttributes(attribute.String("type", utilmetrics.OccGiga)))
		}
	}()

	original := ctx
	ctx, blockCache := app.CacheContext(ctx)
	if app.hasDomainTransactions(ctx, typedTxs[firstTx:]) {
		results := app.ProcessTxsSynchronousV2(ctx, txs, typedTxs, firstTx)
		if err := validateExecutionResults(results, len(txs)-firstTx); err != nil {
			return nil, original, err
		}
		blockCache.Write()
		return results, original, nil
	}
	evmEntries := make([]*sdk.DeliverTxEntry, 0, len(txs)-firstTx)
	v2Entries := make([]*sdk.DeliverTxEntry, 0, len(txs)-firstTx)
	firstCosmosSeen := false
	for txIndex := firstTx; txIndex < len(txs); txIndex++ {
		tx := txs[txIndex]
		if app.GetEVMMsg(typedTxs[txIndex]) != nil {
			if firstCosmosSeen {
				logger.Error("Giga OCC cannot execute block due to tx ordering, falling back to V2")
				// Oops! This isn't "all EVM txs, then all Cosmos txs" - we need to fallback to V2.
				delegatedToV2 = true
				results, _ := app.ProcessTXsWithOCCV2(ctx, txs, typedTxs, firstTx)
				if err := validateExecutionResults(results, len(txs)-firstTx); err != nil {
					return nil, original, err
				}
				blockCache.Write()
				return results, original, nil
			}

			evmEntries = append(evmEntries, app.GetDeliverTxEntry(ctx, txIndex, tx, typedTxs[txIndex]))
		} else {
			if !firstCosmosSeen {
				firstCosmosSeen = true
			}
			v2Entries = append(v2Entries, app.GetDeliverTxEntry(ctx, txIndex, tx, typedTxs[txIndex]))
		}
	}

	var evmBatchResult []abci.ResponseDeliverTx
	fallbackToV2 := false

	if len(evmEntries) > 0 {
		// Run EVM txs against a cache so we can discard all changes on fallback.
		evmCtx, evmCache := app.CacheContext(ctx)

		// Cache block-level constants (identical for all txs in this block).
		// Must use evmCtx (not ctx) because giga KV stores are registered in CacheContext.
		cache, cacheErr := newGigaBlockCache(evmCtx, &app.GigaEvmKeeper)
		if cacheErr != nil {
			logger.Error("failed to build giga block cache", "error", cacheErr, "height", ctx.BlockHeight())
			return nil, original, fmt.Errorf("giga execution: %w", cacheErr)
		}

		// Create OCC scheduler with giga executor deliverTx capturing the cache.
		evmScheduler := tasks.NewScheduler(
			app.ConcurrencyWorkers(),
			app.TracingInfo,
			app.makeGigaDeliverTx(cache),
		)

		var evmSchedErr error
		evmBatchResult, evmSchedErr = evmScheduler.ProcessAll(evmCtx, evmEntries)
		if evmSchedErr != nil {
			logger.Error("benchmark OCC scheduler error (EVM txs)", "error", evmSchedErr, "height", ctx.BlockHeight(), "txCount", len(evmEntries))
			return nil, original, fmt.Errorf("giga execution: %w", evmSchedErr)
		}

		for i, r := range evmBatchResult {
			if r.Codespace == gigaInfrastructureCodespace {
				return nil, original, fmt.Errorf("execution infrastructure failure at index %d: %s", i, r.Log)
			}
			if r.Code == gigautils.GigaAbortCode && r.Codespace == gigautils.GigaAbortCodespace {
				fallbackToV2 = true
				break
			}
		}

		if fallbackToV2 {
			utilmetrics.IncrGigaFallbackToV2Counter() // TODO(PLT-327): remove once app_giga_fallback_to_v2_total verified
			appMetrics.gigaFallback.Add(ctx.Context(), 1)
			// Discard all EVM changes by skipping cache writes, then re-run all txs via DeliverTx.
			evmBatchResult = nil
			v2Entries = make([]*sdk.DeliverTxEntry, 0, len(txs)-firstTx)
			for txIndex := firstTx; txIndex < len(txs); txIndex++ {
				v2Entries = append(v2Entries, app.GetDeliverTxEntry(ctx, txIndex, txs[txIndex], typedTxs[txIndex]))
			}
		} else {
			// Commit EVM cache to main store before processing non-EVM txs.
			evmCtx.GigaMultiStore().WriteGiga()
			evmCache.Write()
		}
	}

	var v2BatchResult []abci.ResponseDeliverTx

	if len(v2Entries) > 0 {
		v2Scheduler := tasks.NewDeliverScheduler(
			app.ConcurrencyWorkers(),
			app.TracingInfo,
			app.DeliverTx,
		)
		var v2SchedErr error
		v2BatchResult, v2SchedErr = v2Scheduler.ProcessAll(ctx, v2Entries)
		if v2SchedErr != nil {
			logger.Error("benchmark OCC scheduler error", "error", v2SchedErr, "height", ctx.BlockHeight(), "txCount", len(v2Entries))
			return nil, original, fmt.Errorf("giga execution: %w", v2SchedErr)
		}
	}

	execResults := make([]*abci.ExecTxResult, 0, len(evmBatchResult)+len(v2BatchResult))
	for _, r := range evmBatchResult {
		execResults = append(execResults, &abci.ExecTxResult{
			Code:      r.Code,
			Data:      r.Data,
			Log:       r.Log,
			Info:      r.Info,
			GasWanted: r.GasWanted,
			GasUsed:   r.GasUsed,
			Events:    r.Events,
			Codespace: r.Codespace,
			EvmTxInfo: r.EvmTxInfo,
		})
	}
	for _, r := range v2BatchResult {
		execResults = append(execResults, &abci.ExecTxResult{
			Code:      r.Code,
			Data:      r.Data,
			Log:       r.Log,
			Info:      r.Info,
			GasWanted: r.GasWanted,
			GasUsed:   r.GasUsed,
			Events:    r.Events,
			Codespace: r.Codespace,
			EvmTxInfo: r.EvmTxInfo,
		})
	}

	if err := validateExecutionResults(execResults, len(txs)-firstTx); err != nil {
		return nil, original, err
	}
	ctx.GigaMultiStore().WriteGiga()
	blockCache.Write()
	return execResults, original, nil
}

// NewBlockProcessRequest carries the finalize request metadata into direct block execution.
// The caller must supply a non-nil request and header, as on the ABCI finalize path.
func NewBlockProcessRequest(req *abci.RequestFinalizeBlock) *BlockProcessRequest {
	return &BlockProcessRequest{
		Hash:                req.Hash,
		ByzantineValidators: req.ByzantineValidators,
		Height:              req.Header.Height,
		Time:                req.Header.Time,
	}
}

// ProcessBlock executes block transactions. If preDecoded is non-nil and len(preDecoded)==len(txs),
// those decoded transactions are reused (bytes are not decoded again); EVM preprocessing still runs
// on the block context.
func (app *App) ProcessBlock(ctx sdk.Context, txs [][]byte, req *BlockProcessRequest, lastCommit abci.CommitInfo, simulate bool, preDecoded []sdk.Tx) (events []abci.Event, txResults []*abci.ExecTxResult, endBlockResp abci.ResponseEndBlock, err error) {
	defer func() {
		if r := recover(); r != nil {
			panicMsg := fmt.Sprintf("%v", r)

			// Re-panic for upgrade-related panics to allow proper upgrade mechanism
			if upgradePanicRe.MatchString(panicMsg) {
				logger.Error("upgrade panic detected, panicking to trigger upgrade", "panic", r)
				panic(r) // Re-panic to trigger upgrade mechanism
			}
			stack := string(debug.Stack())
			logger.Error("panic recovered in ProcessBlock", "panic", r, "stack", stack)
			err = fmt.Errorf("ProcessBlock panic: %v", r)
			events = nil
			txResults = nil
			endBlockResp = abci.ResponseEndBlock{}
		}
	}()

	defer app.sendEVMServerStartSignals()
	ctx, blockCache := app.CacheContext(ctx)

	ctx = ctx.WithIsOCCEnabled(app.OccEnabled())

	blockSpanCtx, blockSpan := app.GetBaseApp().TracingInfo.Start("Block")
	defer blockSpan.End()
	blockSpan.SetAttributes(attribute.Int64("height", req.Height))
	ctx = ctx.WithTraceSpanContext(blockSpanCtx)

	// From the keeper activation height tx 0 is the sequence batch: it is applied after BeginBlock and
	// the transactions behind it execute at their block positions.
	firstTx := 0
	var batch seqtypes.MsgSequenceBatch
	if app.Sequenced(ctx, req.Height) {
		if len(txs) == 0 {
			return nil, nil, abci.ResponseEndBlock{}, seqtypes.ErrInvalidSequenceBatch.Wrapf("sequenced block %d has no sequence batch", req.Height)
		}
		if batch, err = DecodeSequenceBatch(txs[0]); err != nil {
			return nil, nil, abci.ResponseEndBlock{}, err
		}
		firstTx = 1
	}

	beginBlockResp := app.BeginBlock(ctx, req.Height, lastCommit.Votes, req.ByzantineValidators, true)
	events = append(events, beginBlockResp.Events...)
	if app.goal2Live || app.goal2LiveInState(ctx) {
		app.RefreshPrecompiles(ctx)
	}

	evmTxs := make([]*evmtypes.MsgEVMTransaction, len(txs)) // nil for non-EVM txs
	var typedTxs []sdk.Tx
	if len(preDecoded) == len(txs) {
		typedTxs = preDecoded
		app.FinalizeDecodedTransactionsConcurrently(ctx, typedTxs[firstTx:])
	} else {
		typedTxs = append(make([]sdk.Tx, firstTx), app.DecodeTransactionsConcurrently(ctx, txs[firstTx:])...)
	}

	if firstTx == 1 {
		if err := seqtypes.VerifyBatchTxs(batch, app.sequencedActivityIDs(txs[1:], typedTxs[1:])); err != nil {
			recordSequencedHalt(ctx.Context())
			return nil, nil, abci.ResponseEndBlock{}, sequencedHalt(req.Height, err)
		}
		if err := app.SequencerKeeper.DeliverSequenceBatch(ctx.WithTxIndex(0), batch); err != nil {
			recordSequencedHalt(ctx.Context())
			return nil, nil, abci.ResponseEndBlock{}, sequencedHalt(req.Height, err)
		}
	}

	for i := firstTx; i < len(txs); i++ {
		evmTxs[i] = app.GetEVMMsg(typedTxs[i])
	}

	// Execute all transactions behind the batch; txResults[0] of a sequenced block is the batch
	// result, code 0 with zero gas.
	var openEvents []abci.Event
	if app.IsOpenAggregationLive(ctx) {
		txResults, ctx, openEvents, err = app.ExecuteOpenBlockTransactions(ctx, txs, typedTxs, firstTx)
	} else {
		txResults, ctx, err = app.ExecuteTxsConcurrently(ctx, txs, typedTxs, firstTx)
	}
	if err != nil {
		return nil, nil, abci.ResponseEndBlock{}, err
	}
	events = append(events, openEvents...)
	if firstTx == 1 {
		txResults = append([]*abci.ExecTxResult{{}}, txResults...)
	}

	blockEvents, endBlockResp, err := app.CompleteBlock(ctx, req.Height, txResults, evmTxs)
	if err != nil {
		return nil, nil, abci.ResponseEndBlock{}, err
	}
	events = append(events, blockEvents...)
	blockCache.Write()
	return events, txResults, endBlockResp, nil
}

func (app *App) CompleteBlock(ctx sdk.Context, height int64, txResults []*abci.ExecTxResult, evmTxs []*evmtypes.MsgEVMTransaction) (events []abci.Event, endBlockResp abci.ResponseEndBlock, err error) {
	if err := validateExecutionResults(txResults, len(evmTxs)); err != nil {
		return nil, abci.ResponseEndBlock{}, err
	}
	midBlockEvents := app.MidBlock(ctx, height)
	events = append(events, midBlockEvents...)

	// Flush giga stores so WriteDeferredBalances (which uses the standard BankKeeper)
	// can see balance changes made by the giga executor via GigaBankKeeper.
	if app.GigaExecutorEnabled {
		ctx.GigaMultiStore().WriteGiga()
	}

	app.EvmKeeper.SetTxResults(txResults)
	app.EvmKeeper.SetMsgs(evmTxs)

	// Finalize all Bank Module Transfers here so that events are included
	lazyWriteEvents := app.BankKeeper.WriteDeferredBalances(ctx)
	events = append(events, lazyWriteEvents...)

	// Decision 2335: domain-routed transactions must not contribute to the root base fee.
	domainTxs := make(map[string]struct{})
	readCtx := ctx.WithGasMeter(sdk.NewInfiniteGasMeter(1, 1))
	app.LayerXChainsKeeper.IterateDomains(readCtx, func(domain layerxchainstypes.Domain) bool {
		for _, hash := range app.LayerXChainsKeeper.DomainTxs(readCtx, domain.Id, uint64(height)) {
			domainTxs[hash.Hex()] = struct{}{}
		}
		return false
	})

	// Sum up total used per block only for root EVM transactions.
	var evmTotalGasUsed int64
	for _, txResult := range txResults {
		if txResult.EvmTxInfo != nil {
			if _, domain := domainTxs[txResult.EvmTxInfo.TxHash]; domain {
				continue
			}
			evmTotalGasUsed += txResult.GasUsed
		}
	}

	endBlockResp = app.EndBlock(ctx, height, evmTotalGasUsed)

	feeCtx := ctx.WithEventManager(sdk.NewEventManager())
	if err := app.EvmKeeper.RouteCollectedFeeTokens(feeCtx); err != nil {
		return nil, abci.ResponseEndBlock{}, fmt.Errorf("route collected fee tokens: %w", err)
	}
	endBlockResp.Events = append(endBlockResp.Events, sdk.MarkEventsToIndex(feeCtx.EventManager().ABCIEvents(), app.IndexEvents)...)

	events = append(events, endBlockResp.Events...)
	return events, endBlockResp, nil
}

// executeEVMTxWithGigaExecutor executes a single EVM transaction using the giga executor.
// The sender address is recovered directly from the transaction signature - no Cosmos SDK ante handlers needed.
func (app *App) executeEVMTxWithGigaExecutor(ctx sdk.Context, msg *evmtypes.MsgEVMTransaction, cache *gigaBlockCache) (*abci.ExecTxResult, error) {
	// Get the Ethereum transaction from the message
	ethTx, _ := msg.AsTransaction()
	if ethTx == nil {
		return nil, fmt.Errorf("failed to convert to eth transaction")
	}

	chainID := cache.chainID

	// Recover sender using the same logic as preprocess.go (version-based signer selection)
	sender, paxAddr, _, recoverErr := evmante.RecoverSenderFromEthTx(ctx, ethTx, chainID)
	if recoverErr != nil {
		return nil, gigaCanonicalExecutionRequired{recoverErr}
	}

	_, isAssociated := app.GigaEvmKeeper.GetEVMAddress(ctx, paxAddr)

	// Run validation checks (fee/nonce/balance - stateless checks done earlier)
	validation := app.validateGigaEVMTx(ctx, ethTx, sender, paxAddr, isAssociated)

	// Prepare context for EVM transaction (set infinite gas meter like original flow)
	ctx = ctx.WithGasMeter(sdk.NewInfiniteGasMeterWithMultiplier(ctx))

	if validation.err != nil {
		return nil, gigaCanonicalExecutionRequired{errors.New(validation.err.Log)}
	}

	if !isAssociated {
		// Unassociated addresses require balance migration (iterating all balances),
		// which giga's cachekv doesn't support. Fall back to v2 for this tx.
		return nil, gigaprecompiles.ErrBalanceMigrationRequired
	}

	// Create state DB for this transaction (only for valid transactions)
	ctx = ctx.WithEventManager(sdk.NewEventManager())
	stateDB := gigaevmstate.NewDBImpl(ctx, &app.GigaEvmKeeper, false)
	defer stateDB.Cleanup()

	// Pre-charge gas fee (like V2's ante handler), then execute with feeAlreadyCharged=true.
	// V2 charges fees in the ante handler, then runs the EVM with feeAlreadyCharged=true
	// which skips buyGas/refundGas/coinbase. Without this, GasUsed differs between Giga
	// and V2, causing LastResultsHash → AppHash divergence.
	effectiveGasPrice := new(big.Int).Add(new(big.Int).Set(ethTx.GasTipCap()), validation.baseFee)
	if effectiveGasPrice.Cmp(ethTx.GasFeeCap()) > 0 {
		effectiveGasPrice.Set(ethTx.GasFeeCap())
	}
	gasFee := new(big.Int).Mul(new(big.Int).SetUint64(ethTx.Gas()), effectiveGasPrice)
	var execStateDB vm.StateDB = stateDB
	var feeTokenStateDB *gigaFeeTokenStateDB
	if charge := validation.feeTokenCharge; charge != nil {
		// A fee-token payer is pre-charged in its fee denom at the governed rate,
		// rounded up, and the charge is recorded the way the V2 ante path records it.
		converted, err := evmkeeper.ConvertFeeToDenom(sdk.NewIntFromBigInt(gasFee), charge.Rate, true)
		if err == nil && !converted.IsZero() {
			err = app.GigaBankKeeper.SubUnlockedCoins(stateDB.Ctx(), paxAddr, sdk.NewCoins(sdk.NewCoin(charge.Denom, converted)), true)
		}
		if err == nil {
			err = app.EvmKeeper.SetAnteFeeTokenCharge(stateDB.Ctx(), ethTx.Hash(), charge)
		}
		if err != nil {
			return nil, gigaCanonicalExecutionRequired{err}
		}
		feeCollector, _ := app.GigaEvmKeeper.GetFeeCollectorAddress(ctx)
		feeTokenStateDB = &gigaFeeTokenStateDB{
			DBImpl:          stateDB,
			bank:            app.GigaBankKeeper,
			charge:          *charge,
			payer:           paxAddr,
			coinbaseEvmAddr: feeCollector,
			coinbase:        gigaevmstate.GetCoinbaseAddress(ctx.TxIndex()),
		}
		execStateDB = feeTokenStateDB
	} else {
		stateDB.SubBalance(sender, uint256.MustFromBig(gasFee), tracing.BalanceDecreaseGasBuy)
	}
	anteEventCount := len(stateDB.Ctx().EventManager().Events())

	// Get gas pool (mutated per tx, cannot be cached)
	gp := app.GigaEvmKeeper.GetGasPool()

	// Use cached block-level constants
	blockCtx := cache.blockCtx
	cfg := cache.chainConfig

	// Create Giga executor VM
	gigaExecutor := gigaexecutor.NewGethExecutor(blockCtx, execStateDB, cfg, vm.Config{}, app.gigaCustomPrecompiles(ctx))

	// Execute with feeAlreadyCharged=true — matching V2's msg_server behavior
	execResult, execErr := gigaExecutor.ExecuteTransactionFeeCharged(ethTx, sender, cache.baseFee, &gp)

	// Self-destruct requires iterating the store, unsupported by giga. Fallback to v2.
	if stateDB.AnySelfDestructed() {
		return nil, gigaprecompiles.ErrSelfDestructUnsupported
	}

	if execErr != nil {
		return nil, gigaCanonicalExecutionRequired{execErr}
	}

	// Check if the execution hit a fail-fast precompile (Cosmos interop detected)
	// Return the error to the caller so it can handle accordingly (e.g., fallback to standard execution)
	if execResult.Err != nil && gigautils.ShouldExecutionAbort(execResult.Err) {
		return nil, execResult.Err
	}

	if feeTokenStateDB != nil && feeTokenStateDB.err != nil {
		return nil, fmt.Errorf("finalize fee-token state: %w", feeTokenStateDB.err)
	}

	// Finalize state changes — captures surplus (fee deduction + execution balance changes)
	surplus, ferr := stateDB.Finalize()
	if ferr != nil {
		return nil, fmt.Errorf("finalize state: %w", ferr)
	}

	// Write receipt
	vmError := ""
	if execResult.Err != nil {
		vmError = execResult.Err.Error()
	}

	// Create core.Message from ethTx for WriteReceipt.
	// GasPrice must be the EIP-1559 effective gas price (min(baseFee+tip,
	// maxFee)) — that's what the chain actually charges (see line 1866)
	// and what the receipt's EffectiveGasPrice field needs to report.
	// ethTx.GasPrice() returns GasFeeCap for dynamic-fee txs, which puts
	// the wrong value on the receipt and breaks EIP-1559 clients.
	evmMsg := &core.Message{
		Nonce:     ethTx.Nonce(),
		GasLimit:  ethTx.Gas(),
		GasPrice:  effectiveGasPrice,
		GasFeeCap: ethTx.GasFeeCap(),
		GasTipCap: ethTx.GasTipCap(),
		To:        ethTx.To(),
		Value:     ethTx.Value(),
		Data:      ethTx.Data(),
		From:      sender,
	}
	receipt, rerr := app.GigaEvmKeeper.WriteReceipt(ctx, stateDB, evmMsg, uint32(ethTx.Type()), ethTx.Hash(), execResult.UsedGas, vmError)
	if rerr != nil {
		return nil, fmt.Errorf("write receipt: %w", rerr)
	}

	// Append deferred info for EndBlock processing
	bloom := ethtypes.Bloom{}
	bloom.SetBytes(receipt.LogsBloom)
	app.EvmKeeper.AppendToEvmTxDeferredInfo(ctx, bloom, ethTx.Hash(), surplus)

	// Determine result code based on VM error
	code := uint32(0)
	codespace := ""
	if execResult.Err != nil {
		code = sdkerrors.ErrEVMVMError.ABCICode()
		codespace = sdkerrors.RootCodespace
	}

	// GasWanted should be set to the transaction's gas limit to match standard executor behavior.
	// This is critical for LastResultsHash computation which uses Code, Data, GasWanted, and GasUsed.
	gasWanted, gasUsed := gigaexecutor.TransactionGas(ctx, app.GigaEvmKeeper.GetPriorityNormalizer(ctx), ethTx.Gas(), execResult.UsedGas)

	// Build Data field to match standard executor format.
	// Standard path wraps MsgEVMTransactionResponse in TxMsgData.
	// This is critical for LastResultsHash to match.
	evmResponse := &evmtypes.MsgEVMTransactionResponse{
		GasUsed:    execResult.UsedGas,
		VmError:    vmError,
		ReturnData: execResult.ReturnData,
		Hash:       ethTx.Hash().Hex(),
		Logs:       evmtypes.NewLogsFromEth(stateDB.GetAllLogs()),
	}
	evmResponseBytes, marshalErr := evmResponse.Marshal()
	if marshalErr != nil {
		return nil, fmt.Errorf("marshal evm response: %w", marshalErr)
	}

	// Wrap in TxMsgData like the standard path does
	txMsgData := &sdk.TxMsgData{
		Data: []*sdk.MsgData{
			{
				MsgType: sdk.MsgTypeURL(msg),
				Data:    evmResponseBytes,
			},
		},
	}
	txMsgDataBytes, txMarshalErr := proto.Marshal(txMsgData)
	if txMarshalErr != nil {
		return nil, fmt.Errorf("marshal tx msg data: %w", txMarshalErr)
	}

	events := ctx.EventManager().Events()
	messageEvents := sdk.Events{
		sdk.NewEvent(sdk.EventTypeMessage, sdk.NewAttribute(sdk.AttributeKeyAction, sdk.MsgTypeURL(msg))),
	}
	messageEvents = append(messageEvents, events[anteEventCount:]...)
	resultLog := (sdk.ABCIMessageLogs{sdk.NewABCIMessageLog(0, "", messageEvents)}).String()
	txEvents := append(sdk.Events{}, events[:anteEventCount]...)
	txEvents = append(txEvents, messageEvents...)
	resultEvents := sdk.MarkEventsToIndex(txEvents.ToABCIEvents(), app.IndexEvents)
	if execResult.Err != nil {
		codespace, code, resultLog = sdkerrors.ABCIInfo(sdkerrors.Wrap(sdkerrors.ErrEVMVMError, vmError), app.Trace())
	}

	return &abci.ExecTxResult{
		Code:      code,
		Data:      txMsgDataBytes,
		GasWanted: gasWanted,
		GasUsed:   gasUsed,
		Log:       resultLog,
		Events:    resultEvents,
		Codespace: codespace,
		EvmTxInfo: &abci.EvmTxInfo{
			SenderAddress: sender.Hex(),
			TxHash:        ethTx.Hash().Hex(),
			VmError:       vmError,
			Nonce:         ethTx.Nonce(),
		},
	}, nil
}

// gigaLatePrecompileHeight is the first height at which the giga executor
// hands the exchange, bridge, launchpad, fee-token and web-search precompiles
// to the ordinary execution path, as it hands the earlier custom precompiles
// at every height.
const gigaLatePrecompileHeight int64 = 26300000

// gigaCustomPrecompiles returns the custom precompile set the giga executor
// runs a block of the given height with: a transaction that reaches any
// address in the set aborts its giga execution and runs on the ordinary path.
func gigaCustomPrecompiles(height int64) map[common.Address]vm.PrecompiledContract {
	if height >= gigaLatePrecompileHeight {
		return gigaV6120FailFast
	}
	return gigaprecompiles.AllCustomPrecompilesFailFast
}

func (app *App) gigaCustomPrecompiles(ctx sdk.Context) map[common.Address]vm.PrecompiledContract {
	result := make(map[common.Address]vm.PrecompiledContract)
	for address, contract := range gigaCustomPrecompiles(ctx.BlockHeight()) {
		result[address] = contract
	}
	failFast := gigaV6120FailFast
	if app.goal2Live {
		failFast = goal2FailFastSet()
	}
	for address := range app.EvmKeeper.CustomPrecompiles(ctx) {
		if address == names.Contract {
			result[address] = gigaprecompiles.FailFastSingleton
		} else if contract, ok := failFast[address]; ok {
			result[address] = contract
		}
	}
	return result
}

// gigaCanonicalExecutionRequired routes rejected or unsupported transitions to
// the complete handler so fee callbacks and consensus error encoding agree.
type gigaCanonicalExecutionRequired struct{ error }

func (gigaCanonicalExecutionRequired) IsAbortError() bool { return true }

const gigaInfrastructureCodespace = "giga-infrastructure"

// gigaDeliverTx is the OCC-compatible deliverTx function for the giga executor.
// makeGigaDeliverTx returns an OCC-compatible deliverTx callback that captures the given
// block cache, avoiding mutable state on App for cache lifecycle management.
func (app *App) makeGigaDeliverTx(cache *gigaBlockCache) func(sdk.Context, abci.RequestDeliverTxV2, sdk.Tx, [32]byte) abci.ResponseDeliverTx {
	return func(ctx sdk.Context, req abci.RequestDeliverTxV2, tx sdk.Tx, checksum [32]byte) (resp abci.ResponseDeliverTx) {
		defer func() {
			if r := recover(); r != nil {
				// Handle panics as V2 does (matches baseapp/recovery.go middleware chain)
				if abort, isOCCAbort := r.(occ.Abort); isOCCAbort {
					resp = abci.ResponseDeliverTx{
						Codespace: sdkerrors.RootCodespace,
						Code:      sdkerrors.ErrOCCAbort.ABCICode(),
						Log:       fmt.Sprintf("occ abort occurred with dependent index %d and error: %v", abort.DependentTxIdx, abort.Err),
					}
					return
				}
				if oogErr, isOOG := r.(sdk.ErrorOutOfGas); isOOG {
					resp = abci.ResponseDeliverTx{
						Codespace: sdkerrors.RootCodespace,
						Code:      sdkerrors.ErrOutOfGas.ABCICode(),
						Log:       fmt.Sprintf("out of gas in location: %v", oogErr.Descriptor),
					}
					return
				}
				// Any store-iteration panic means giga can't handle this tx: fall back to v2.
				if err, ok := r.(error); ok && errors.Is(err, gigastore.ErrIteratorUnsupported) {
					resp = abci.ResponseDeliverTx{
						Code:      gigautils.GigaAbortCode,
						Codespace: gigautils.GigaAbortCodespace,
						Info:      gigautils.GigaAbortInfo,
						Log:       "giga executor abort: store iteration unsupported, fall back to v2",
					}
					return
				}
				// For other panics (e.g., nil deref from malformed protobuf), log and return ErrPanic
				logger.Error("panic in gigaDeliverTx", "panic", r, "stack", string(debug.Stack()))
				resp = abci.ResponseDeliverTx{
					Codespace: gigaInfrastructureCodespace,
					Code:      sdkerrors.ErrPanic.ABCICode(),
					Log:       "internal error",
				}
			}
		}()

		evmMsg := app.GetEVMMsg(tx)
		if evmMsg == nil {
			return abci.ResponseDeliverTx{Code: 1, Log: "not an EVM transaction"}
		}

		// Validate Cosmos SDK envelope (memo, timeoutHeight, signerInfos, etc.)
		// This prevents consensus divergence if a malicious proposer includes invalid envelope fields.
		if err := appante.EvmStatelessChecks(ctx, tx, cache.chainID); err != nil {
			codespace, code, log := sdkerrors.ABCIInfo(err, false)
			return abci.ResponseDeliverTx{
				Codespace: codespace,
				Code:      code,
				Log:       log,
			}
		}

		result, err := app.executeEVMTxWithGigaExecutor(ctx, evmMsg, cache)
		if err != nil {
			// Check if this is a fail-fast error (Cosmos precompile interop detected)
			if gigautils.ShouldExecutionAbort(err) {
				// Return a sentinel response so the caller can fall back to v2.
				return abci.ResponseDeliverTx{
					Code:      gigautils.GigaAbortCode,
					Codespace: gigautils.GigaAbortCodespace,
					Info:      gigautils.GigaAbortInfo,
					Log:       "giga executor abort: fall back to v2",
				}
			}

			return abci.ResponseDeliverTx{Code: 1, Codespace: gigaInfrastructureCodespace, Log: fmt.Sprintf("giga executor error: %v", err)}
		}

		return abci.ResponseDeliverTx{
			Code:      result.Code,
			Data:      result.Data,
			Log:       result.Log,
			Info:      result.Info,
			GasWanted: result.GasWanted,
			GasUsed:   result.GasUsed,
			Events:    result.Events,
			Codespace: result.Codespace,
			EvmTxInfo: result.EvmTxInfo,
		}
	}
}

func (app *App) DomainAllowance(ctx sdk.Context, chainID *big.Int) (id uint32, gas uint64, bytes uint64, active bool, known bool) {
	// The root chain follows the application's configured EVM chain ID, just
	// as ante validation does; it does not consume a virtual domain allowance.
	if chainID != nil && chainID.Cmp(app.EvmKeeper.ChainID(ctx)) == 0 {
		return 0, 0, 0, true, true
	}
	id, known = layerxchainstypes.DomainOfChainID(chainID)
	if !known {
		return 0, 0, 0, false, false
	}
	if id == 0 {
		return 0, 0, 0, true, true
	}
	domain, known := app.LayerXChainsKeeper.ResolveChainID(ctx, chainID)
	if !known {
		return id, 0, 0, false, false
	}
	return id, domain.GasAllowance, domain.ByteAllowance, domain.Status == layerxchainstypes.StatusActive, true
}

func (app *App) GetEVMMsg(tx sdk.Tx) (res *evmtypes.MsgEVMTransaction) {
	defer func() {
		if err := recover(); err != nil {
			res = nil
		}
	}()
	if tx == nil {
		return nil
	} else if emsg := evmtypes.GetEVMTransactionMessage(tx); emsg != nil && !emsg.IsAssociateTx() {
		if _, err := evmtypes.UnpackTxData(emsg.Data); err != nil {
			return nil
		}
		return emsg
	} else {
		return nil
	}
}

func (app *App) DecodeTxBytesConcurrently(ctx context.Context, txs [][]byte) ([]sdk.Tx, error) {
	typedTxs := make([]sdk.Tx, len(txs))
	eg, ctx := errgroup.WithContext(ctx)
	eg.SetLimit(app.ConcurrencyWorkers())
	for i, tx := range txs {
		i, tx := i, tx // not needed on Go 1.22+
		eg.Go(func() (err error) {
			defer func() {
				if r := recover(); r != nil {
					logger.Error("encountered panic during transaction decoding", "err", r)
					err = fmt.Errorf("panic decoding tx at index %d: %v", i, r)
				}
			}()
			// Bail early if another goroutine already failed.
			if err := ctx.Err(); err != nil {
				return err
			}
			typedTx, decodeErr := app.txDecoder(tx)
			if decodeErr != nil {
				logger.Error("error decoding transaction at index", "index", i, "error", decodeErr)
				return decodeErr
			}
			typedTxs[i] = typedTx
			return nil
		})
	}
	if err := eg.Wait(); err != nil {
		return nil, err
	}
	return typedTxs, nil
}

// finalizeDecodedEVMSlot runs EVM Preprocess for a decoded tx at idx. typedTx must be non-nil EVM.
// Panics and preprocess errors clear typedTxs[idx].
func (app *App) finalizeDecodedEVMSlot(ctx sdk.Context, idx int, typedTx sdk.Tx, typedTxs []sdk.Tx) {
	defer func() {
		if err := recover(); err != nil {
			logger.Error("encountered panic during transaction preprocessing", "err", err)
			typedTxs[idx] = nil
		}
	}()
	msg := evmtypes.MustGetEVMTransactionMessage(typedTx)
	if err := evmante.Preprocess(ctx, msg, app.EvmKeeper.ChainID(ctx), app.EvmKeeper.EthBlockTestConfig.Enabled); err != nil {
		logger.Error("error preprocessing EVM tx", "err", err)
		typedTxs[idx] = nil
	}
}

// FinalizeDecodedTransactionsConcurrently runs EVM preprocessing on typedTxs in place.
// Non-EVM entries are unchanged; failed preprocessing clears the slot (nil).
func (app *App) FinalizeDecodedTransactionsConcurrently(ctx sdk.Context, typedTxs []sdk.Tx) {
	if app.GigaExecutorEnabled {
		return
	}
	wg := sync.WaitGroup{}
	for i, typedTx := range typedTxs {
		if typedTx == nil {
			continue
		}
		isEVM, _ := evmante.IsEVMMessage(typedTx)
		if !isEVM {
			continue
		}
		wg.Add(1)
		go func(idx int, tx sdk.Tx) {
			defer wg.Done()
			app.finalizeDecodedEVMSlot(ctx, idx, tx, typedTxs)
		}(i, typedTx)
	}
	wg.Wait()
}

// DecodeTransactionsConcurrently decodes each tx and runs EVM preprocessing in one goroutine per index.
// Failed decodes, decode panics, and failed preprocessing clear the slot (nil), matching prior behavior.
func (app *App) DecodeTransactionsConcurrently(ctx sdk.Context, txs [][]byte) []sdk.Tx {
	typedTxs := make([]sdk.Tx, len(txs))
	giga := app.GigaExecutorEnabled
	wg := sync.WaitGroup{}
	for i, tx := range txs {
		wg.Add(1)
		go func(idx int, encodedTx []byte) {
			defer wg.Done()
			var typedTx sdk.Tx
			func() {
				defer func() {
					if err := recover(); err != nil {
						logger.Error("encountered panic during transaction decoding", "err", err)
						typedTx = nil
					}
				}()
				var err error
				typedTx, err = app.txDecoder(encodedTx)
				if err != nil {
					logger.Error("error decoding transaction at index", "index", idx, "error", err)
					typedTx = nil
				}
			}()
			typedTxs[idx] = typedTx
			if giga || typedTx == nil {
				return
			}
			isEVM, _ := evmante.IsEVMMessage(typedTx)
			if !isEVM {
				return
			}
			app.finalizeDecodedEVMSlot(ctx, idx, typedTx, typedTxs)
		}(i, tx)
	}
	wg.Wait()
	return typedTxs
}

func (app *App) getFinalizeBlockResponse(
	appHash []byte,
	events []abci.Event,
	txResults []*abci.ExecTxResult,
	endBlockResp abci.ResponseEndBlock,
	consensusParamUpdates *tmproto.ConsensusParams,
) abci.ResponseFinalizeBlock {
	if app.EvmKeeper.EthReplayConfig.Enabled || app.EvmKeeper.EthBlockTestConfig.Enabled {
		return abci.ResponseFinalizeBlock{}
	}
	return abci.ResponseFinalizeBlock{
		Events:    events,
		TxResults: txResults,
		ValidatorUpdates: utils.Map(endBlockResp.ValidatorUpdates, func(v abci.ValidatorUpdate) abci.ValidatorUpdate {
			return abci.ValidatorUpdate{
				PubKey: v.PubKey,
				Power:  v.Power,
			}
		}),
		ConsensusParamUpdates: cloneConsensusParams(consensusParamUpdates),
		AppHash:               appHash,
	}
}

func cloneConsensusParams(params *tmproto.ConsensusParams) *tmproto.ConsensusParams {
	if params == nil {
		return nil
	}

	cp := &tmproto.ConsensusParams{}
	if params.Block != nil {
		cp.Block = &tmproto.BlockParams{
			MaxBytes:      params.Block.MaxBytes,
			MaxGas:        params.Block.MaxGas,
			MinTxsInBlock: params.Block.MinTxsInBlock,
			MaxGasWanted:  params.Block.MaxGasWanted,
		}
	}
	if params.Evidence != nil {
		cp.Evidence = &tmproto.EvidenceParams{
			MaxAgeNumBlocks: params.Evidence.MaxAgeNumBlocks,
			MaxAgeDuration:  params.Evidence.MaxAgeDuration,
			MaxBytes:        params.Evidence.MaxBytes,
		}
	}
	if params.Validator != nil {
		cp.Validator = &tmproto.ValidatorParams{
			PubKeyTypes: append([]string(nil), params.Validator.PubKeyTypes...),
		}
	}
	if params.Version != nil {
		cp.Version = &tmproto.VersionParams{
			AppVersion: params.Version.AppVersion,
		}
	}
	if params.Synchrony != nil {
		cp.Synchrony = &tmproto.SynchronyParams{
			Precision:    cloneDuration(params.Synchrony.Precision),
			MessageDelay: cloneDuration(params.Synchrony.MessageDelay),
		}
	}
	if params.Timeout != nil {
		cp.Timeout = &tmproto.TimeoutParams{
			Propose:             cloneDuration(params.Timeout.Propose),
			ProposeDelta:        cloneDuration(params.Timeout.ProposeDelta),
			Vote:                cloneDuration(params.Timeout.Vote),
			VoteDelta:           cloneDuration(params.Timeout.VoteDelta),
			Commit:              cloneDuration(params.Timeout.Commit),
			BypassCommitTimeout: params.Timeout.BypassCommitTimeout,
		}
	}
	if params.Abci != nil {
		cp.Abci = &tmproto.ABCIParams{
			VoteExtensionsEnableHeight: params.Abci.VoteExtensionsEnableHeight,
			RecheckTx:                  params.Abci.RecheckTx,
		}
	}

	return cp
}

func cloneDuration(duration *time.Duration) *time.Duration {
	if duration == nil {
		return nil
	}
	cloned := *duration
	return &cloned
}

// LoadHeight loads a particular height
func (app *App) LoadHeight(height int64) error {
	return app.LoadVersionWithoutInit(height)
}

// ModuleAccountAddrs returns all the app's module account addresses.
func (app *App) ModuleAccountAddrs() map[string]bool {
	modAccAddrs := make(map[string]bool)
	for acc := range maccPerms {
		modAccAddrs[authtypes.NewModuleAddress(acc).String()] = true
	}

	return modAccAddrs
}

// LegacyAmino returns SimApp's amino codec.
//
// NOTE: This is solely to be used for testing purposes as it may be desirable
// for modules to register their own custom testing types.
func (app *App) LegacyAmino() *codec.LegacyAmino {
	return app.cdc
}

func (app *App) GetValidators() []abci.ValidatorUpdate {
	// AUTOBAHN: After InitChain but before the first Commit, the committed
	// store is empty — staking params don't exist, so reading from committed
	// store panics in MaxValidators. Use DeliverContext when available at
	// height 0, since it has the uncommitted staking state from InitChain.
	// CometBFT consensus never hits this because its handshaker commits
	// after InitChain before any block processing begins.
	if app.LastBlockHeight() == 0 {
		if dctx := app.DeliverContext(); dctx != nil {
			return app.StakingKeeper.GetBondedValidators(*dctx)
		}
	}
	ctx := app.NewUncachedContext(false, tmproto.Header{Height: max(app.LastBlockHeight(), 1)})
	return app.StakingKeeper.GetBondedValidators(ctx)
}

// AppCodec returns an app codec.
//
// NOTE: This is solely to be used for testing purposes as it may be desirable
// for modules to register their own custom testing types.
func (app *App) AppCodec() codec.Codec {
	return app.appCodec
}

// InterfaceRegistry returns an InterfaceRegistry
func (app *App) InterfaceRegistry() types.InterfaceRegistry {
	return app.interfaceRegistry
}

// GetKey returns the KVStoreKey for the provided store key.
//
// NOTE: This is solely to be used for testing purposes.
func (app *App) GetKey(storeKey string) *sdk.KVStoreKey {
	return app.keys[storeKey]
}

// GetTKey returns the TransientStoreKey for the provided store key.
//
// NOTE: This is solely to be used for testing purposes.
func (app *App) GetTKey(storeKey string) *sdk.TransientStoreKey {
	return app.tkeys[storeKey]
}

// GetMemKey returns the MemStoreKey for the provided mem key.
//
// NOTE: This is solely used for testing purposes.
func (app *App) GetMemKey(storeKey string) *sdk.MemoryStoreKey {
	return app.memKeys[storeKey]
}

// GetSubspace returns a param subspace for a given module name.
//
// NOTE: This is solely to be used for testing purposes.
func (app *App) GetSubspace(moduleName string) paramstypes.Subspace {
	subspace, _ := app.ParamsKeeper.GetSubspace(moduleName)
	return subspace
}

// RegisterAPIRoutes registers all application module routes with the provided
// API server.
func (app *App) RegisterAPIRoutes(apiSvr *api.Server, apiConfig config.APIConfig) {
	clientCtx := apiSvr.ClientCtx
	rpc.RegisterRoutes(clientCtx, apiSvr.Router)
	// Register legacy tx routes.
	authrest.RegisterTxRoutes(clientCtx, apiSvr.Router)
	// Register new tx routes from grpc-gateway.
	authtx.RegisterGRPCGatewayRoutes(clientCtx, apiSvr.GRPCGatewayRouter)
	// Register new tendermint queries routes from grpc-gateway.
	tmservice.RegisterGRPCGatewayRoutes(clientCtx, apiSvr.GRPCGatewayRouter)

	// Register legacy and grpc-gateway routes for all modules.
	ModuleBasics.RegisterRESTRoutes(clientCtx, apiSvr.Router)
	ModuleBasics.RegisterGRPCGatewayRoutes(clientCtx, apiSvr.GRPCGatewayRouter)

	// register swagger API from root so that other applications can override easily
	if apiConfig.Swagger {
		RegisterSwaggerAPI(apiSvr.Router)
	}

}

// PendingCtxHeight is the RPC context height that reads the sequencer's open block.
const PendingCtxHeight int64 = evmrpc.LatestCtxHeight - 1

// ErrPendingServedBySequencer refuses a pending read on a node without an open block executor.
var ErrPendingServedBySequencer = errors.New("pending served by sequencer")

// OpenBlock is the read surface of the sequencer executor over its open block L_open.
type OpenBlock interface {
	// Snapshot returns a read-only point-in-time view of L_open taken under the executor lock.
	Snapshot() (sdk.Context, error)
}

// SetOpenBlock switches the app to sequencer mode reading L_open from ob. It is called once
// before the node serves ante or RPC reads.
func (app *App) SetOpenBlock(ob OpenBlock) {
	app.openBlock = ob
}

type sealedFinalizeBlock struct {
	Height   int64
	Txs      [][]byte
	Results  []*abci.ExecTxResult
	Events   []abci.Event
	EndBlock abci.ResponseEndBlock
	ctx      sdk.Context
}

func (app *App) sealedBlockForFinalize() (*sealedFinalizeBlock, error) {
	if app.sequencerSource == nil {
		return nil, nil
	}
	source := reflect.ValueOf(app.sequencerSource)
	if source.Kind() == reflect.Ptr && source.IsNil() {
		return nil, errors.New("nil installed sequencer source")
	}
	getSealed := source.MethodByName("Sealed")
	if !getSealed.IsValid() {
		return nil, nil
	}
	if getSealed.Type().NumIn() != 0 || getSealed.Type().NumOut() != 1 {
		return nil, errors.New("invalid sequencer Sealed method")
	}
	layer := getSealed.Call(nil)[0]
	if layer.Kind() != reflect.Ptr || layer.Type().Elem().Kind() != reflect.Struct {
		return nil, errors.New("invalid sequencer sealed layer type")
	}
	if layer.IsNil() {
		return nil, nil
	}
	contextLayer, ok := layer.Interface().(interface{ Context() sdk.Context })
	if !ok {
		return nil, errors.New("sequencer sealed layer has no context")
	}
	sealed := &sealedFinalizeBlock{ctx: contextLayer.Context()}
	target := reflect.ValueOf(sealed).Elem()
	for _, name := range []string{"Height", "Txs", "Results", "Events", "EndBlock"} {
		field := layer.Elem().FieldByName(name)
		dest := target.FieldByName(name)
		if !field.IsValid() || !field.CanInterface() || !field.Type().AssignableTo(dest.Type()) {
			return nil, fmt.Errorf("invalid sequencer sealed layer field %s", name)
		}
		dest.Set(field)
	}
	return sealed, nil
}

func (app *App) StoreVotes(ctx sdk.Context, height int64, votes []abci.VoteInfo) error {
	return app.SequencerKeeper.StoreVotes(ctx, height, votes)
}

func (app *App) SetSequencerSource(src tmtypes.SequencerSource) {
	app.sequencerSource = src
}

func (app *App) SequencerSource() tmtypes.SequencerSource {
	return app.sequencerSource
}

func (app *App) SetSequencerRPC(opt evmrpc.SequencerOption, rcpt evmrpc.SequencerReceiptOption) {
	if rcpt.ForwardURL != nil && rcpt.Keeper == nil {
		rcpt.Keeper = &app.SequencerKeeper
	}
	app.sequencerRPC = opt
	app.sequencerReceipt = rcpt
}

func (app *App) SetCommitListener(fn func(height int64, appHash []byte) error) {
	app.commitListener = fn
}

func (app *App) LastBlockID() tmproto.BlockID {
	app.lastBlockIDMutex.RLock()
	defer app.lastBlockIDMutex.RUnlock()
	id := app.committedBlockID
	if app.committingBlockHeight > 0 && app.committingBlockHeight == app.LastBlockHeight() {
		id = app.committingBlockID
	}
	id.Hash = append([]byte(nil), id.Hash...)
	id.PartSetHeader.Hash = append([]byte(nil), id.PartSetHeader.Hash...)
	return id
}

// LatestCtx is the ante read context. In sequencer mode it is a branch of L_open while a block
// is open, so reads see every receipted transaction; otherwise it is the check context.
// Send admission checks for an open block before comparing nonces.
func (app *App) LatestCtx() sdk.Context {
	if app.openBlock != nil {
		if ctx, err := app.openBlock.Snapshot(); err == nil {
			return isolatedRead(ctx)
		}
	}
	return app.GetCheckCtx()
}

// PendingSnapshot returns a read-only snapshot of L_open after the last receipted transaction.
// The branch is taken under the executor lock, which is released before the caller reads, so
// Accept never waits on a pending read; writes to the snapshot never reach L_open.
func (app *App) PendingSnapshot() (sdk.Context, error) {
	if app.openBlock == nil {
		return sdk.Context{}, ErrPendingServedBySequencer
	}
	ctx, err := app.openBlock.Snapshot()
	if err != nil {
		return sdk.Context{}, err
	}
	return isolatedRead(ctx).WithIsEVM(true).WithTraceMode(true).WithIsCheckTx(false).WithClosestUpgradeName(LatestUpgrade), nil
}

type rpcPendingSnapshot struct {
	app    *App
	source evmrpc.PendingSnapshot
}

func (app *App) RPCPendingSnapshot() (evmrpc.PendingSnapshot, error) {
	if app.openBlock == nil {
		return nil, ErrPendingServedBySequencer
	}
	source, ok := app.openBlock.(evmrpc.PendingSnapshot)
	if !ok {
		return nil, errors.New("sequencer open block does not provide pending transactions")
	}
	return rpcPendingSnapshot{app: app, source: source}, nil
}

var _ evmrpc.PendingBaseFee = rpcPendingSnapshot{}

func (s rpcPendingSnapshot) BaseFeePerGas() (sdk.Dec, error) {
	if source, ok := s.source.(evmrpc.PendingBaseFee); ok {
		return source.BaseFeePerGas()
	}
	ctx, err := s.app.PendingSnapshot()
	if err != nil {
		return sdk.Dec{}, err
	}
	return s.app.EvmKeeper.GetNextBaseFeePerGas(ctx), nil
}

func (s rpcPendingSnapshot) Snapshot() (sdk.Context, error) {
	return s.app.PendingSnapshot()
}

func (s rpcPendingSnapshot) PendingTx(hash [32]byte) (evmrpc.PendingTx, bool) {
	return s.source.PendingTx(hash)
}

// isolatedRead gives a branch of L_open its own gas meter and event managers so concurrent
// reads never share mutable state with Accept.
func isolatedRead(ctx sdk.Context) sdk.Context {
	return ctx.
		WithGasMeter(sdk.NewInfiniteGasMeter(1, 1)).
		WithEventManager(sdk.NewEventManager()).
		WithEvmEventManager(sdk.NewEVMEventManager())
}

// lxpModuleReservedCount is LXP_MODULE_RESERVED_COUNT of include/layerx/lxp_module.h.
const lxpModuleReservedCount uint16 = 11

// EVMReceiptModuleID is the module_id of a sequencer EVM receipt: the next free id after the
// kernel module set, so no kernel module id is reused.
const EVMReceiptModuleID = lxpModuleReservedCount + 1

// Sequenced reports whether height has reached the keeper's persisted activation
// height; reconstructing the application does not reset the sequencing boundary.
func (app *App) Sequenced(ctx sdk.Context, height int64) bool {
	sequenced, err := app.SequencerKeeper.Sequenced(ctx, height)
	if err != nil {
		panic(err)
	}
	return sequenced
}

// sequenceBatchDomain prefixes the tx 0 encoding of MsgSequenceBatch.
const sequenceBatchDomain = seqtypes.SequenceBatchDomain

// sequenceBatchTxLength is the domain, three u64 fields, four 32-byte fields and the signature.
const sequenceBatchTxLength = seqtypes.SequenceBatchTxLength

// EncodeSequenceBatch encodes m as tx 0 of a sequenced block.
func EncodeSequenceBatch(m seqtypes.MsgSequenceBatch) ([]byte, error) {
	return seqtypes.EncodeSequenceBatchTx(m)
}

// DecodeSequenceBatch decodes tx 0 of a sequenced block and checks its field shape.
func DecodeSequenceBatch(tx []byte) (seqtypes.MsgSequenceBatch, error) {
	return seqtypes.DecodeSequenceBatchTx(tx)
}

// SequencedTxRoot is sha256 over the activity ids of txs in order: keccak256 of the signed EVM
// transaction, else sha256 of the tx bytes.
func (app *App) SequencedTxRoot(txs [][]byte, typedTxs []sdk.Tx) [32]byte {
	return seqtypes.TxRoot(app.sequencedActivityIDs(txs, typedTxs))
}

func (app *App) sequencedActivityIDs(txs [][]byte, typedTxs []sdk.Tx) [][32]byte {
	ids := make([][32]byte, len(txs))
	for i, tx := range txs {
		id := sha256.Sum256(tx)
		if msg := app.GetEVMMsg(typedTxs[i]); msg != nil {
			if etx, _ := msg.AsTransaction(); etx != nil {
				id = [32]byte(etx.Hash())
			}
		}
		ids[i] = id
	}
	return ids
}

func (app *App) RPCContextProvider(i int64) sdk.Context {
	if i == PendingCtxHeight {
		deadline := time.Now().Add(evmrpc.PendingOpenWait)
		ctx, err := app.PendingSnapshot()
		for errors.Is(err, evmrpc.ErrLayerNotOpen) && time.Now().Before(deadline) {
			time.Sleep(time.Millisecond)
			ctx, err = app.PendingSnapshot()
		}
		if err != nil {
			panic(err)
		}
		return ctx
	}
	if i == evmrpc.LatestCtxHeight {
		ctx := app.GetCheckCtx()
		// Populate ConsensusParams on the RPC ctx. Neither GetCheckCtx nor
		// CreateQueryContext sets it (only the tx-execution path does, via
		// getContextForTx), so without this, ctx.ConsensusParams() returns
		// nil from any RPC handler. rpc/block.go's gasLimit and
		// rpc/info.go's gas-used-ratio rely on it.
		ctx = ctx.WithConsensusParams(app.GetConsensusParams(ctx))
		return ctx.WithIsEVM(true).WithTraceMode(true).WithIsCheckTx(false).WithClosestUpgradeName(LatestUpgrade)
	}
	ctx, err := app.CreateQueryContext(i, false)
	if err != nil {
		panic(err)
	}
	ctx = ctx.WithConsensusParams(app.GetConsensusParams(ctx))
	closestUpgrade, upgradeHeight := app.UpgradeKeeper.GetClosestUpgrade(app.GetCheckCtx(), i)
	if closestUpgrade == "" && upgradeHeight == 0 {
		closestUpgrade = LatestUpgrade
	}
	ctx = ctx.WithClosestUpgradeName(closestUpgrade)
	return ctx.WithIsEVM(true).WithTraceMode(true).WithIsCheckTx(false)
}

// SnapshotAwareRPCContextProvider builds SDK contexts from in-memory memiavl
// snapshots; falls back to RPCContextProvider on miss or unsupported backend.
func (app *App) SnapshotAwareRPCContextProvider() evmrpc.TraceContextProvider {
	store := app.EvmKeeper.TraceSnapshotStore()
	if store == nil {
		return evmrpc.TraceContextProvider(func(i int64) (sdk.Context, func()) {
			return app.RPCContextProvider(i), func() {}
		})
	}
	rs, ok := app.CommitMultiStore().(*storev2_rootmulti.Store)
	if !ok {
		return evmrpc.TraceContextProvider(func(i int64) (sdk.Context, func()) {
			return app.RPCContextProvider(i), func() {}
		})
	}
	return evmrpc.TraceContextProvider(func(i int64) (sdk.Context, func()) {
		if i <= 0 {
			return app.RPCContextProvider(i), func() {}
		}
		snap, release := store.Lease(i)
		if snap == nil {
			return app.RPCContextProvider(i), func() {}
		}
		cms, err := rs.CacheMultiStoreFromCommitter(snap)
		if err != nil {
			release()
			return app.RPCContextProvider(i), func() {}
		}
		checkCtx := app.GetCheckCtx()
		closestUpgrade, upgradeHeight := app.UpgradeKeeper.GetClosestUpgrade(checkCtx, i)
		if closestUpgrade == "" && upgradeHeight == 0 {
			closestUpgrade = LatestUpgrade
		}
		ctx := sdk.NewContext(cms, checkCtx.BlockHeader(), true).
			WithMinGasPrices(checkCtx.MinGasPrices()).
			WithBlockHeight(i).
			WithClosestUpgradeName(closestUpgrade).
			WithIsEVM(true).WithTraceMode(true).WithIsCheckTx(false)
		ctx = ctx.WithConsensusParams(app.GetConsensusParams(ctx))
		return ctx, release
	})
}

// RegisterLocalServices installs the local query services and the RPC options
// supplied by the sequencer before either EVM server starts.
func (app *App) RegisterLocalServices(node client.LocalClient, txConfig client.TxConfig) {
	authtx.RegisterTxService(app.GRPCQueryRouter(), node, txConfig, app.Simulate, app.interfaceRegistry)
	tmservice.RegisterTendermintService(app.GRPCQueryRouter(), node, app.interfaceRegistry)
	txConfigProvider := func(height int64) client.TxConfig {
		if app.ChainID != "pacific-1" {
			return app.encodingConfig.TxConfig
		}
		// use current for post v6.0.6 heights
		if height >= v606UpgradeHeight {
			return app.encodingConfig.TxConfig
		}
		return app.legacyEncodingConfig.TxConfig
	}

	rpcCtxProvider := app.RPCContextProvider
	traceCtxProvider := app.SnapshotAwareRPCContextProvider()
	var options []evmrpc.ServerOption
	program, decodeErr := hex.DecodeString(strings.TrimPrefix(app.evmRPCConfig.PxInferenceProgram, "0x"))
	if decodeErr == nil && len(program) == 32 && [32]byte(program) != ([32]byte{}) &&
		common.IsHexAddress(app.evmRPCConfig.PxInferenceReader) && common.HexToAddress(app.evmRPCConfig.PxInferenceReader) != (common.Address{}) {
		options = append(options, evmrpc.WithPxInferenceProgram([32]byte(program), common.HexToAddress(app.evmRPCConfig.PxInferenceReader)))
	}
	if app.sequencerRPC != (evmrpc.SequencerOption{}) {
		options = append(options, app.sequencerRPC)
	}
	if app.openBlock != nil {
		source, err := app.RPCPendingSnapshot()
		if err != nil {
			panic(err)
		}
		pending, err := evmrpc.NewPendingOption(source)
		if err != nil {
			panic(err)
		}
		options = append(options, pending)
	}
	if app.sequencerReceipt.ForwardURL != nil {
		forward, err := evmrpc.NewSequencerForwardOption(app.sequencerReceipt.ForwardURL.String())
		if err != nil {
			panic(err)
		}
		options = append(options, forward)
	}
	httpOptions := append([]evmrpc.ServerOption{traceCtxProvider, app.sequencerReceipt}, options...)
	var evmHTTPServer, evmWSServer evmrpc.EVMServer
	if app.evmRPCConfig.HTTPEnabled {
		httpServer, err := evmrpc.NewEVMHTTPServer(app.evmRPCConfig, node, &app.EvmKeeper, app.BeginBlockKeepers, app.BaseApp, app.TracerAnteHandler, app.RPCContextProvider, txConfigProvider, DefaultNodeHome, app.GetStateStore(), httpOptions...)
		if err != nil {
			panic(err)
		}
		evmHTTPServer = httpServer
	}

	if app.evmRPCConfig.WSEnabled {
		headNotifier := app.BlockHeaderNotifier()
		wsOptions := append([]evmrpc.ServerOption{app.sequencerReceipt}, options...)
		wsServer, err := evmrpc.NewEVMWebSocketServer(app.evmRPCConfig, node, &app.EvmKeeper, app.BeginBlockKeepers, app.BaseApp, app.TracerAnteHandler, rpcCtxProvider, txConfigProvider, DefaultNodeHome, app.GetStateStore(), headNotifier, wsOptions...)
		if err != nil {
			panic(err)
		}
		evmWSServer = wsServer
	}
	app.serveEVMServers(evmHTTPServer, evmWSServer)

	if app.adminConfig.Enabled {
		srv, err := admin.StartServer(app.adminConfig.Address)
		if err != nil {
			panic(fmt.Sprintf("failed to start admin server: %s", err))
		}
		app.adminServer = srv
	} else {
		logger.Debug("Admin gRPC server is disabled")
	}
}

// RegisterSwaggerAPI registers swagger route with API Server
func RegisterSwaggerAPI(rtr *mux.Router) {
	statikFS, err := fs.NewWithNamespace("swagger")
	if err != nil {
		panic(err)
	}

	staticServer := http.FileServer(statikFS)
	rtr.PathPrefix("/swagger/").Handler(http.StripPrefix("/swagger/", staticServer))
}

// checkTotalBlockGas checks that the block gas limit is not exceeded by our best estimate of
// the total gas by the txs in the block. The gas of a tx is either the gas estimate if it's an EVM tx,
// or the gas wanted if it's a Cosmos tx. typedTxs must align with proposal order (nil = decode failure).
func (app *App) checkTotalBlockGas(ctx sdk.Context, typedTxs []sdk.Tx) (_result bool) {
	defer func() {
		if r := recover(); r != nil {
			logger.Error("panic recovered in checkTotalBlockGas", "panic", r)
			_result = false
		}
	}()

	var totalGas, totalGasWanted uint64
	for _, decodedTx := range typedTxs {
		if decodedTx == nil {
			return false
		}

		isEVM, evmErr := evmante.IsEVMMessage(decodedTx)

		// MsgEVMTransaction cannot be gasless under IsTxGasless (only oracle vote / MsgAssociate).
		// Skip keeper-backed IsTxGasless for valid single-message EVM txs; still run it when the tx
		// is not EVM or EVM classification failed (e.g. multi-msg with an EVM message).
		skipGaslessCheck := evmErr == nil && isEVM
		if !skipGaslessCheck && app.couldBeGaslessTransaction(decodedTx) {
			isGasless, err := antedecorators.IsTxGasless(decodedTx, ctx, app.OracleKeeper, &app.EvmKeeper, app.PricefeedKeeper)
			if err != nil {
				if strings.Contains(err.Error(), "panic in IsTxGasless") {
					// Unexpected panic: reject the entire proposal.
					logger.Error("malicious transaction detected in gasless check", "err", err)
					return false
				}
				// Business-logic errors (e.g. duplicate votes): keep going, tx is treated as non-gasless.
				logger.Info("transaction failed gasless check but not malicious", "err", err)
			}
			if isGasless {
				continue
			}
		}

		// EVM classification failed (e.g. multi-msg containing an EVM message); such a tx won't be
		// processed and so contributes no gas to the block.
		if evmErr != nil {
			continue
		}

		var gasWanted uint64
		if isEVM {
			msg := evmtypes.MustGetEVMTransactionMessage(decodedTx)
			if msg.IsAssociateTx() {
				continue
			}
			etx, _ := msg.AsTransaction()
			gasWanted = etx.Gas()
		} else {
			feeTx, ok := decodedTx.(sdk.FeeTx)
			if !ok {
				// Non-fee tx won't be processed and thus won't consume gas. Skipping.
				continue
			}
			gasWanted = feeTx.GetGas()
		}

		// Overflow guards: gasWanted must fit in int64, and adding it to either accumulator
		// must not wrap uint64.
		if int64(gasWanted) < 0 || //nolint:gosec
			totalGasWanted > math.MaxUint64-gasWanted ||
			totalGas > math.MaxUint64-gasWanted {
			return false
		}

		totalGasWanted += gasWanted

		// Prefer the gas estimate when it's a valid EVM estimate (>= MinGasEVMTx) and not
		// inflated above gasWanted; otherwise charge full gasWanted.
		if est := decodedTx.GetGasEstimate(); est >= MinGasEVMTx && est <= gasWanted {
			totalGas += est
		} else {
			totalGas += gasWanted
		}

		blockParams := ctx.ConsensusParams().Block
		maxGasWanted := uint64(blockParams.MaxGasWanted) //nolint:gosec
		maxGas := uint64(blockParams.MaxGas)             //nolint:gosec
		if (blockParams.MaxGasWanted > 0 && totalGasWanted > maxGasWanted) || totalGas > maxGas {
			return false
		}
	}

	appMetrics.blockGasWanted.Record(ctx.Context(), int64(totalGasWanted)) //nolint:gosec
	if cp := ctx.ConsensusParams(); cp != nil && cp.Block != nil && cp.Block.MaxGasWanted > 0 {
		appMetrics.blockGasWantedRatio.Record(ctx.Context(), float64(totalGasWanted)/float64(cp.Block.MaxGasWanted))
	}
	return true
}

// isExpectedGaslessMetricsError reports whether err is the well-known oracle
// duplicate-vote error that we deliberately tolerate when collecting
// gasless-tx metrics. errors.Is handles properly-wrapped chains; the substring
// fallback covers chains that lost sentinel identity via %s/%v wrapping.
func isExpectedGaslessMetricsError(err error) bool {
	if err == nil {
		return false
	}
	if errors.Is(err, oracletypes.ErrAggregateVoteExist) || errors.Is(err, pricefeedtypes.ErrRateLimited) {
		return true
	}
	if name, ok := pricefeedtypes.LXPName(err); ok && name == "LXP_PRICEFEED_RATE_LIMITED" {
		return true
	}
	return strings.Contains(err.Error(), oracletypes.ErrAggregateVoteExist.Error()) ||
		strings.Contains(err.Error(), pricefeedtypes.ErrRateLimited.Error())
}

// couldBeGaslessTransaction is a fast heuristic that returns true when tx
// might be gasless and a full IsTxGasless keeper check is therefore worth
// running. It MUST be a conservative over-approximation: returning false for
// a tx that is actually gasless would cause its gas to be counted against
// the block limit, producing incorrect gas accounting (and in the worst case
// rejecting an otherwise-valid block).
func (app *App) couldBeGaslessTransaction(tx sdk.Tx) bool {
	if tx == nil {
		return false
	}
	for _, msg := range tx.GetMsgs() {
		switch msg.(type) {
		case *evmtypes.MsgAssociate, *oracletypes.MsgAggregateExchangeRateVote, *pricefeedtypes.MsgSubmitPrices:
			return true
		}
	}
	return false
}

func (app *App) GetTxConfig() client.TxConfig {
	return app.encodingConfig.TxConfig
}

func (app *App) GetLegacyTxConfig() client.TxConfig {
	return app.legacyEncodingConfig.TxConfig
}

// GetMaccPerms returns a copy of the module account permissions
func GetMaccPerms() map[string][]string {
	dupMaccPerms := make(map[string][]string)
	for k, v := range maccPerms {
		dupMaccPerms[k] = v
	}
	return dupMaccPerms
}

// initParamsKeeper init params keeper and its subspaces
func initParamsKeeper(appCodec codec.BinaryCodec, legacyAmino *codec.LegacyAmino, key, tkey sdk.StoreKey) paramskeeper.Keeper {
	paramsKeeper := paramskeeper.NewKeeper(appCodec, legacyAmino, key, tkey)

	paramsKeeper.Subspace(authtypes.ModuleName)
	paramsKeeper.Subspace(banktypes.ModuleName)
	paramsKeeper.Subspace(stakingtypes.ModuleName)
	paramsKeeper.Subspace(minttypes.ModuleName)
	paramsKeeper.Subspace(distrtypes.ModuleName)
	paramsKeeper.Subspace(slashingtypes.ModuleName)
	paramsKeeper.Subspace(govtypes.ModuleName).WithKeyTable(govtypes.ParamKeyTable())
	paramsKeeper.Subspace(ibctransfertypes.ModuleName)
	paramsKeeper.Subspace(ibchost.ModuleName)
	paramsKeeper.Subspace(oracletypes.ModuleName)
	paramsKeeper.Subspace(wasm.ModuleName)
	paramsKeeper.Subspace(evmtypes.ModuleName)
	paramsKeeper.Subspace(epochmoduletypes.ModuleName)
	paramsKeeper.Subspace(tokenfactorytypes.ModuleName)
	paramsKeeper.Subspace(seqtypes.ModuleName).WithKeyTable(seqkeeper.ParamKeyTable())
	// this line is used by starport scaffolding # stargate/app/paramSubspace

	return paramsKeeper
}

// SimulationManager implements the SimulationApp interface
func (app *App) SimulationManager() *module.SimulationManager {
	return app.sm
}

func (app *App) BlacklistedAccAddrs() map[string]bool {
	blacklistedAddrs := make(map[string]bool)
	for acc := range maccPerms {
		blacklistedAddrs[authtypes.NewModuleAddress(acc).String()] = !allowedReceivingModAcc[acc]
	}

	return blacklistedAddrs
}

type chainsPrecompileBankKeeper struct {
	putils.BankKeeper
	chains *layerxchainskeeper.Keeper
}

func (k *chainsPrecompileBankKeeper) LayerXChainsK() *layerxchainskeeper.Keeper { return k.chains }

func (pk *PrecompileKeepers) LayerXChainsK() *layerxchainskeeper.Keeper {
	wired, ok := pk.BankKeeper.(interface {
		LayerXChainsK() *layerxchainskeeper.Keeper
	})
	if !ok {
		return nil
	}
	return wired.LayerXChainsK()
}

func (app *App) GetPrecompileKeepers() putils.Keepers {
	keepers := NewPrecompileKeepers(app)
	keepers.BankKeeper = &chainsPrecompileBankKeeper{BankKeeper: keepers.BankKeeper, chains: app.LayerXChainsKeeper}
	return keepers
}

// v6120Contracts builds the contracts the v6.12.0 set adds or switches: the
// perpetuals contract and the v6.9 exchange at 0x1015, the second-generation
// and the v6.10 launchpad at 0x1017, the price feed at 0x1020 and the spot
// set at 0x1021-0x1025, the new contract first.
func (app *App) v6120Contracts() (map[common.Address][2]vm.PrecompiledContract, error) {
	keepers := app.GetPrecompileKeepers()
	perps, err := perpsprecompile.NewPrecompile(keepers)
	if err != nil {
		return nil, err
	}
	app.perpsV2, err = perpsprecompile.NewV2(keepers, perps)
	if err != nil {
		return nil, err
	}
	exchange, err := layerxexchangeprecompile.NewPrecompile(keepers)
	if err != nil {
		return nil, err
	}
	g2, err := launchpadprecompile.NewPrecompile(keepers)
	if err != nil {
		return nil, err
	}
	legacyLaunchpad := launchpadv610keeper.NewKeeper(app.keys[launchpadtypes.StoreKey], app.BankKeeper,
		tokenfactorykeeper.NewMsgServerImpl(app.TokenFactoryKeeper), &app.EvmKeeper)
	g1, err := launchpadv610precompile.NewPrecompileWithKeeper(legacyLaunchpad, keepers.EVMK())
	if err != nil {
		return nil, err
	}
	priceFeed, err := pricefeedprecompile.NewPrecompile(keepers)
	if err != nil {
		return nil, err
	}
	app.goal2Math, err = pmmmath.NewPrecompile()
	if err != nil {
		return nil, err
	}
	app.goal2Pricefeed, err = pricefeedprecompile.NewPrecompileV2(keepers)
	if err != nil {
		return nil, err
	}
	spot, err := spotprecompile.NewServedSet(keepers)
	if err != nil {
		return nil, err
	}
	next := map[common.Address][2]vm.PrecompiledContract{
		common.HexToAddress(layerxexchangetypes.ExchangeAddress): {perps, exchange},
		common.HexToAddress(launchpadtypes.LaunchpadAddress):     {g2, g1},
		common.HexToAddress(gigaV6120PricefeedAddress):           {priceFeed},
	}
	for addr, contract := range spot {
		next[addr] = [2]vm.PrecompiledContract{contract}
	}
	return next, nil
}

// test-only
func (app *App) SetTxDecoder(txDecoder sdk.TxDecoder) {
	app.txDecoder = txDecoder
}

func (app *App) inplacetestnetInitializer(pk cryptotypes.PubKey) error {
	app.forkInitializer = func(ctx sdk.Context) {
		val, _ := stakingtypes.NewValidator(
			sdk.ValAddress(pk.Address()), pk, stakingtypes.NewDescription("test", "test", "test", "test", "test"))
		app.StakingKeeper.SetValidator(ctx, val)
		_ = app.StakingKeeper.SetValidatorByConsAddr(ctx, val)
		app.StakingKeeper.SetValidatorByPowerIndex(ctx, val)
		_ = app.SlashingKeeper.AddPubkey(ctx, pk)
		app.SlashingKeeper.SetValidatorSigningInfo(
			ctx,
			sdk.ConsAddress(pk.Address()),
			slashingtypes.NewValidatorSigningInfo(
				sdk.ConsAddress(pk.Address()), 0, 0, time.Unix(0, 0), false, 0,
			),
		)
	}
	return nil
}

// gigaValidationResult holds the result of EVM transaction validation.
type gigaValidationResult struct {
	err          *abci.ExecTxResult // nil if validation passed
	bumpNonce    bool               // true if tx nonce matches expected nonce
	currentNonce uint64             // the expected nonce at time of validation
	baseFee      *big.Int           // the base fee used for validation
	// feeTokenCharge is the payer's fee denom and the governed rate its gas is
	// charged at, or nil when the gas is charged in the network coin.
	feeTokenCharge *evmstate.FeeTokenCharge
}

// validateGigaEVMTx validates an EVM tx for fee, nonce, and stateless checks.
// Note: Cosmos envelope checks (chain ID, intrinsic gas, etc.) are done earlier via EvmStatelessChecks.
//
// This function handles checks from V2's EVMFeeCheckDecorator + go-ethereum's StatelessChecks:
//  1. Fee cap checks
//  2. Nonce validity (including overflow guard)
//  3. Sender EOA check (unless delegated via EIP-7702)
//  4. Gas fee/tip cap bit length checks
//  5. Tip <= fee cap check
//  6. Set-code tx validation
//  7. Balance check
func (app *App) validateGigaEVMTx(
	ctx sdk.Context,
	ethTx *ethtypes.Transaction,
	sender common.Address,
	paxAddr sdk.AccAddress,
	isAssociated bool,
) gigaValidationResult {
	baseFee := app.GigaEvmKeeper.GetBaseFee(ctx)
	if baseFee == nil {
		baseFee = new(big.Int)
	}

	// Check nonce validity - determines if we bump nonce on fee/balance failures
	currentNonce := app.GigaEvmKeeper.GetNonce(ctx, sender)
	txNonce := ethTx.Nonce()
	bumpNonce := txNonce == currentNonce

	// Fee cap below base fee
	if ethTx.GasFeeCap().Cmp(baseFee) < 0 {
		return gigaValidationResult{
			err: &abci.ExecTxResult{
				Code: sdkerrors.ErrInsufficientFee.ABCICode(),
				Log:  "max fee per gas less than block base fee",
			},
			bumpNonce:    bumpNonce,
			currentNonce: currentNonce,
			baseFee:      baseFee,
		}
	}

	// Fee cap below minimum fee
	minimumFee := app.GigaEvmKeeper.GetMinimumFeePerGas(ctx).TruncateInt().BigInt()
	if ethTx.GasFeeCap().Cmp(minimumFee) < 0 {
		return gigaValidationResult{
			err: &abci.ExecTxResult{
				Code: sdkerrors.ErrInsufficientFee.ABCICode(),
				Log:  "max fee per gas less than minimum fee",
			},
			bumpNonce:    bumpNonce,
			currentNonce: currentNonce,
			baseFee:      baseFee,
		}
	}

	// Fee-token charge (matches V2's EVMFeeCheckDecorator): with the fee-token
	// switch on and the payer preferring a fee denom, the gas is priced in that
	// denom at the governed rate and an unusable rate refuses the transaction.
	feeTokenCharge, err := app.EvmKeeper.GetFeeTokenCharge(ctx.WithGasMeter(sdk.NewInfiniteGasMeterWithMultiplier(ctx)), sender)
	if err != nil {
		return refuseGigaEVMTx(err, bumpNonce, currentNonce, baseFee)
	}
	if feeTokenCharge != nil {
		effectiveGasPrice := new(big.Int).Add(new(big.Int).Set(ethTx.GasTipCap()), baseFee)
		if effectiveGasPrice.Cmp(ethTx.GasFeeCap()) > 0 {
			effectiveGasPrice.Set(ethTx.GasFeeCap())
		}
		fee := new(big.Int).Mul(new(big.Int).SetUint64(ethTx.Gas()), effectiveGasPrice)
		if fee.Sign() < 0 || fee.BitLen() > 256 {
			return refuseGigaEVMTx(evmkeeper.ErrFeeTokenOverflow, bumpNonce, currentNonce, baseFee)
		}
		converted, err := evmkeeper.ConvertFeeToDenom(sdk.NewIntFromBigInt(fee), feeTokenCharge.Rate, true)
		if err != nil {
			return refuseGigaEVMTx(err, bumpNonce, currentNonce, baseFee)
		}
		if app.gigaSpendableFeeDenom(ctx, paxAddr, feeTokenCharge.Denom).LT(converted) {
			return refuseGigaEVMTx(sdkerrors.Wrapf(sdkerrors.ErrInsufficientFunds, "insufficient %s for gas", feeTokenCharge.Denom), bumpNonce, currentNonce, baseFee)
		}
		if app.GigaEvmKeeper.GetBalance(ctx, paxAddr).Cmp(ethTx.Value()) < 0 {
			return refuseGigaEVMTx(sdkerrors.Wrap(sdkerrors.ErrInsufficientFunds, "insufficient network coin for value"), bumpNonce, currentNonce, baseFee)
		}
	}

	// ========================================================================
	// go-ethereum StatelessChecks (matches V2's EVMFeeCheckDecorator call to st.StatelessChecks())
	// ========================================================================

	// Nonce checks (too high, too low, overflow guard)
	if txNonce > currentNonce {
		return gigaValidationResult{
			err: &abci.ExecTxResult{
				Code: sdkerrors.ErrWrongSequence.ABCICode(),
				Log:  fmt.Sprintf("nonce too high: address %s, tx: %d state: %d", sender.Hex(), txNonce, currentNonce),
			},
			bumpNonce:    bumpNonce,
			currentNonce: currentNonce,
			baseFee:      baseFee,
		}
	}
	if txNonce < currentNonce {
		return gigaValidationResult{
			err: &abci.ExecTxResult{
				Code: sdkerrors.ErrWrongSequence.ABCICode(),
				Log:  fmt.Sprintf("nonce too low: address %s, tx: %d state: %d", sender.Hex(), txNonce, currentNonce),
			},
			bumpNonce:    bumpNonce,
			currentNonce: currentNonce,
			baseFee:      baseFee,
		}
	}
	// Nonce overflow guard (currentNonce + 1 would overflow)
	if currentNonce+1 < currentNonce {
		return gigaValidationResult{
			err: &abci.ExecTxResult{
				Code: sdkerrors.ErrWrongSequence.ABCICode(),
				Log:  fmt.Sprintf("nonce max: address %s, nonce: %d", sender.Hex(), currentNonce),
			},
			bumpNonce:    bumpNonce,
			currentNonce: currentNonce,
			baseFee:      baseFee,
		}
	}

	// Sender must be EOA unless delegated (EIP-7702)
	senderCode := app.GigaEvmKeeper.GetCode(ctx, sender)
	if len(senderCode) > 0 {
		_, isDelegated := ethtypes.ParseDelegation(senderCode)
		if !isDelegated {
			return gigaValidationResult{
				err: &abci.ExecTxResult{
					Code: sdkerrors.ErrWrongSequence.ABCICode(),
					Log:  fmt.Sprintf("sender not an eoa: address %s, len(code): %d", sender.Hex(), len(senderCode)),
				},
				bumpNonce:    bumpNonce,
				currentNonce: currentNonce,
				baseFee:      baseFee,
			}
		}
	}

	// GasFeeCap bit length must be <= 256
	if l := ethTx.GasFeeCap().BitLen(); l > 256 {
		return gigaValidationResult{
			err: &abci.ExecTxResult{
				Code: sdkerrors.ErrWrongSequence.ABCICode(),
				Log:  fmt.Sprintf("max fee per gas higher than 2^256-1: address %s, maxFeePerGas bit length: %d", sender.Hex(), l),
			},
			bumpNonce:    bumpNonce,
			currentNonce: currentNonce,
			baseFee:      baseFee,
		}
	}

	// GasTipCap bit length must be <= 256
	if l := ethTx.GasTipCap().BitLen(); l > 256 {
		return gigaValidationResult{
			err: &abci.ExecTxResult{
				Code: sdkerrors.ErrWrongSequence.ABCICode(),
				Log:  fmt.Sprintf("max priority fee per gas higher than 2^256-1: address %s, maxPriorityFeePerGas bit length: %d", sender.Hex(), l),
			},
			bumpNonce:    bumpNonce,
			currentNonce: currentNonce,
			baseFee:      baseFee,
		}
	}

	// GasTipCap must be <= GasFeeCap
	if ethTx.GasTipCap().Cmp(ethTx.GasFeeCap()) > 0 {
		return gigaValidationResult{
			err: &abci.ExecTxResult{
				Code: sdkerrors.ErrWrongSequence.ABCICode(),
				Log:  fmt.Sprintf("max priority fee per gas higher than max fee per gas: address %s, maxPriorityFeePerGas: %s, maxFeePerGas: %s", sender.Hex(), ethTx.GasTipCap(), ethTx.GasFeeCap()),
			},
			bumpNonce:    bumpNonce,
			currentNonce: currentNonce,
			baseFee:      baseFee,
		}
	}

	// Set-code tx (EIP-7702) validation
	if ethTx.Type() == ethtypes.SetCodeTxType {
		// Set-code tx must not be contract creation
		if ethTx.To() == nil {
			return gigaValidationResult{
				err: &abci.ExecTxResult{
					Code: sdkerrors.ErrWrongSequence.ABCICode(),
					Log:  fmt.Sprintf("set-code transaction must not be a create transaction: sender %s", sender.Hex()),
				},
				bumpNonce:    bumpNonce,
				currentNonce: currentNonce,
				baseFee:      baseFee,
			}
		}
		// Set-code tx auth list must be non-empty
		if len(ethTx.SetCodeAuthorizations()) == 0 {
			return gigaValidationResult{
				err: &abci.ExecTxResult{
					Code: sdkerrors.ErrWrongSequence.ABCICode(),
					Log:  fmt.Sprintf("set-code transaction with empty auth list: sender %s", sender.Hex()),
				},
				bumpNonce:    bumpNonce,
				currentNonce: currentNonce,
				baseFee:      baseFee,
			}
		}
	}

	// ========================================================================
	// Balance check (matches V2's st.BuyGas())
	// ========================================================================

	// Insufficient balance for gas + value
	balanceCheck := new(big.Int).Mul(new(big.Int).SetUint64(ethTx.Gas()), ethTx.GasFeeCap())
	balanceCheck.Add(balanceCheck, ethTx.Value())

	senderBalance := app.GigaEvmKeeper.GetBalance(ctx, paxAddr)

	// Include cast address balance for unassociated addresses (matches V2 PreprocessDecorator)
	if !isAssociated {
		castAddr := sdk.AccAddress(sender[:])
		castBalance := app.GigaEvmKeeper.GetBalance(ctx, castAddr)
		senderBalance = new(big.Int).Add(senderBalance, castBalance)
	}

	// A fee-token payer's buying power is its fee denom converted back at the
	// governed rate, rounded down (matches the V2 state DB's balance before BuyGas).
	if feeTokenCharge != nil {
		amount := app.gigaSpendableFeeDenom(ctx, paxAddr, feeTokenCharge.Denom)
		wei, err := evmkeeper.ConvertFeeFromDenom(amount, feeTokenCharge.Rate, false)
		if err != nil {
			return refuseGigaEVMTx(err, bumpNonce, currentNonce, baseFee)
		}
		senderBalance = new(big.Int).Add(senderBalance, wei.BigInt())
	}

	if senderBalance.Cmp(balanceCheck) < 0 {
		return gigaValidationResult{
			err: &abci.ExecTxResult{
				Code: sdkerrors.ErrInsufficientFunds.ABCICode(),
				Log:  fmt.Sprintf("insufficient funds for gas * price + value: address %s have %v want %v: insufficient funds", sender.Hex(), senderBalance, balanceCheck),
			},
			bumpNonce:    bumpNonce,
			currentNonce: currentNonce,
			baseFee:      baseFee,
		}
	}

	// All checks passed
	return gigaValidationResult{
		err:            nil,
		bumpNonce:      bumpNonce,
		currentNonce:   currentNonce,
		baseFee:        baseFee,
		feeTokenCharge: feeTokenCharge,
	}
}

// gigaSpendableFeeDenom is the payer's unlocked balance in denom; the giga
// bank keeper's SpendableCoins reports the network coin only.
func (app *App) gigaSpendableFeeDenom(ctx sdk.Context, addr sdk.AccAddress, denom string) sdk.Int {
	spendable := app.GigaBankKeeper.GetBalance(ctx, addr, denom).Amount.Sub(app.GigaBankKeeper.LockedCoins(ctx, addr).AmountOf(denom))
	if spendable.IsNegative() {
		return sdk.ZeroInt()
	}
	return spendable
}

// refuseGigaEVMTx reports err with the codespace, code and log the V2 deliver
// path reports for the same error.
func refuseGigaEVMTx(err error, bumpNonce bool, currentNonce uint64, baseFee *big.Int) gigaValidationResult {
	codespace, code, log := sdkerrors.ABCIInfo(err, false)
	return gigaValidationResult{
		err: &abci.ExecTxResult{
			Codespace: codespace,
			Code:      code,
			Log:       log,
		},
		bumpNonce:    bumpNonce,
		currentNonce: currentNonce,
		baseFee:      baseFee,
	}
}

// gigaFeeTokenStateDB routes the gas a giga transaction returns to its payer
// and the fee its coinbase collects into the payer's fee denom at the rate the
// pre-charge used, the way the V2 state DB does for a recorded fee-token charge.
// Every other balance change reaches the embedded state DB unchanged.
type gigaFeeTokenStateDB struct {
	*gigaevmstate.DBImpl
	bank            *gigabankkeeper.BaseKeeper
	charge          evmstate.FeeTokenCharge
	payer           sdk.AccAddress
	coinbaseEvmAddr common.Address
	coinbase        sdk.AccAddress
	err             error
}

func (s *gigaFeeTokenStateDB) AddBalance(evmAddr common.Address, amount *uint256.Int, reason tracing.BalanceChangeReason) uint256.Int {
	if evmAddr == s.charge.Payer && reason == tracing.BalanceIncreaseGasReturn {
		s.credit(s.payer, amount, true)
		return *gigaevmstate.ZeroInt
	}
	if evmAddr == s.coinbaseEvmAddr && reason == tracing.BalanceIncreaseRewardTransactionFee {
		// The coinbase credit floors so the refund and the reward together never exceed the ceilinged debit.
		s.credit(s.coinbase, amount, false)
		return *gigaevmstate.ZeroInt
	}
	return s.DBImpl.AddBalance(evmAddr, amount, reason)
}

func (s *gigaFeeTokenStateDB) credit(addr sdk.AccAddress, amount *uint256.Int, roundUp bool) {
	if s.err != nil {
		return
	}
	converted, err := evmkeeper.ConvertFeeToDenom(sdk.NewIntFromBigInt(amount.ToBig()), s.charge.Rate, roundUp)
	if err != nil {
		s.err = err
		return
	}
	if converted.IsZero() {
		return
	}
	s.err = s.bank.AddCoins(s.Ctx(), addr, sdk.NewCoins(sdk.NewCoin(s.charge.Denom, converted)), true)
}

func init() {
	// override max wasm size to 2MB
	wasmtypes.MaxWasmSize = 2 * 1024 * 1024
}

type layerXGovernanceBasic struct{ gov.AppModuleBasic }

func (b layerXGovernanceBasic) RegisterLegacyAminoCodec(cdc *codec.LegacyAmino) {
	b.AppModuleBasic.RegisterLegacyAminoCodec(cdc)
	layerxgovtypes.RegisterCodec(cdc)
}
func (b layerXGovernanceBasic) RegisterInterfaces(registry types.InterfaceRegistry) {
	b.AppModuleBasic.RegisterInterfaces(registry)
	layerxgovtypes.RegisterInterfaces(registry)
}

type evmChainsBinding struct {
	*layerxchainskeeper.Keeper
}

func (b evmChainsBinding) RecordDomainTx(ctx sdk.Context, id uint32, height int64, hash common.Hash, gasUsed uint64) {
	if height < 0 {
		panic("negative domain transaction height")
	}
	b.Keeper.RecordDomainTx(ctx, id, uint64(height), hash, gasUsed)
}

func (b evmChainsBinding) DomainGasUsed(ctx sdk.Context, id uint32, height int64) uint64 {
	if height < 0 {
		panic("negative domain gas height")
	}
	return b.Keeper.DomainGasUsed(ctx, id, uint64(height))
}

func (b evmChainsBinding) ActiveDomains(ctx sdk.Context) []uint32 {
	var ids []uint32
	b.IterateDomains(ctx, func(d layerxchainstypes.Domain) bool {
		if d.Status == layerxchainstypes.StatusActive {
			ids = append(ids, d.Id)
		}
		return false
	})
	return ids
}

func (b evmChainsBinding) Operator(ctx sdk.Context, id uint32) (common.Address, uint16) {
	d, ok := b.GetDomain(ctx, id)
	if !ok {
		panic(layerxchainstypes.ErrUnknownDomain)
	}
	return d.Operator, d.FeeShareBps
}

// ReadEVMRPCConfig decodes the startup options consumed by the node's EVM servers.
func ReadEVMRPCConfig(appOpts servertypes.AppOptions) (evmrpcconfig.Config, error) {
	config, err := evmrpcconfig.ReadConfig(appOpts)
	if err != nil {
		return config, fmt.Errorf("error reading EVM config due to %w", err)
	}
	return config, nil
}
