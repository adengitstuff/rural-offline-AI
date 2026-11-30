# Porting notes

The helper app is a web app on purpose: an iPhone can't read SMS, and a home-screen web app reaches the phone, with notifications, without App Store review. If you later want it as a native app, here is a ready prompt for a coding agent.

## Prompt: wrap the helper in Expo (iOS)

> In this repo (`sathi`), create `apps/helper-ios`, an Expo SDK 58 app (TypeScript, dev build).
>
> 1. Reuse `packages/core` the same way `apps/android` does: add `apps/helper-ios/src/shared` to `scripts/sync-shared.mjs` and re-export it from `src/core.ts`.
> 2. Port `apps/web/src/pages/Help.tsx`, `apps/web/src/components/HelperForm.tsx` and `apps/web/src/lib/{network,pipeline,ai}.ts` to React Native:
>    - use the Firebase JS SDK (`firebase/app`, `firebase/auth` with `initializeAuth` + `getReactNativePersistence(AsyncStorage)`, `firebase/database`, `firebase/ai`);
>    - keep the exact database paths and record shapes from `packages/core/src/records.ts`;
>    - keep `database.rules.json` unchanged.
> 3. On iOS there is no on-device Gemini Nano, so `local()` should use `InferenceMode.ONLY_IN_CLOUD`. Keep recording `inferenceSource` on every step so the badges stay honest.
> 4. App Check: use `CustomProvider` with a debug token in development (same token as the web app), and document App Attest for production.
> 5. Match the web styling tokens in `apps/web/src/styles.css` (bg `#FBFAF7`, ink `#1B1F24`, accent `#0F766E`, saffron `#E8A13A`).
> 6. Notifications: the relay already calls `onAssign` (see `apps/tower/src/tower.ts`, which sends FCM web push). Register an Expo/FCM token, store it at `/private/push/{uid}`, set `/receivers/{uid}/push = true`, and send to it from `onAssign`.
> 7. Run `npx tsc --noEmit` and keep `npm test` at the repo root green.

## Prompt: anything else as plain web code

Education already lives on the web because Gemini Nano runs in desktop Chrome. To move a screen to native later, port the page component and keep calling the same `lib/` helpers; all protocol and prompt logic is in `packages/core`, which is plain TypeScript and runs anywhere.
