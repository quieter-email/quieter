import { once } from "node:events";
import { connect } from "node:tls";
import type { ConnectionOptions } from "node:tls";

const probe = async (options: ConnectionOptions) => {
  const socket = connect({ timeout: 5000, ...options });
  socket.once("timeout", () => {
    socket.destroy(new Error("Mail dispatch TLS probe timed out"));
  });
  try {
    await once(socket, "secureConnect");
  } finally {
    socket.destroy();
  }
};

const { hostname, port } = new URL(process.argv[2] ?? "");
const peer = {
  host: hostname,
  port: Number(port || 443),
  servername: hostname,
};
await probe({
  ...peer,
  ecdhCurve: "X25519MLKEM768",
  maxVersion: "TLSv1.3",
  minVersion: "TLSv1.3",
});
const rejectsLegacyTls = await probe({
  ...peer,
  maxVersion: "TLSv1.2",
  minVersion: "TLSv1.2",
})
  .then(() => false)
  .catch((error: unknown) => {
    if (
      error instanceof Error &&
      "code" in error &&
      error.code === "ERR_SSL_TLSV1_ALERT_PROTOCOL_VERSION"
    ) {
      return true;
    }
    throw error;
  });
if (!rejectsLegacyTls) {
  throw new Error("Mail dispatch accepted TLS 1.2");
}
process.stdout.write(
  "Mail dispatch requires TLS 1.3 and negotiates X25519MLKEM768.\n"
);
