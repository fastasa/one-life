import type { Server as HttpServer } from "node:http";

import { PlayerClientService } from "../application/player/playerClientService";
import { loadServerConfig } from "../config/environment";
import { createDatabaseRuntime } from "../infrastructure/db/client";
import { migrateDatabase } from "../infrastructure/db/migrate";
import { ModelRuntimeManager, createEnvironmentModelGateway } from "../modules/model-runtime/modelRuntimeManager";
import { SimulationRuntimeCoordinator } from "../modules/simulation/runtime/simulationRuntimeCoordinator";
import { createHttpApp } from "./createApp";
import { attachPlayerWebSocket } from "./playerWebSocket";

export type OneLifeServerRuntime = {
  activePlayerConnections: () => number;
  close: (reason: string) => Promise<void>;
  server: HttpServer;
  url: string;
};

export const startOneLifeServer = async (): Promise<OneLifeServerRuntime> => {
  const config = loadServerConfig();
  const database = createDatabaseRuntime(config.databaseUrl);
  const simulationRuntime = new SimulationRuntimeCoordinator(database.db);
  const modelRuntime = new ModelRuntimeManager(database.db, config, createEnvironmentModelGateway(config));
  let server: HttpServer | null = null;
  let playerWebSocket: ReturnType<typeof attachPlayerWebSocket> | null = null;
  let simulationStarted = false;

  try {
    await migrateDatabase(database.db, config.migrationsPath);
    await database.checkConnection();
    simulationRuntime.start();
    simulationStarted = true;
    await modelRuntime.initialize();
    const app = createHttpApp({
      config,
      database,
      simulationRuntime,
      modelGateway: modelRuntime,
      modelRuntimeSettings: modelRuntime,
    });
    server = await new Promise<HttpServer>((resolve, reject) => {
      const listeningServer = app.listen(config.port, config.host, () => resolve(listeningServer));
      listeningServer.once("error", reject);
    });
    playerWebSocket = config.playerClient.enabled
      ? attachPlayerWebSocket({
          server,
          config,
          playerClientService: new PlayerClientService(
            database.db,
            simulationRuntime,
            {
              userId: config.playerClient.userId,
              displayName: config.playerClient.displayName,
              kind: "player",
            },
            modelRuntime,
          ),
        })
      : null;
  } catch (error) {
    await playerWebSocket?.close();
    if (server?.listening) await new Promise<void>((resolve) => server?.close(() => resolve()));
    if (simulationStarted) await simulationRuntime.stop();
    modelRuntime.close();
    await database.close();
    throw error;
  }

  const activeServer = server;
  const activeWebSocket = playerWebSocket;
  const url = `http://${config.host}:${config.port}`;
  console.log(`One Life 服务已启动：${url}`);
  let closePromise: Promise<void> | null = null;
  const close = (reason: string) => {
    if (closePromise) return closePromise;
    closePromise = (async () => {
      console.log(`收到 ${reason}，正在关闭 One Life 服务`);
      await activeWebSocket?.close();
      await new Promise<void>((resolve, reject) => {
        activeServer.close((error) => error ? reject(error) : resolve());
      });
      await simulationRuntime.stop();
      modelRuntime.close();
      await database.close();
    })();
    return closePromise;
  };

  return {
    activePlayerConnections: () => activeWebSocket?.activeConnectionCount() ?? 0,
    close,
    server: activeServer,
    url,
  };
};
