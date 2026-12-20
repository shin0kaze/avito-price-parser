// Минимальный SOCKS5-прокси для локальной проверки поддержки прокси.
// Только для теста: принимает CONNECT, пересылает через выход в Интернет.
// Использование: node scripts/test-proxy-server.js [порт]

const net = require('net');
const SOCKS_VERSION = 0x05;
const AUTH_NONE = 0x00;
const CMD_CONNECT = 0x01;
const ATYP_IPV4 = 0x01;
const ATYP_DOMAIN = 0x03;
const ATYP_IPV6 = 0x04;

const PORT = Number(process.argv[2] || 1080);

const server = net.createServer((client) => {
  let stage = 'handshake';
  let buffer = Buffer.alloc(0);

  const cleanup = () => {
    client.destroy();
  };

  client.on('error', cleanup);
  client.on('close', cleanup);

  client.on('data', (chunk) => {
    buffer = Buffer.concat([buffer, chunk]);

    if (stage === 'handshake') {
      if (buffer.length < 2) return;
      const nmethods = buffer[1];
      if (buffer.length < 2 + nmethods) return;
      // отвечаем: «без аутентификации»
      client.write(Buffer.from([SOCKS_VERSION, AUTH_NONE]));
      buffer = buffer.slice(2 + nmethods);
      stage = 'request';
    }

    if (stage === 'request') {
      if (buffer.length < 5) return;
      const atyp = buffer[3];
      let host;
      let offset;
      if (atyp === ATYP_IPV4) {
        if (buffer.length < 10) return;
        host = Array.from(buffer.slice(4, 8)).join('.');
        offset = 8;
      } else if (atyp === ATYP_DOMAIN) {
        const len = buffer[4];
        if (buffer.length < 5 + len + 2) return;
        host = buffer.slice(5, 5 + len).toString('utf8');
        offset = 5 + len;
      } else if (atyp === ATYP_IPV6) {
        if (buffer.length < 22) return;
        const parts = [];
        for (let i = 0; i < 16; i += 2) {
          parts.push(buffer.readUInt16BE(4 + i).toString(16));
        }
        host = parts.join(':');
        offset = 20;
      } else {
        cleanup();
        return;
      }

      const port = buffer.readUInt16BE(offset);
      buffer = buffer.slice(offset + 2);

      const upstream = net.connect(port, host, () => {
        console.log(`CONNECT ${host}:${port}`);
        const reply = Buffer.alloc(10);
        reply[0] = SOCKS_VERSION;
        reply[1] = 0x00;
        reply[3] = ATYP_IPV4;
        reply[4] = 0;
        reply[5] = 0;
        reply[6] = 0;
        reply[7] = 0;
        reply.writeUInt16BE(0, 8);
        client.write(reply);

        stage = 'tunnel';
        if (buffer.length) upstream.write(buffer);
      });

      upstream.on('error', () => cleanup());
      upstream.on('close', () => cleanup());
      upstream.on('data', (d) => client.write(d));
      client.on('data', (d) => {
        if (stage === 'tunnel') upstream.write(d);
      });
    }
  });
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`SOCKS5-прокси слушает 127.0.0.1:${PORT}`);
});
