// Server entrypoint: single Node process serving static client + WS on PORT (Railway/Render/Fly compatible).
import { createGameServer } from './app';

const PORT = Number(process.env.PORT ?? 8787);
const { httpServer } = createGameServer();

httpServer.listen(PORT, () => {
  console.log(`[shhh] server listening on :${PORT}`);
});
