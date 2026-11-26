# M36 Bridge status

A light in the app header shows whether the local Claude bridge answers. In the dev server (`npm run dev`) it also offers Start and Restart.

- Pure logic: `apps/cli-bridge/src/control.ts` (`createBridgeControl`), tested with a fake machine (`M36-01` to `M36-09`).
- Dev-server endpoints `/__bridge/status` (GET), `/__bridge/start`, `/__bridge/restart` (POST): `apps/mapping-studio/bridge-plugin.mjs`. Fixed actions only, same origin only (foreign origin gets 403), serve mode only (absent from a build, so the light shows without buttons).
- Restart stops only a process whose command line names the bridge; anything else on the port is left alone. The app asks before restarting.
- Bridge log of a started bridge: `mms-bridge.log` in the system temp folder.

e2e: `apps/mapping-studio/e2e/bridge-status.spec.ts` (endpoints faked, no real process is touched).
