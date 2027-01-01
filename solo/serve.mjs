// Local play: the training site and the duel's room host on one port.
import { fileURLToPath } from 'node:url';
import { createGameHost, loadGame, fileRoomStore } from '@manaty/retro-museum-sdk/host';
import { trainingSite } from './site.mjs';
import { accounts, fileStore } from './account.mjs';
const local = path => fileURLToPath(new URL(path, import.meta.url));
export const createHost = async ({ rooms = local('../.local/rooms'), account } = {}) => {
  const site = await trainingSite(), signIn = accounts(account ?? { clientId: process.env.NEXLINK_CLIENT_ID, origin: process.env.PUBLIC_ORIGIN, store: fileStore(local('../.local')), web: process.env.NEXLINK_WEB, api: process.env.NEXLINK_API });
  return createGameHost({
  definitions: [await loadGame(local('../dist/game.rmg.json'))], store: rooms && fileRoomStore(rooms), publicOrigin: process.env.PUBLIC_ORIGIN, requestHandler: async (request, response) => await signIn(request, response) || site(request, response),
  });
};
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const host = await createHost(), port = Number(process.env.PORT) || 4312;
  host.server.listen(port, () => console.log(`http://localhost:${port}/chess/`));
  for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => host.close().then(() => process.exit(0)));
}
