import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = new URL('../', import.meta.url);
const require = createRequire(import.meta.url);
const { loadConfig } = require('@capacitor/cli/dist/config.js');
const ts = require('typescript');
process.chdir(fileURLToPath(root));
const { app: { extConfig: config } } = await loadConfig();
const read = (path) => readFile(new URL(path, root), 'utf8');
const walletUrl = 'https://paxportwallet.com/wallet/';

assert.equal(config.appId, 'com.paxeer.wallet');
assert.equal(config.appName, 'Paxeer Wallet');
assert.equal(config.webDir, 'www');
assert.equal(config.server.url, walletUrl);
assert.deepEqual(config.server.allowNavigation, ['paxportwallet.com']);
assert.equal(config.server.androidScheme, 'https');
assert.equal(config.server.cleartext, false);
assert.equal(config.server.errorPath, 'index.html');
assert.equal(config.android.allowMixedContent, false);
assert.equal(config.android.webContentsDebuggingEnabled, false);

const pkg = JSON.parse(await read('package.json'));
for (const name of ['@capacitor/core', '@capacitor/android', '@capacitor/cli']) {
  const declared = pkg.dependencies?.[name] ?? pkg.devDependencies?.[name];
  assert.match(declared, /^8\.\d+\.\d+$/);
  assert.equal(require(`${name}/package.json`).version, declared);
}
const offline = await read('www/index.html');
assert.match(offline, /<a\b[^>]*href="https:\/\/paxportwallet\.com\/wallet\/"[^>]*>Try again<\/a>/);
assert.match(offline, /Content-Security-Policy/);
assert.doesNotMatch(offline, /<script\b|<iframe\b/i);

const activity = await read('android/app/src/main/java/com/paxeer/wallet/MainActivity.java');
assert.match(activity, /getWindow\(\)\.addFlags\(WindowManager\.LayoutParams\.FLAG_SECURE\)/);
assert.match(activity, /CustomTabsIntent\.Builder\(\)/);
assert.match(activity, /webView\.goBack\(\)/);
const manifest = await read('android/app/src/main/AndroidManifest.xml');
assert.match(manifest, /android:usesCleartextTraffic="false"/);
assert.match(manifest, /android:allowBackup="false"/);
const intentFilters = [...manifest.replace(/<!--[\s\S]*?-->/g, '').matchAll(/<intent-filter\b([^>]*)>([\s\S]*?)<\/intent-filter>/g)];
const browsableView = (filter) =>
  /<action\b[^>]*android:name="android\.intent\.action\.VIEW"/.test(filter[2])
  && /<category\b[^>]*android:name="android\.intent\.category\.DEFAULT"/.test(filter[2])
  && /<category\b[^>]*android:name="android\.intent\.category\.BROWSABLE"/.test(filter[2]);
const dataAttributes = (filter) => [...filter[2].matchAll(/<data\b([^>]*)\/?\s*>/g)]
  .map((data) => data[1]).join(' ');
assert.ok(intentFilters.some((filter) => browsableView(filter)
  && /android:autoVerify="true"/.test(filter[1])
  && /android:scheme="https"/.test(dataAttributes(filter))
  && /android:host="paxportwallet\.com"/.test(dataAttributes(filter))
  && /android:pathPrefix="\/wallet\/"/.test(dataAttributes(filter))),
'The verified wallet App Link intent filter must be retained.');
assert.ok(intentFilters.some((filter) => browsableView(filter)
  && /android:scheme="wc"/.test(dataAttributes(filter))),
'The WalletConnect intent filter must be retained.');

const definitions = ts.createSourceFile('definitions.ts', await read('src/definitions.ts'),
  ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
const bridgeDocument = await read('BRIDGE.md');
const plugin = definitions.statements.find((node) => ts.isInterfaceDeclaration(node)
  && node.name.text === 'PaxeerNativePlugin');
const errorCodes = definitions.statements.find((node) => ts.isTypeAliasDeclaration(node)
  && node.name.text === 'NativeErrorCode');
assert.ok(plugin, 'PaxeerNativePlugin must be declared.');
assert.ok(errorCodes && ts.isUnionTypeNode(errorCodes.type), 'NativeErrorCode must be a union.');
const documentedNames = new Set();
function collectMembers(members, prefix = '') {
  for (const member of members) {
    if (ts.isMethodSignature(member)) {
      documentedNames.add(prefix + member.name.getText(definitions));
      for (const parameter of member.parameters) {
        if (parameter.name.getText(definitions) !== 'event') continue;
        const types = ts.isUnionTypeNode(parameter.type) ? parameter.type.types : [parameter.type];
        for (const type of types) {
          assert.ok(ts.isLiteralTypeNode(type) && ts.isStringLiteral(type.literal),
            'Native events must have literal names.');
          documentedNames.add(type.literal.text);
        }
      }
    } else if (ts.isPropertySignature(member) && ts.isTypeLiteralNode(member.type)) {
      collectMembers(member.type.members, `${prefix}${member.name.getText(definitions)}.`);
    }
  }
}
collectMembers(plugin.members);
const listenerHandle = definitions.statements.find((node) => ts.isInterfaceDeclaration(node)
  && node.name.text === 'NativeListenerHandle');
assert.ok(listenerHandle, 'NativeListenerHandle must be declared.');
collectMembers(listenerHandle.members, 'NativeListenerHandle.');
for (const type of errorCodes.type.types) {
  assert.ok(ts.isLiteralTypeNode(type) && ts.isStringLiteral(type.literal),
    'Native error codes must have literal names.');
  documentedNames.add(type.literal.text);
}
for (const name of documentedNames) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  assert.match(bridgeDocument, new RegExp(`(?<![\\w.])${escaped}(?![\\w.])`),
    `BRIDGE.md must document ${name}.`);
}
const gradle = await read('android/app/build.gradle');
assert.match(gradle, /applicationId "com\.paxeer\.wallet"/);
assert.match(gradle, /withBuildType\("release"\)[\s\S]*variant\.enable = false/);
assert.match(gradle, /debug\s*\{\s*signingConfig = null\s*\}/);
assert.doesNotMatch(gradle, /storeFile|storePassword|keyAlias|keyPassword|google-services/);
console.log('Android shell configuration passed.');
