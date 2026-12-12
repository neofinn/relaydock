import Docker from "dockerode";
import { loadConfig } from "./config.js";
import { EnvironmentManager } from "./docker.js";
import { createGatewayServer } from "./server.js";

const cfg = loadConfig();
const docker = new Docker(); // honours DOCKER_HOST, defaults to /var/run/docker.sock
const server = createGatewayServer(cfg, new EnvironmentManager(docker, cfg));
server.requestTimeout = 0; // exec streams can be long-lived
server.listen(cfg.port, cfg.host, () => {
  console.log(`[gateway] listening on http://${cfg.host}:${cfg.port} (default image ${cfg.defaultImage})`);
});
for (const sig of ["SIGTERM", "SIGINT"] as const) process.on(sig, () => server.close(() => process.exit(0)));
