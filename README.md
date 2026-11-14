# Hands

Hands is an Expo/React Native support app for parents and caregivers. Firebase Authentication identifies users; Firestore stores child profiles and conversation history.

## Run the app

```powershell
npm install
npm --prefix functions ci
npx expo start
```

The chatbot requires the deployed Firebase callable function or local Firebase emulators. A client-only Expo start cannot generate replies.
Set `EXPO_PUBLIC_FIREBASE_API_KEY` in an ignored local `.env` file or your build environment using the Firebase project's Web API key. This is a public client identifier required by Firebase Auth; keep the OpenAI key on the server only, in Firebase Secret Manager for deployed Functions or the ignored `functions/.secret.local` for the emulator.

## Navigation and profiles

Signed-out users see Login and Signup. Signed-in users see Home and Hands Assistant. Home opens Child Profile to review saved answers. A new user can begin with the five-step questionnaire or, in the local emulator environment, select a PDF first. The questionnaire saves only when the user selects **Save profile** or **Save Profile Changes**; there is no autosave. Web authentication uses browser persistence, and native authentication uses AsyncStorage.

The legacy questionnaire path is the `questionnaire` field on `users/{uid}`. New profiles use `users/{uid}/children/{childId}` with `displayName`, `questionnaire`, `schemaVersion: 1`, and server `createdAt`/`updatedAt` timestamps. `users/{uid}.activeChildId` selects the child shown throughout the app. The questionnaire has no name field, so new profiles use `Child profile` as a neutral display name. Document metadata belongs at `users/{uid}/children/{childId}/documents/{documentId}`. No RAG data is created.

On first profile load, a legacy account without `activeChildId` is migrated in a Firestore transaction to child ID `primary`. The transaction copies the entire legacy questionnaire object, records `childProfileSchemaVersion: 1` on the parent, and sets `activeChildId`. Repeated loads leave an existing child untouched; a newer `primary` child is never replaced by older legacy data. The original `users/{uid}.questionnaire` remains. If migration fails and `primary` is confirmed absent, the profile screen can still review the legacy answers. Editing retries migration before writing to the child. Remove the legacy field only in a later, separately verified cleanup after all supported clients and accounts have migrated and backups have been checked.

A profile read failure shows a retry action on Home and does not block access to the tabs. Signing out returns to the authentication stack.

`index.ts` starts Expo. `navigation/RootNavigator.tsx` owns authentication and navigation; `navigation/BottomTabs.tsx` owns the main tabs. `theme/` and `components/` hold shared UI.

## Hands Assistant request flow

1. The signed-in client saves a user message in `users/{uid}/children/{childId}/conversations/default/messages` under a stable Firestore ID with that `childId`.
2. `utils/queryGPT.ts` calls the `askHandsAssistant` Firebase v2 callable function with the child ID and message ID. Firebase sends the signed-in user's auth token.
3. The function validates both IDs, checks that the child is active, and uses the verified `request.auth.uid` to load the saved message, that child's questionnaire, and up to 20 recent messages from that child's conversation. It accepts no client-provided UID, profile, or history.
4. The function selects its model and mode from server-side configuration. Live mode calls the OpenAI **Responses API** with a 1,200-token output limit and `store: false`. Luna uses low reasoning effort; GPT-4o uses temperature 0.7. Emulator-only mock mode returns a fixed development reply without calling OpenAI. The backend claims the request and writes the answer under a deterministic message ID; retries return that saved answer without another provider call. The client receives only the reply text and never writes assistant messages.

`AI_MODE=live` and `OPENAI_MODEL=gpt-6-luna` are the defaults. The only supported models are `gpt-6-luna` and `gpt-4o`; `gpt-4o` is retained only for temporary legacy comparison. Luna remains the default. Unsupported settings return a generic configuration failure. The client cannot choose the mode or model.

