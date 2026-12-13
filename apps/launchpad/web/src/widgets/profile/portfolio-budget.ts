export const portfolioBudgetMs = 2_000;
export const minimumReadMs = 800;

// Serialized into both profile documents. Keep these functions self-contained.
export function portfolioDeadline(startedAt: number, budget: number, minimum: number) {
  return Math.max(budget, startedAt + minimum);
}

function watchInitialPortfolio(deadline: typeof portfolioDeadline, budget: number, minimum: number, owner: boolean) {
  function watch(response: Promise<Response | undefined>, startedAt: number) {
    const root = document.documentElement;
    const timer = setTimeout(() => {
      root.dataset.portfolioWaiting = '';
    }, Math.ceil(deadline(startedAt, budget, minimum) - performance.now()));
    void response.then(() => {
      clearTimeout(timer);
      delete root.dataset.portfolioWaiting;
    });
  }
  if (!owner) {
    const read = window.incipioPublicPortfolio;
    if (read) watch(read.response, read.startedAt);
    return;
  }
  const flight = window.incipioRecovery;
  if (!flight) return;
  void flight.result.then(session => {
    if (!session) return;
    for (const [url, response] of flight.reads) {
      if (new URL(url).pathname === '/v3/me/portfolio' && response.startedAt !== undefined) {
        watch(response, response.startedAt);
      }
    }
  });
}

export function portfolioWatchScript(owner: boolean) {
  return `(${watchInitialPortfolio.toString()})(${portfolioDeadline.toString()},${portfolioBudgetMs},${minimumReadMs},${owner});`;
}
