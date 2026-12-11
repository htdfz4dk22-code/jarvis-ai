export function createSocket({ onEvent, onOpen, onClose }) {
  let ws = null;
  let retry = 0;
  let closed = false;

  function connect() {
    const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
    ws = new WebSocket(proto + '//' + location.host + '/ws');

    ws.onopen = () => {
      retry = 0;
      onOpen && onOpen();
    };

    ws.onmessage = (ev) => {
      let data = null;
      try { data = JSON.parse(ev.data); } catch { return; }
      onEvent && onEvent(data);
    };

    ws.onclose = () => {
      onClose && onClose();
      if (closed) return;
      retry += 1;
      setTimeout(connect, Math.min(800 * retry, 5000));
    };

    ws.onerror = () => { try { ws.close(); } catch { /* ignore */ } };
  }

  connect();

  return {
    send(obj) {
      if (ws && ws.readyState === 1) ws.send(JSON.stringify(obj));
      else return false;
      return true;
    },
    get open() { return !!ws && ws.readyState === 1; },
    close() { closed = true; try { ws.close(); } catch { /* ignore */ } },
  };
}
