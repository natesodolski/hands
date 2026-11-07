# Hands

Hands is an Expo/React Native support app for parents and caregivers. Firebase Authentication identifies users; Firestore stores child profiles and conversation history.

## Run the app

```powershell
npm install
npm --prefix functions ci
npx expo start
```

The chatbot requires the deployed Firebase callable function or all three local Firebase emulators. A client-only Expo start cannot generate replies.
Set `EXPO_PUBLIC_FIREBASE_API_KEY` in an ignored local `.env` file or your build environment using the Firebase project's Web API key. This is a public client identifier required by Firebase Auth; keep the OpenAI key on the server only, in Firebase Secret Manager for deployed Functions or the ignored `functions/.secret.local` for the emulator.

## Navigation and profiles

Signed-out users see Login and Signup. Signed-in users see Home and Hands Assistant. Home opens Child Profile to review saved answers and create or edit a profile through the five-step questionnaire. The questionnaire saves only when the user selects **Save profile** or **Save Profile Changes**; there is no autosave. Web authentication uses browser persistence, and native authentication uses AsyncStorage.

The legacy questionnaire path is the `questionnaire` field on `users/{uid}`. New profiles use `users/{uid}/children/{childId}` with `displayName`, `questionnaire`, `schemaVersion: 1`, and server `createdAt`/`updatedAt` timestamps. `users/{uid}.activeChildId` selects the child shown throughout the app. The questionnaire has no name field, so new profiles use `Child profile` as a neutral display name. Future document metadata belongs at `users/{uid}/children/{childId}/documents/{documentId}`. No document records, files, or RAG data are created yet.

On first profile load, a legacy account without `activeChildId` is migrated in a Firestore transaction to child ID `primary`. The transaction copies the entire legacy questionnaire object, records `childProfileSchemaVersion: 1` on the parent, and sets `activeChildId`. Repeated loads leave an existing child untouched; a newer `primary` child is never replaced by older legacy data. The original `users/{uid}.questionnaire` remains. If migration fails and `primary` is confirmed absent, the profile screen can still review the legacy answers. Editing retries migration before writing to the child. Remove the legacy field only in a later, separately verified cleanup after all supported clients and accounts have migrated and backups have been checked.

A profile read failure shows a retry action on Home and does not block access to the tabs. Signing out returns to the authentication stack.

`index.ts` starts Expo. `navigation/RootNavigator.tsx` owns authentication and navigation; `navigation/BottomTabs.tsx` owns the main tabs. `theme/` and `components/` hold shared UI.

## Hands Assistant request flow

1. The signed-in client saves a user message in `users/{uid}/children/{childId}/conversations/default/messages` under a stable Firestore ID with that `childId`.
2. `utils/queryGPT.ts` calls the `askHandsAssistant` Firebase v2 callable function with the child ID and message ID. Firebase sends the signed-in user's auth token.
3. The function validates both IDs, checks that the child is active, and uses the verified `request.auth.uid` to load the saved message, that child's questionnaire, and up to 20 recent messages from that child's conversation. It accepts no client-provided UID, profile, or history.
4. The function selects its model and mode from server-side configuration. Live mode calls the OpenAI **Responses API** with a 1,200-token output limit and `store: false`. Luna uses low reasoning effort; GPT-4o uses temperature 0.7. Emulator-only mock mode returns a fixed development reply without calling OpenAI. Both modes return only reply text; the client saves the assistant message to Firestore using the existing stable ID.

`AI_MODE=live` and `OPENAI_MODEL=gpt-6-luna` are the defaults. The only supported models are `gpt-6-luna` and `gpt-4o`; `gpt-4o` is retained only for temporary legacy comparison. Luna remains the default. Unsupported settings return a generic configuration failure. The client cannot choose the mode or model.

