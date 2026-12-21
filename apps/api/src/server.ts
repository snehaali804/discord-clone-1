import http from 'http';
import { createApp } from './app';
import { initializeSockets } from './sockets';
import { config } from './config';

const app = createApp();
const server = http.createServer(app);

initializeSockets(server);

const listenHost = config.portableMode ? '127.0.0.1' : '0.0.0.0';

server.listen(config.port, listenHost, () => {
  console.log(`🚀 Discord Clone API running at http://${listenHost}:${config.port}`);
  console.log(`🔌 Socket.IO server ready for connections`);
});

export { app, server };
