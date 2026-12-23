// Free-port checks for the local servers.
// Windows lets a 127.0.0.1 server and an all-addresses server hold the same port with no error, and
// "localhost" then reaches only one of them. So a port counts as free only when nothing answers on either
// loopback address; a successful listen() alone does not prove it.
import net from 'node:net';

const answers = (host, port) => new Promise((resolve) => {
  const s = net.connect({ host, port });
  const done = (v) => { s.destroy(); resolve(v); };
  s.setTimeout(1000, () => done(true));
  s.once('connect', () => done(true));
  s.once('error', () => done(false));
});

export const portInUse = async (port) => (await Promise.all(['127.0.0.1', '::1'].map((h) => answers(h, port)))).some(Boolean);

// First free port at or above `from`.
export async function freePort(from) {
  let port = from;
  while (await portInUse(port)) port++;
  return port;
}
