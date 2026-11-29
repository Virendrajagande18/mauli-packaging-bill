// Stand-in for the Muse actionFields macro in the standalone build:
// field limits are enforced by the server schemas on every save, so the
// inputs need no mirrored HTML attributes here. Any nested access
// returns an empty props object.
const node: any = new Proxy({}, {
  get: (_t, prop) => (typeof prop === "string" ? node : undefined),
});
export function actionFields(): any {
  return node;
}
