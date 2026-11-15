import { createUPnPClient } from './upnp.mjs';
import { createNatPmpClient } from './natPmp.mjs';
import { defaultIPv4Gateway } from './network.mjs';

// Try the two router protocols used by standalone VTT hosts; no external service.
export function createPortMapper({ address, publicAddress, getGateway = defaultIPv4Gateway, pmpFactory = createNatPmpClient, upnpFactory = createUPnPClient } = {}) {
  let selected, pmp, upnp, pending, closed = false, pmpError = '';
  async function useUPnP() {
    if (closed) throw new Error('Настройка сети остановлена.');
    upnp ||= upnpFactory({ address, publicAddress });
    await upnp.externalIp(); selected = upnp; return selected;
  }
  async function choose() {
    if (closed) throw new Error('Настройка сети остановлена.');
    pending ||= (async () => {
      try {
        pmp = pmpFactory({ gateway: await getGateway() });
        if (closed) throw new Error('Настройка сети остановлена.');
        const wan = await pmp.externalIp();
        if (publicAddress && !publicAddress(wan)) {
          try {
            const candidate = await useUPnP();
            if (publicAddress(candidate.info?.()?.wanAddress)) { await pmp.destroy(); return candidate; }
          } catch {}
        }
        if (closed) throw new Error('Настройка сети остановлена.');
        selected = pmp; return selected;
      } catch (error) { pmpError = error.message; await pmp?.destroy(); return useUPnP(); }
    })();
    return pending;
  }
  return {
    async externalIp() { return (await choose()).info?.()?.wanAddress || selected.externalIp(); },
    async portMapping(options) {
      const client = selected || await choose();
      try { await client.portMapping(options); }
      catch (error) {
        if (client !== pmp || closed) throw error;
        pmpError = error.message; await pmp.destroy();
        await (await useUPnP()).portMapping(options);
      }
    },
    async portUnmapping(options) { await selected?.portUnmapping(options); },
    info() { return { ...(selected?.info?.() || {}), protocol: selected === pmp ? 'NAT-PMP' : 'UPnP', natPmpError: pmpError || null }; },
    async destroy() { closed = true; await Promise.allSettled([pmp?.destroy(), upnp?.destroy()]); },
  };
}