The current question is limited to 4,000 characters. The function clips profile and history context, rejects prompts over 32,000 characters, caps the OpenAI call at 40 seconds, and allows up to eight requests per user per minute within its single development instance. That in-memory limit resets after a cold start and is development-only; a durable limiter is required before public deployment. The callable itself has a 60-second limit. It logs only non-sensitive failure categories, correlation IDs, and durations; it never logs questionnaire content, chat text, or the key. `store: false` disables response storage through this API setting; it is not a promise of zero provider retention.

The assistant gives supportive educational information, acknowledges uncertainty, avoids diagnosis and medication changes, and directs urgent concerns to real-world help. Profile and conversation text are treated as untrusted background data. The chat screen shows the latest 60 messages for the active child, blocks duplicate sends, and offers retry for a failed request or user-message save. An in-flight callable cannot be cancelled after dispatch; leaving the screen or changing the active child prevents a late answer from being displayed in that screen session. The backend rechecks ownership before saving the answer. The old parent-level conversation remains stored and readable by its owner, but it is not included in any child-specific AI context. A future explicit migration may associate those old messages with `primary` after review.

`firestore.rules` is now the source for user, child, document metadata, and child conversation access. It has not been deployed by this change. Before releasing the child-aware app, review any existing live rules for unrelated collections, then deploy these rules and the updated callable together. Until that release, use the local emulators for migration and chat checks.

## Local PDF documents and deletion

**Development only.** The document feature requires Auth, Firestore, Functions, and Storage emulators under `demo-hands`. Use fictional PDF data. The chatbot uses questionnaire and chat data; it does not read PDFs or send PDF content to OpenAI. The chatbot model setting does not control PDF processing.

The Child Profile screen offers **Complete questionnaire** and **Upload a PDF** before a child profile exists. Choosing the PDF path opens **Manage Documents**; selecting a valid PDF creates an empty child profile and opens the usual upload notice. Canceling the file picker or choosing an invalid PDF creates no profile. For each upload, review the notice naming that PDF and child, check the initially unchecked acknowledgement, then choose **Upload this PDF**. **Cancel** at the notice makes no reservation or upload, though the child profile created after file selection remains available. PDF content does not populate questionnaire answers or provide Assistant context; users can add questionnaire answers later. The server publishes consent version 2 and `local-only` processing mode through `documentUploadPolicy`; unknown modes block upload. `reserveDocument` requires the matching version and mode and writes a server-timestamped `consentReceipt` on the document. A future external PDF processing feature must introduce a new notice and consent version before sending existing or new PDFs to a provider.

Each document owns a private PDF at `users/{uid}/children/{childId}/documents/{documentId}/original.pdf` in the `demo-hands.appspot.com` emulator bucket and Firestore metadata at the matching child document path. A server-only job at the sibling `documentDeletionJobs/{documentId}` coordinates cleanup. There are currently no extracted text, pages, chunks, embeddings, vector records, provider-hosted files, vector-store associations, summaries, or document-derived caches in the PDF flow. The deletion service recursively removes any Firestore document subcollections if they are present, including nested pages and chunks. `FutureDocumentCleanupAdapter` in `functions/src/documentCleanup.ts` is an extension point tested with a fake; it performs no provider cleanup today. A future implementation must resolve resource IDs from trusted server records, verify document ownership, and remove only document-owned resources. It must never remove a shared child-wide vector store when deleting one document.

The authenticated `deleteDocument` callable derives UID from callable auth, validates IDs, marks metadata `deleting`, releases its quota slot, and creates a private job in one Firestore transaction. It then removes the PDF and descendants, followed by user-facing metadata. The job records completed steps and uses a lease and bounded exponential retry delay for failures. A confirmed missing file is treated as removed; other failures remain pending. The UI shows **Deletion pending** and allows retry until cleanup is confirmed. A completed job keeps only a non-content tombstone for 30 days to block late workers. Storage finalizers check the job and upload attempt before publishing and remove late objects. The chatbot currently has no document sources or document evidence to invalidate. Existing chat messages that quote content remain unless separately removed. Emulator exports are separate local copies and are not erased by deletion in the running emulator.

