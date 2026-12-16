import dgram from 'node:dgram';

const SSDP_ADDRESS = '239.255.255.250';
const SSDP_PORT = 1900;

function xmlValue(xml, tag) {
  const match = new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`, 'i').exec(xml);
  return match ? match[1].trim() : '';
}

function escapeXml(value) {
  return String(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** SSDP discovery of the router's IGD description URL. */
export function discover(timeoutMs = 2500) {
  return new Promise((resolve) => {
    const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { socket.close(); } catch { /* ignore */ }
      resolve(value);
    };
    const timer = setTimeout(() => finish(''), timeoutMs);
    socket.on('message', (message) => {
      const text = message.toString('utf8');
      const match = /^location:\s*(.+)$/im.exec(text);
      if (match) finish(match[1].trim());
    });
    socket.on('error', () => finish(''));
    socket.bind(() => {
      const search = [
        'M-SEARCH * HTTP/1.1',
        `HOST: ${SSDP_ADDRESS}:${SSDP_PORT}`,
        'MAN: "ssdp:discover"',
        'MX: 2',
        'ST: urn:schemas-upnp-org:device:InternetGatewayDevice:1',
        '', '',
      ].join('\r\n');
      socket.send(Buffer.from(search), SSDP_PORT, SSDP_ADDRESS);
    });
  });
}

/** Finds the WANIPConnection/WANPPPConnection control endpoint in a device description. */
export function findWanService(xml, location) {
  const base = xmlValue(xml, 'URLBase') || location;
  const services = [...xml.matchAll(/<service>([\s\S]*?)<\/service>/gi)].map((match) => match[1]);
  for (const service of services) {
    const type = xmlValue(service, 'serviceType');
    if (!/WAN(IP|PPP)Connection:\d+/.test(type)) continue;
    const control = xmlValue(service, 'controlURL');
    if (!control) continue;
    return {
      serviceType: type,
      controlUrl: new URL(control, base).toString(),
    };
  }
  return null;
}

async function soap(service, action, args) {
  const body = `<?xml version="1.0"?>
<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">
  <s:Body>
    <u:${action} xmlns:u="${service.serviceType}">
${Object.entries(args).map(([key, value]) => `      <${key}>${escapeXml(value)}</${key}>`).join('\n')}
    </u:${action}>
  </s:Body>
</s:Envelope>`;
  const response = await fetch(service.controlUrl, {
    method: 'POST',
    headers: {
      'content-type': 'text/xml; charset="utf-8"',
      soapaction: `"${service.serviceType}#${action}"`,
    },
    body,
    signal: AbortSignal.timeout(5000),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`UPnP ${action}: HTTP ${response.status} ${text.slice(0, 160)}`);
  return text;
}

export async function addPortMapping({ port, internalPort = port, internalIp, description = 'Chald Rooms', leaseSeconds = 0 }) {
  const location = await discover();
  if (!location) throw new Error('роутер не ответил на UPnP-поиск');
  const xml = await fetch(location, { signal: AbortSignal.timeout(4000) }).then((response) => {
    if (!response.ok) throw new Error(`UPnP description: HTTP ${response.status}`);
    return response.text();
  });
  const service = findWanService(xml, location);
  if (!service) throw new Error('в роутере нет WANIPConnection');
  await soap(service, 'AddPortMapping', {
    NewRemoteHost: '',
    NewExternalPort: String(port),
    NewProtocol: 'TCP',
    NewInternalPort: String(internalPort),
    NewInternalClient: internalIp,
    NewEnabled: '1',
    NewPortMappingDescription: description,
    NewLeaseDuration: String(leaseSeconds),
  });
  return { service, location };
}

export async function deletePortMapping({ port }) {
  const location = await discover();
  if (!location) return false;
  const xml = await fetch(location, { signal: AbortSignal.timeout(4000) }).then((response) => response.text());
  const service = findWanService(xml, location);
  if (!service) return false;
  await soap(service, 'DeletePortMapping', {
    NewRemoteHost: '',
    NewExternalPort: String(port),
    NewProtocol: 'TCP',
  });
  return true;
}

export async function getExternalIp() {
  const location = await discover();
  if (!location) return '';
  const xml = await fetch(location, { signal: AbortSignal.timeout(4000) }).then((response) => response.text());
  const service = findWanService(xml, location);
  if (!service) return '';
  const response = await soap(service, 'GetExternalIPAddress', {});
  return xmlValue(response, 'NewExternalIPAddress');
}

export async function getPortMapping({ port }) {
  const location = await discover();
  if (!location) return null;
  const xml = await fetch(location, { signal: AbortSignal.timeout(4000) }).then((response) => response.text());
  const service = findWanService(xml, location);
  if (!service) return null;
  const response = await soap(service, 'GetSpecificPortMappingEntry', {
    NewRemoteHost: '',
    NewExternalPort: String(port),
    NewProtocol: 'TCP',
  });
  return {
    internalPort: xmlValue(response, 'NewInternalPort'),
    internalClient: xmlValue(response, 'NewInternalClient'),
    enabled: xmlValue(response, 'NewEnabled'),
    description: xmlValue(response, 'NewPortMappingDescription'),
  };
}
