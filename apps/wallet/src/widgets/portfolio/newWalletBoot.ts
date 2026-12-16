/**
 * The choice between this wallet and the new Paxeer Wallet at /next/ (served beside it), read before the page renders.
 *
 * localStorage "paxeer.newWallet" (written here): {"choice":"new","at":ms} after "Switch to the new wallet",
 * {"choice":"later","at":ms} after "Not now". localStorage "paxeer.newWallet.opened" (written by the new app): the
 * time its Home last rendered with the wallet unlocked.
 *
 * A plain open of /wallet/ (no query, no fragment) goes to /next/ only when the choice is "new" and the new app has
 * opened since; a switch that never reached the new Home turns into "later". Never offline, never twice in a tab
 * session, never in a tab that came from the new app (from=next) or asked for this wallet (classic=1, which also
 * clears the choice). Storage that cannot be read changes nothing.
 */
export const NEW_WALLET_BOOT_SCRIPT = `(function(){try{
var W=window,L=W.location,M=W.__paxeerNewWallet=W.__paxeerNewWallet||{s:{}};M.s=M.s||{};M.initial=L.search+L.hash;
var K='paxeer.newWallet',O='paxeer.newWallet.opened',P='paxeer.newWallet.',ls=null,ss=null;
try{ls=W.localStorage}catch(e){}try{ss=W.sessionStorage}catch(e){}
function setS(k){M.s[k]=1;try{ss&&ss.setItem(P+k,'1')}catch(e){}}
function getS(k){if(M.s[k])return true;try{return!!ss&&ss.getItem(P+k)==='1'}catch(e){return false}}
var q=new URLSearchParams(L.search);
if(q.get('classic')==='1'){try{ls&&ls.removeItem(K);ls&&ls.removeItem(O)}catch(e){}setS('classic');return}
if(q.get('from')==='next')setS('handoff');
var c=null,o=0;try{c=ls?JSON.parse(ls.getItem(K)||'null'):null;o=ls?Number(ls.getItem(O))||0:0}catch(e){c=null}
if(!c||c.choice!=='new'||typeof c.at!=='number')return;
if(!(o&&o>=c.at)){try{ls.setItem(K,JSON.stringify({choice:'later',at:Date.now()}))}catch(e){}return}
var p=L.pathname;if((p!=='/wallet/'&&p!=='/wallet')||L.search||L.hash)return;
if(W.navigator.onLine===false||getS('classic')||getS('handoff')||getS('bounced'))return;
setS('bounced');L.replace('/next/');
}catch(e){}})();`;
