// Local play: the training site and the duel's room host on one port.
import { fileURLToPath } from 'node:url';
import { createGameHost, loadGame, fileRoomStore } from '@manaty/retro-museum-sdk/host';
import { trainingSite } from './site.mjs';
const local = path => fileURLToPath(new URL(path, import.meta.url));
export const createHost = async ({ rooms = local('../.local/rooms') } = {}) => createGameHost({
  definitions: [await loadGame(local('../dist/game.rmg.json'))], store: rooms && fileRoomStore(rooms), publicOrigin: process.env.PUBLIC_ORIGIN, requestHandler: await trainingSite(),
});
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const host = await createHost(), port = Number(process.env.PORT) || 4312;
  host.server.listen(port, () => console.log(`http://localhost:${port}/chess/`));
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => host.close().then(() => process.exit(0)));
}