Retention defaults are centralized in `RETENTION` in `functions/src/documentCleanup.ts`: abandoned uploads after 24 hours without activity; failed records after 7 days; stalled validation or processing only after both 24 hours without activity and an expired worker lease; completed tombstones after 30 days. Active uploads send a server-validated heartbeat every five minutes. Valid uploaded PDFs remain until their owner deletes them. Pending jobs never expire because of age. The local cleanup command scans bounded pages, rechecks eligibility in a transaction, and invokes the same deletion service. Retention is enforced only when this worker runs, including on-demand reconciliation when the document screen opens or a reservation begins. Development overrides in the Functions environment are `HANDS_ABANDONED_UPLOAD_HOURS` (1–72), `HANDS_FAILED_DOCUMENT_DAYS` (1–30), `HANDS_DOCUMENT_WORKER_LEASE_MINUTES` (1–60), `HANDS_DOCUMENT_TOMBSTONE_DAYS` (8–90), and `HANDS_DOCUMENT_CLEANUP_BATCH_SIZE` (1–200); invalid values fail closed. The tombstone minimum exceeds the seven-day local event window. No scheduler or Firestore TTL is deployed. A later emulator or deployed scheduler can call the same service after separately reviewing retry/event lifetime and provider retention.

From the repository root in Windows PowerShell, start the emulators:

```powershell
npm run emulators
```

In a second PowerShell window, inspect eligible records without mutation, then explicitly execute cleanup:

```powershell
npm run cleanup:documents
npm run cleanup:documents -- --execute
```

The command accepts only `--execute`, requires the configured local emulator ports and `demo-hands`, probes localhost, and refuses production project or emulator hosts. It summarizes counts without filenames or document content. To retain emulator state across restarts, use `npm run emulators -- --export-on-exit=./.firebase-emulator-data` initially and `npm run emulators -- --import=./.firebase-emulator-data --export-on-exit=./.firebase-emulator-data` subsequently. Exported copies need separate deletion if desired.

For manual verification, set `EXPO_PUBLIC_FIREBASE_EMULATORS=true` in the ignored `.env`, restart Expo with `npx expo start`, sign in with a fictional account, create a fictional child, select a fictional PDF in **Manage Documents**, cancel the first consent review, then select it again and acknowledge. Confirm upload and deletion in the screen and emulator UI. Run the automated emulator checks with:

```powershell
npm run test:documents
npm run test:rules
```

This workflow does not guarantee immediate deletion from backups or any future provider. No claim of legal compliance or provider retention is made.

## One-time setup â€” run manually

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

## Safe local emulator use â€” run manually

The app switches **Auth, Firestore, Functions, and Storage together** to local emulators when `EXPO_PUBLIC_FIREBASE_EMULATORS=true` in a local ignored `.env` file. In this mode, it uses Firebase project ID `demo-hands`, which has no live Firebase resources. From the repository root, start all four emulators with:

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

## Rotate or revoke the development key â€” run manually

Create a new key in the OpenAI project, run `firebase functions:secrets:set OPENAI_API_KEY` again, and redeploy `askHandsAssistant` so instances receive the new version. Then revoke the old key in the OpenAI dashboard. If an old real key was ever placed in an `EXPO_PUBLIC_*` variable or published bundle, revoke it immediately; removing the source does not invalidate previously distributed bundles. See [Firebase secret rotation](https://firebase.google.com/docs/functions/config-env) and the [OpenAI API dashboard](https://platform.openai.com/).

## Checks

```powershell
npm run typecheck
npm run lint
npm run lint:functions
npm test
npm --prefix functions test
npx expo config --type public
npx expo export --platform web
```

The app and backend unit tests use mocks and do not call OpenAI or Firebase. The Firestore rule tests run against the local emulator:

```powershell
npm run test:rules
npm run test:documents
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

Vector search and RAG remain future work.
