// pnpm hooks (read on every install; the lockfile records their checksum).
//
// drizzle-orm declares every driver it supports as an optional peer. pnpm
// links an optional peer whenever some package in the workspace provides it,
// so the API's drizzle-orm picked up the mobile app's expo-sqlite and sql.js,
// and with them React Native and Expo, into the API's production tree (and
// its audit). Only the mobile app uses those drivers, and it depends on them
// directly, so they don't need to be drizzle-orm's peers.
const MOBILE_ONLY_PEERS = ['expo-sqlite', 'sql.js', '@types/sql.js'];

function readPackage(pkg) {
  if (pkg.name === 'drizzle-orm') {
    for (const name of MOBILE_ONLY_PEERS) {
      if (pkg.peerDependencies) delete pkg.peerDependencies[name];
      if (pkg.peerDependenciesMeta) delete pkg.peerDependenciesMeta[name];
    }
  }
  return pkg;
}

module.exports = { hooks: { readPackage } };