The current question is limited to 4,000 characters. The function clips profile and history context, caps the OpenAI call at 40 seconds, and allows up to eight requests per user per minute within its single development instance. That in-memory limit resets after a cold start; use a durable limiter before scaling this function beyond one instance. The callable itself has a 60-second limit. It logs only non-sensitive failure categories; it never logs questionnaire content, chat text, or the key. `store: false` disables response storage through this API setting; it is not a promise of zero provider retention.

The assistant gives supportive educational information, acknowledges uncertainty, avoids diagnosis and medication changes, and directs urgent concerns to real-world help. Profile and conversation text are treated as untrusted background data. The chat screen shows the latest 60 messages for the active child, blocks duplicate sends, and offers retry for a failed request or save. If saving a generated answer fails, retry saves that answer without another model call. An in-flight callable cannot be cancelled after dispatch; leaving the screen or changing the active child prevents a late answer from being displayed or saved. The old parent-level conversation remains stored and readable by its owner, but it is not included in any child-specific AI context. A future explicit migration may associate those old messages with `primary` after review.

`firestore.rules` is now the source for user, child, document metadata, and child conversation access. It has not been deployed by this change. Before releasing the child-aware app, review any existing live rules for unrelated collections, then deploy these rules and the updated callable together. Until that release, use the local emulators for migration and chat checks.

## One-time setup — run manually

These steps require OpenAI and Firebase account access. Do not put an OpenAI key in Expo source, `.env`, `.env.example`, `app.json`, Firestore, or chat.

