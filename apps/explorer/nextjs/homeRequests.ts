import config from 'configs/app';
import buildUrl from 'lib/api/buildUrl';
import getResourceParams from 'lib/api/getResourceParams';
import isNeedProxy from 'lib/api/isNeedProxy';

const resources = [ 'general:homepage_blocks', 'general:homepage_txs', 'general:stats' ] as const;

export function homeRequests(pathname: string, privateMode: boolean) {
  if (pathname !== '/' || privateMode || !config.apis.general?.host || config.apis.general.basePath ||
    config.app.basePath !== '/explorer' || config.features.multichain.isEnabled || config.features.rollup.isEnabled || isNeedProxy()) {
    return;
  }
  try {
    return JSON.stringify(resources.map(name => ({
      url: buildUrl(name),
      headers: getResourceParams(name).resource.headers || {},
    })));
  } catch {
    // A missing or invalid endpoint must not prevent rendering the document.
    return;
  }
}

// Only public GETs. Leave requests with a temporary credential to the regular client.
// Keep the bytes constant across deployments so the policy can pin this script by hash.
export const homeStart = `(function(){
  if(location.pathname!="/explorer" && location.pathname!="/explorer/")return;
  if(new URLSearchParams(location.search).get("app-profile")==="private")return;
  const cookies=document.cookie.split(/;\\s*/);
  if(cookies.includes("app_profile=private")||cookies.some(c=>c.startsWith("api_temp_token=")))return;
  const requests=JSON.parse(document.currentScript.dataset.requests);
  const pending=window.__homeRequests=new Map();
  requests.forEach(({url,headers})=>{
    if(cookies.includes("show_scam_tokens=true"))headers["show-scam-tokens"]="true";
    const entry={headers};
    pending.set(url,entry);
    entry.promise=fetch(url,{headers,credentials:"same-origin"}).then(response=>{
      if(response.ok && response.headers.get("content-type")?.includes("application/json"))return response.json();
    }).catch(()=>undefined).then(data=>entry.data=data);
  });
})();`;
