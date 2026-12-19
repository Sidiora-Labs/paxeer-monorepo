import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, relative } from "node:path";

const source = ".generated";
const paths = ["../../api", "../proto", "../../consensus/proto", "../third_party/proto"];
const modules = ["epoch", "eth", "evm", "mint/v1beta1", "oracle", "tokenfactory", "cosmos/bank/v1beta1"];
const inputs = ["cosmos/base/abci/v1beta1/abci.proto", "tendermint/abci/types.proto", "tendermint/types/types.proto"];
const write = (file, text) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
};
for (const dir of [source, "dist"]) rmSync(dir, { recursive: true, force: true });

function namespace(entries, name) {
  const tree = {};
  const imports = [];
  for (const [path, symbol] of entries) {
    const parts = path.split("/");
    const leaf = parts.pop();
    let node = tree;
    for (const part of parts) node = node[part] ??= {};
    const id = "module" + imports.length;
    imports.push(symbol ? `import { ${symbol} as ${id} } from "./${path}/query.js";`
      : `import * as ${id} from "./${path}/index.js";`);
    node[leaf] = id;
  }
  return imports.join("\n") + "\nexport const " + name + " = " + JSON.stringify(tree).replaceAll('"', '') + ";\n";
}

// Select the primary GET binding for each RPC. Additional bindings are aliases.
const queries = [];
mkdirSync(source + "/rest", { recursive: true });
copyFileSync("transport.ts", source + "/rest/transport.ts");
for (const dir of modules) {
  const root = dir.startsWith("cosmos/") ? paths[1] : paths[0];
  for (const file of readdirSync(root + "/" + dir).sort()) {
    if (!file.endsWith(".proto")) continue;
    inputs.push(dir + "/" + file);
    if (file !== "query.proto") continue;
    const proto = readFileSync(root + "/" + dir + "/" + file, "utf8").replace(/\/\/.*$/gm, "");
    const routes = [];
    for (const match of proto.matchAll(/\brpc\s+(\w+)\s*\([^]*?(?=\brpc\s|$)/g)) {
      const binding = match[0].match(/\bget\s*[:=]\s*"([^"]+)"/);
      if (binding) routes.push(`  ${match[1]}: query("${binding[1]}"),`);
    }
    if (routes.length) {
      queries.push([dir, "Query"]);
      write(`${source}/rest/${dir}/query.ts`, `import { query } from "${relative(dir,"transport.js")}";\nexport const Query = {\n${routes.join("\n")}\n};\n`);
    }
  }
}
write(source + "/rest/index.ts", namespace(queries, "Querier"));

// Preserve the historical field spellings of the types subpaths.
const aliases = [
  "register_pointer_disabled", "pax_sstore_set_gas_eip2200", "allowed_fee_denoms",
  "rate_update_height", "max_fee_token_spread", "fee_token_enabled", "fee_token_distribution",
  "max_fee_token_rate_age", "min_txs_in_block", "max_gas_wanted",
];
const camel = name => name.replace(/_(.)/g, (_, ch) => ch.toUpperCase());
const internal = /^(wireguard|cosmos_proto|gogoproto|google\/api|google\/protobuf\/descriptor)/;
// Event attributes have historically been UTF-8 strings in the JS client.
// Both protobuf representations use the same length-delimited wire fields.
const abci = "tendermint/abci/types.proto";
const schema = readFileSync(paths[2] + "/" + abci, "utf8");
write(source + "/proto/" + abci, schema.replace(/message EventAttribute \{[^]*?\n\}/,
  block => block.replace(/bytes (key|value) =/g, "string $1 =")));
