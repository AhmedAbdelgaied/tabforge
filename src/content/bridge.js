/* Isolated-world bridge: fetches this page's media policy from the extension and relays network commands to the page-world hooks. */
(() => {
  if (window.__tfBridge) return; window.__tfBridge = 1;
  const send = (name, detail) => window.dispatchEvent(new CustomEvent(name, { detail: JSON.stringify(detail) }));
  let top = ''; try { const a = location.ancestorOrigins; if (a && a.length) top = a[a.length - 1]; } catch { /* ignore */ }
  let tries = 0;
  const ask = () => chrome.runtime.sendMessage({ type: 'tf:mediaCfg', url: location.href, top })
    .then((res) => { if (!res || !res.ok) throw new Error('no policy'); send('__tf_cfg', res.r); })
    .catch(() => { if (++tries < 4) setTimeout(ask, 250 * tries); else send('__tf_cfg', { failed: true }); }); // fail CLOSED: page-side falls back to strict defaults
  // Media gate handshake: the page asks to lock/unlock browser-level blocking of its video requests and waits for the acknowledgement.
  window.addEventListener('__tf_gate', (e) => {
    let d; try { d = JSON.parse(e.detail); } catch { return; }
    chrome.runtime.sendMessage({ type: 'tf:gate', locked: !!d.locked }).catch(() => {}).finally(() => { if (!d.locked) window.dispatchEvent(new Event('__tf_gate_ack')); });
  });
  window.addEventListener('__tf_ready', ask);
  ask();
  chrome.runtime.onMessage.addListener((m) => { if (m && m.type === 'tf:net') send('__tf_net', m); });
})();
