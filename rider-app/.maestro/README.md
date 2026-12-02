# Maestro smoke test

`smoke.yaml` signs in with a demo rider, opens the four tabs and signs out again. It catches a build that cannot start,
cannot sign in or crashes when a main screen opens.

**Status: draft, never run.** It was written from the texts in the code. Run it once on a phone and fix any text that differs.

## Run it
1. Install Maestro: https://maestro.mobile.dev/getting-started/installing-maestro
2. Install a development or preview build of the app on a phone or emulator (the demo account must exist on the API that build uses).
3. From the repository root:
   ```
   maestro test -e MAESTRO_EMAIL=demo@example.com -e MAESTRO_PASSWORD='the-demo-password' rider-app/.maestro/smoke.yaml
   ```

## Ideas for next flows
- Add a stop, switch on airplane mode (`toggleAirplaneMode`), deliver it, switch it off and check "waiting to sync" disappears.
- Open Reports and check a report downloads.
