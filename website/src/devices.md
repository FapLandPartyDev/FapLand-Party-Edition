# Connect Handy or Intiface

**Settings › Hardware & Sync › Add device**. Choose adapter. Configure one output first. Keep hardware clear during tests. Stop immediately on unexpected motion. Keep physical stop accessible.

## TheHandy
1. Use supported firmware 4 or later. Enter device connection key or channel reference locally.
2. Keep built-in app key if available. If absent, use custom app credentials from Handy portal. Keep device key, application ID and app key separate. Never share them.
3. Connect. Check selected device and connection status. Start with narrow stroke range. Test briefly. Stop test.
4. Preview scripted round. Open global device overlay with Ctrl+H. Adjust minimum, maximum and sync offset. Reset stroke if needed. Ctrl+R reconnects saved device.

![Connect with the saved key, preview a script and check that Stop halts motion.](images/devices-1.svg)

![Hardware and Sync with TheHandy selected. Connection field empty.](images/hardware.png)

## Intiface Central
Start Central 3.0 or newer. Start server. Pair and scan device there. In Fapland select **Intiface**. Enter server WebSocket URL. Default `ws://127.0.0.1:12345`. Choose auto-select or device index. Connect.

Position-capable device follows timed positions. Vibration-capable device uses intensity. Tune vibration sensitivity. No compatible device? Check capabilities and index after reconnect. Multiple entries can share server.

![On one Intiface server, slot 0 controls position and slot 1 controls vibration.](images/devices-2.svg)

**Disconnect all** ends configured connections. Removing entry changes saved list. Experimental **Device Animation Test** can move hardware. Use **Stop Test** before leaving. For serial or multi-axis output see [OFS bridge](bridge.md).

![Intiface tab with local WebSocket address and connection controls.](images/intiface.png)