paths.unshift(source + "/proto");
const registry = [], amino = [], imports = [];
for (const mode of ["encoding", "types"]) {
  const encoding = mode === "encoding";
  const dest = source + "/" + mode;
  mkdirSync(dest);
  execFileSync("protoc", [
    ...paths.map(path => "-I" + path),
    "--plugin=protoc-gen-ts_proto=node_modules/.bin/protoc-gen-ts_proto",
    "--ts_proto_out=" + dest,
    "--ts_proto_opt=snakeToCamel=false,protoJsonFormat=false,outputServices=none,useOptionals=messages,importSuffix=.js,comments=false,annotateFilesWithVersion=false," +
      (encoding ? "outputTypeAnnotations=static-only" : "onlyTypes=true"),
    ...inputs,
  ], { stdio: "inherit" });
  const groups = new Map();
  for (const file of readdirSync(dest, { recursive: true }).sort()) {
    if (!file.endsWith(".ts")) continue;
    if (internal.test(file)) {
      rmSync(dest + "/" + file);
      continue;
    }
    const dir = dirname(file);
    const path = file.replace("authority_metadata", "authorityMetadata");
    let code = readFileSync(dest + "/" + file, "utf8")
      .replaceAll("authority_metadata.js", "authorityMetadata.js")
      .replaceAll("issuer_did", "issuerDid");
    // Accept the old sender input without encoding the now reserved field.
    if (encoding && path === "tendermint/abci/types.ts") {
      code = code.replace("export interface ResponseCheckTx {", "export interface ResponseCheckTx {\n  /** @deprecated Ignored by the chain. */ sender?: string;");
    }
    // Legacy rate records contain only the denom.
    if (encoding && path === "evm/params.ts") {
      code = code.replace(/if \(message\.(rate|rate_update_height) !==/g,
        "if (message.$1 !== undefined && message.$1 !==");
    }
    if (path !== file) rmSync(dest + "/" + file);
    if (!encoding) {
      for (const field of aliases) code = code.replaceAll(field + ":", camel(field) + ":");
      code = code.replace(/export interface Proposal \{[^]*?\n\}/, body =>
        body.replace(/tx_keys|last_commit|proposer_address/g, camel));
    }
    const names = [...code.matchAll(/^export (?:interface|enum|function) (\w+)/gm)]
      .map(match => match[1]).filter(name => name !== "MessageFns");
    if (encoding) {
      const messages = [...code.matchAll(/^export const (\w+): MessageFns<\s*\w+,\s*"([^"]+)"\s*>/gm)]
        .filter(([, name]) => dir !== "tendermint/abci" ||
          !["ResponseBeginBlock", "ResponseEndBlock", "BlockParams", "ConsensusParams", "EvmTxInfo"].includes(name));
      const visible = names.filter(name => !code.includes("interface " + name + " {") || messages.some(m => m[1] === name));
      names.splice(0, names.length, ...visible);
      const pairs = [], converters = [];
      for (const [, name, full] of messages) {
        pairs.push(`["/${full}", ${name}] as [string, typeof ${name}]`);
        const aminoType = full === "cosmos.bank.v1beta1.MsgSend" ? "cosmos-sdk/MsgSend" : full;
        converters.push(`"/${full}": { aminoType: "${aminoType}", toAmino: (v: ${name}) => ${name}.create(v), fromAmino: (v: ${name}) => ${name}.create(v) }`);
      }
      code += `\nexport const registry = [${pairs.join(",\n")}];\nexport const aminoConverters = {${converters.join(",\n")}};\n`;
      const id = "file" + imports.length;
      imports.push(`import * as ${id} from "./${path.replace(/ts$/, "js")}";`);
      registry.push("..." + id + ".registry");
      amino.push("..." + id + ".aminoConverters");
    }
    write(dest + "/" + path, code);
    if (!groups.has(dir)) groups.set(dir, []);
    if (names.length) groups.get(dir).push(`export { ${names.join(", ")} } from "./${path.split("/").pop().replace(/ts$/, "js")}";`);
  }
  for (const [dir, exports] of groups) write(dest + "/" + dir + "/index.ts", exports.join("\n"));
  if (encoding) {
    write(dest + "/registry.ts", imports.join("\n") + "\nexport const paxProtoRegistry = [" + registry.join(",\n") + "];");
    write(dest + "/amino.ts", imports.join("\n") + "\nexport const aminoConverters = {" + amino.join(",\n") + "};");
    write(dest + "/index.ts", namespace([...groups.keys()].map(dir => [dir]), "Encoder") +
      'export { paxProtoRegistry } from "./registry.js";\nexport { aminoConverters } from "./amino.js";\n');
  } else {
    write(dest + "/tendermint/types/evidence.ts", 'export type { EvidenceList } from "./types.js";\n');
  }
}
for (const format of ["cjs", "esm"]) {
  const esm = format === "esm";
  write(source + "/tsconfig.json", JSON.stringify({ compilerOptions: {
    target: "ES2022", module: esm ? "ESNext" : "CommonJS", moduleResolution: "node",
    outDir: "../dist/" + format, strict: true, types: [], skipLibCheck: true,
    ...(esm ? { declaration: true, declarationDir: "../dist/types" } : {}),
  } }));
  execFileSync("node_modules/.bin/tsc", ["-p", source], { stdio: "inherit" });
  write("dist/" + format + "/package.json", JSON.stringify({ type: esm ? "module" : "commonjs" }));
}