1. Choose an existing OpenAI API key or create a project-scoped key in the [OpenAI API dashboard](https://platform.openai.com/). Confirm the project has access to the configured model and an appropriate budget. Keep the key outside the repository.
2. Sign in to the Firebase CLI and confirm access to the `hands-8adf2` project before setting secrets or deploying.

   ```powershell
   npx --yes firebase-tools@latest login
   npx --yes firebase-tools@latest projects:list
   ```

3. Upgrade the Firebase project to the Blaze plan if needed, then enable Cloud Functions and Secret Manager. Keep Firestore rules scoped to each authenticated user's own `users/{uid}` data.

4. In the repository root, enter the chosen key directly into Firebase's interactive Secret Manager prompt. The value is never supplied as a command argument or committed file.

   ```powershell
   npx --yes firebase-tools@latest functions:secrets:set OPENAI_API_KEY --project hands-8adf2
   ```

5. Deploy the function:

   ```powershell
   npx --yes firebase-tools@latest deploy --only functions:askHandsAssistant --project hands-8adf2
   ```

6. Start Expo with `EXPO_PUBLIC_FIREBASE_EMULATORS=false` (the default). Sign in and use the chatbot. Firebase callable requests use the same `us-central1` region as the function.

The server package is in `functions/`; its lockfile is included in this change. `firebase.json` builds TypeScript before deployment. `.firebaserc` selects the `hands-8adf2` Firebase project, so verify the selected project before using live Firebase commands. [Firebase callable functions](https://firebase.google.com/docs/functions/callable), [TypeScript setup](https://firebase.google.com/docs/functions/typescript), and [Secret Manager binding](https://firebase.google.com/docs/functions/config-env) are the relevant setup references.

## Safe local emulator use — run manually

The app switches **Auth, Firestore, and Functions together** to local emulators when `EXPO_PUBLIC_FIREBASE_EMULATORS=true` in a local ignored `.env` file. In this mode, it uses Firebase project ID `demo-hands`, which has no live Firebase resources. From the repository root, start all three emulators with:

```powershell
npm run emulators
```

This command builds Functions TypeScript before starting Firebase. The emulator executes `functions/lib/index.js` from the `main` field in `functions/package.json`, so restarting an already running emulator without rebuilding can serve old JavaScript. Stop the old emulator with Ctrl+C before running the command again. Firebase's Functions emulator sets `FUNCTIONS_EMULATOR=true` and can set `K_REVISION=1`; `K_REVISION` alone cannot distinguish production. The mock guard also accepts the emulator hub indicator and rejects a Cloud Run runtime with `K_CONFIGURATION`.

To keep emulator accounts and Firestore data across restarts, export data on the first run, then import and export it on later runs:

```powershell
npm run emulators -- --export-on-exit=./.firebase-emulator-data
npm run emulators -- --import=./.firebase-emulator-data --export-on-exit=./.firebase-emulator-data
```

Stop the emulator with Ctrl+C and let the export finish before starting it again. The export directory is ignored by Git.

Copy the safe Functions example to its ignored local configuration file:

```powershell
Copy-Item functions/.env.local.example functions/.env.local
```

For **mock testing**, use this content in `functions/.env.local`:

```ini
AI_MODE=mock
OPENAI_MODEL=gpt-6-luna
```

For **live Luna testing**, use:

```ini
AI_MODE=live
OPENAI_MODEL=gpt-6-luna
```

For **legacy comparison testing**, use:

```ini
AI_MODE=live
OPENAI_MODEL=gpt-4o
```

Restart the **Functions emulator** after each change to `functions/.env.local`. Mock mode works only in the Functions emulator and does not read or call the OpenAI client. A deployed function configured with mock mode returns a generic error. Live mode requires a valid key in the ignored `functions/.secret.local` emulator secret override; leave that file out of Expo source and keep it uncommitted. If the OpenAI project reports `credit_balance_exhausted`, use mock mode until credits are available. Firebase documents [secret overrides](https://firebase.google.com/docs/emulator-suite/connect_functions) and [demo project isolation](https://firebase.google.com/docs/emulator-suite/connect_functions).

Copy `.env.example` to `.env`, set `EXPO_PUBLIC_FIREBASE_EMULATORS=true`, and restart Expo. Web and iOS Simulator can use `localhost`. Android Emulator uses `10.0.2.2`; a physical device needs your computer's reachable LAN address and emulator ports exposed to that device. Use fictional questionnaire data in development. Emulator data is separate from production.

## Rotate or revoke the development key — run manually

Create a new key in the OpenAI project, run `firebase functions:secrets:set OPENAI_API_KEY` again, and redeploy `askHandsAssistant` so instances receive the new version. Then revoke the old key in the OpenAI dashboard. If an old real key was ever placed in an `EXPO_PUBLIC_*` variable or published bundle, revoke it immediately; removing the source does not invalidate previously distributed bundles. See [Firebase secret rotation](https://firebase.google.com/docs/functions/config-env) and the [OpenAI API dashboard](https://platform.openai.com/).

## Checks

```powershell
npm run typecheck
npm run lint
npm run lint:functions
npm test
npm --prefix functions test
npx expo config --type public
```

The app and backend unit tests use mocks and do not call OpenAI or Firebase. The Firestore rule tests run against the local emulator:

```powershell
npm run test:rules
```

The manual checks below require emulators or a deployed function:

1. Signed out: direct callable invocation returns an authentication error; the Assistant tab remains behind login.
2. Signed in: send a fictional question; receive one answer and confirm both turns persist after reopening Assistant.
3. New user: complete the questionnaire and confirm a child document, `activeChildId`, and server timestamps. Edit the profile and confirm the same child ID is updated.
4. Legacy user: seed a fictional questionnaire at `users/{uid}.questionnaire`, sign in, and confirm it is copied to `children/primary`, every original field is retained, and the old field remains. Repeat sign-in and confirm no second child is created. Seed a newer `children/primary` before sign-in and confirm it is not overwritten.
5. Assistant: save a fictional sensory or communication detail, ask a related follow-up, and verify the reply can use it. Change the profile and retry. Confirm child messages are under the active child's conversation and a second child's history is not used.
6. Network/API failure: disconnect the function; see a safe retry message without duplicate saved turns. Test live API failures only when project credits are available.
7. Missing backend secret: in live emulator mode, use a test Firebase project without the secret; see a generic error and a non-sensitive server diagnostic.
8. Web and mobile: check browser, Android Emulator, iOS Simulator, and any physical device you support. Ensure emulator host settings match the device and that production mode reaches the deployed callable.

PDF upload, vector search, and RAG remain future work.
