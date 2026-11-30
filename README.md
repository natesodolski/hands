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

The legacy questionnaire path is the `questionnaire` field on `users/{uid}`. New profiles use `users/{uid}/children/{childId}` with `displayName`, `questionnaire`, `schemaVersion: 1`, and server `createdAt`/`updatedAt` timestamps. `users/{uid}.activeChildId` selects the child shown throughout the app. Profiles started through the questionnaire or a PDF use `Child profile` as a neutral display name until renamed. Document metadata belongs at `users/{uid}/children/{childId}/documents/{documentId}`; server-only text chunks live in each document's `chunks` subcollection.

On first profile load, a legacy account without `activeChildId` is migrated in a Firestore transaction to child ID `primary`. The transaction copies the entire legacy questionnaire object, records `childProfileSchemaVersion: 1` on the parent, and sets `activeChildId`. Repeated loads leave an existing child untouched; a newer `primary` child is never replaced by older legacy data. The original `users/{uid}.questionnaire` remains. If migration fails and `primary` is confirmed absent, the profile screen can still review the legacy answers. Editing retries migration before writing to the child. Remove the legacy field only in a later, separately verified cleanup after all supported clients and accounts have migrated and backups have been checked.

A profile read failure shows a retry action on Home and does not block access to the tabs. Signing out returns to the authentication stack.

Home and Child Profile show the active child's display name and a **Switch profile** button. Open it to choose from saved child profiles under the signed-in account; the current child is marked **Selected**. Profiles sharing a display name also show their profile IDs so they can be distinguished. Selecting a child saves `activeChildId`, refreshes the shared profile state, and switches the profile, documents, and Assistant conversation. A failed switch keeps the current selection and offers another attempt.

Choose **Rename profile** to name the current child, or **Create new profile** to add a child under the same account. Names are trimmed, required, and limited to 120 characters. Renaming updates only the display name and timestamp. Creating a named profile saves an empty questionnaire and selects the new child atomically; existing profiles, documents, and conversations are preserved. Any legacy questionnaire is migrated first. Open **Review Child Profile → Add questionnaire answers** to fill the new child's questionnaire, or use **Manage Documents** in the local emulator environment. Cancel makes no changes; failures keep the entered name for retry, and saving blocks duplicate submissions.

`index.ts` starts Expo. `navigation/RootNavigator.tsx` owns authentication and navigation; `navigation/BottomTabs.tsx` owns the main tabs. `theme/` and `components/` hold shared UI.

## Hands Assistant request flow

1. The signed-in client saves a user message in `users/{uid}/children/{childId}/conversations/default/messages` under a stable Firestore ID with that `childId`.
2. `utils/queryGPT.ts` calls the `askHandsAssistant` Firebase v2 callable function with the child ID and message ID. Firebase sends the signed-in user's auth token.
3. The function validates both IDs, checks that the child is active, and uses the verified `request.auth.uid` to load the saved message, that child's questionnaire, and up to 20 recent messages from that child's conversation. It accepts no client-provided UID, profile, or history.
4. For a saved message with `searchDocuments: true` (the **Search documents** checkbox), or a question mentioning a document, PDF, IEP, or report, `createAssistantReply` calls `retrieveDocumentPassage` before generation/mode selection. Retrieval rechecks the selected child and searches only that authenticated user's ready, consented, non-deleting documents. It uses a bounded Firestore keyword query with a conservative relevance gate: at least two meaningful terms, and every meaningful query term must occur in the passage. Common words and a name alone cannot qualify. This is literal keyword matching, not semantic search; paraphrases may abstain.
5. `generateAssistantResponse` in `functions/src/model.ts` selects the mode. Ordinary mock chat still returns `DEVELOPMENT_MOCK_REPLY` (the canned “Development mock reply”). Before this change there was no retrieval step at all. Document mock replies now contain the actual chunk text, labeled **Retrieved passage (mock; not generated advice)**, with a backend-resolved document name and 1-based PDF page. No match returns exactly “I couldn’t find supporting evidence in this child’s documents” without a source. The backend claims and saves replies under deterministic IDs. Document retries re-run retrieval, so deletion also invalidates cached evidence for a repeated message ID. Existing historical messages otherwise remain.
6. Ordinary live chat retains its existing Responses API settings. Local PDF consent does not authorize external processing: document questions in live mode fail closed before reading a key or creating a provider client, and document-derived replies are excluded from ordinary generation history. The client receives reply text and never writes assistant messages.

`AI_MODE=live` and `OPENAI_MODEL=gpt-6-luna` are the defaults. The only supported models are `gpt-6-luna` and `gpt-4o`; `gpt-4o` is retained only for temporary legacy comparison. Luna remains the default. Unsupported settings return a generic configuration failure. The client cannot choose the mode or model.

The current question is limited to 4,000 characters. The function clips profile and history context, rejects prompts over 32,000 characters, caps the OpenAI call at 40 seconds, and allows up to eight requests per user per minute within its single development instance. That in-memory limit resets after a cold start and is development-only; a durable limiter is required before public deployment. The callable itself has a 60-second limit. It logs only non-sensitive failure categories, correlation IDs, and durations; it never logs questionnaire content, chat text, or the key. `store: false` disables response storage through this API setting; it is not a promise of zero provider retention.

The assistant gives supportive educational information, acknowledges uncertainty, avoids diagnosis and medication changes, and directs urgent concerns to real-world help. Profile and conversation text are treated as untrusted background data. The chat screen shows the latest 60 messages for the active child, blocks duplicate sends, and offers retry for a failed request or user-message save. An in-flight callable cannot be cancelled after dispatch; leaving the screen or changing the active child prevents a late answer from being displayed in that screen session. The backend rechecks ownership before saving the answer. The old parent-level conversation remains stored and readable by its owner, but it is not included in any child-specific AI context. A future explicit migration may associate those old messages with `primary` after review.

`firestore.rules` is now the source for user, child, document metadata, and child conversation access. It has not been deployed by this change. Before releasing the child-aware app, review any existing live rules for unrelated collections, then deploy these rules and the updated callable together. Until that release, use the local emulators for migration and chat checks.

## Local PDF documents and deletion

**Development only.** The document feature requires Auth, Firestore, Functions, and Storage emulators under `demo-hands`. Use fictional PDF data and `AI_MODE=mock`. Extraction and keyword retrieval are local; they make no external AI calls. OCR, embeddings, and vector databases are not implemented.

The Child Profile screen offers **Complete questionnaire** and **Upload a PDF** before a child profile exists. Choosing the PDF path opens **Manage Documents**; selecting a valid PDF creates an empty child profile and opens the upload notice. Canceling the picker or choosing an invalid PDF creates no profile. Review the notice naming the PDF and child, check the initially unchecked acknowledgement, then choose **Upload this PDF**. Cancel at the notice makes no reservation or upload. The server now requires consent version 3 and `local-only` processing mode, with a server-timestamped receipt. Version 2 explicitly excluded chatbot use, so old uploads are not searched: delete and re-upload with the new notice. PDFs do not fill questionnaire answers.

Each document owns a private PDF at `users/{uid}/children/{childId}/documents/{documentId}/original.pdf` in the `demo-hands.appspot.com` emulator bucket. The existing Storage trigger validates size, signature, PDF structure, encryption, and the upload attempt. It then extracts text with local PDF.js, following the [official Node example](https://github.com/mozilla/pdf.js/blob/master/examples/node/getinfo.mjs). Chunks never cross physical PDF pages; blank pages still count. Status progresses through `validating` and `processing`; a single transaction writes all chunks and changes status to `ready`. A no-text/image-only PDF becomes `needs-ocr`, displayed as **Needs OCR**, with zero chunks. Local limits are 10 MiB, 200 pages, 400 chunks, and 10 documents per child. An expired worker can be retried through finalization; stale workers and tombstones cannot republish deleted data. The existing deletion service recursively removes the chunks as well as the PDF and metadata. No provider resources or vector records are created.

The authenticated `deleteDocument` callable derives UID from auth, marks metadata `deleting`, releases its quota slot, and creates a private job in one transaction. Retrieval excludes it immediately. Cleanup removes the PDF, descendants, and metadata; failures remain pending with bounded retries. The UI allows retry. Completed jobs keep a non-content tombstone for 30 days to block late workers. Existing historical chat quotations remain unless separately removed. Emulator exports are separate copies and are not erased by deletion in the running emulator.

Retention defaults are centralized in `RETENTION` in `functions/src/documentCleanup.ts`: abandoned uploads after 24 hours without activity; failed records after 7 days; stalled validation or processing only after both 24 hours without activity and an expired worker lease; completed tombstones after 30 days. Active uploads send a server-validated heartbeat every five minutes. Valid uploaded PDFs remain until their owner deletes them. Pending jobs never expire because of age. The local cleanup command scans bounded pages, rechecks eligibility in a transaction, and invokes the same deletion service. Retention is enforced only when this worker runs, including on-demand reconciliation when the document screen opens or a reservation begins. Development overrides in the Functions environment are `HANDS_ABANDONED_UPLOAD_HOURS` (1–72), `HANDS_FAILED_DOCUMENT_DAYS` (1–30), `HANDS_DOCUMENT_WORKER_LEASE_MINUTES` (1–60), `HANDS_DOCUMENT_TOMBSTONE_DAYS` (8–90), and `HANDS_DOCUMENT_CLEANUP_BATCH_SIZE` (1–200); invalid values fail closed. The tombstone minimum exceeds the seven-day local event window. No scheduler or Firestore TTL is deployed. A later emulator or deployed scheduler can call the same service after separately reviewing retry/event lifetime and provider retention.

From the repository root in Windows PowerShell, start the emulators:

```powershell
npm run emulators
```

The launcher uses Firebase CLI 15.37.0 and gives every run its own temporary directory under ignored `.firebase-emulator-tmp/`. Test runs also use separate temporary directories. This works around a [Firebase Storage emulator bug](https://github.com/firebase/firebase-tools/issues/11284) where stopping another instance removes the shared `firebase/storage/blobs` directory and causes `ENOENT` during uploads. Temporary folders are not backups; use the export/import options below to keep emulator state. If an already-running emulator has this error, recreating the exact missing `blobs` directory allows new uploads without losing the current questionnaire or sign-in session. Previously deleted PDF bytes cannot be recovered by recreating the directory; re-upload those PDFs. Use `npm run emulators` for future starts.

`AI_MODE` is case-sensitive and belongs in `functions/.env.local`. A change requires restarting the Functions emulator. `AI_MODE=live` supports ordinary chat, and PDFs still upload and extract locally. Questions that search PDF contents currently require `AI_MODE=mock`, because the upload consent permits only local processing; live document questions return a failure before any provider call.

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

## Repeat the PDF extraction and citation test (PowerShell)

Use Node 22.13 or later in the Node 22 line and Java 21. No OpenAI key, billing, cloud-project login, or deployment is needed. Leave secrets unchanged. In `functions/.env.local`, ensure `AI_MODE=mock`; if that file does not exist, copy the supplied example. The test runner rejects a non-mock local configuration and guards the OpenAI constructor and external HTTP inside Functions workers.

```powershell
Set-Location C:\Users\nasod\hands-dir\hands
npm ci
npm --prefix functions ci
if (!(Test-Path functions/.env.local)) { Copy-Item functions/.env.local.example functions/.env.local }
npm test
npm --prefix functions test
npm run typecheck
npm run lint
npm run lint:functions
npm run test:documents
npm run test:rules
```

`test:documents` builds the current backend and starts fresh `demo-hands` emulators using `firebase.test.json`: Auth 19099, Firestore 18080, Functions 15001, Storage 19199. It does not import/export data, use the ordinary app emulator ports, or clear a running app session. Its temporary hub locator is isolated too. Both test suites shut their emulators down afterward. Run them sequentially. The PDF test starts with the committed, fictional `tests/fixtures/alex-classroom-plan.pdf`; only its third physical page contains “For classroom tests, Alex may use the quiet testing room”. It uploads bytes with authenticated client SDKs and current consent, waits for background processing, and calls the actual callable. It checks the passage, backend-resolved name/page, no-match/common-word abstention, sibling/account/inactive-child isolation, processing/deleting exclusions, deletion and cached retries, image-only handling, and zero provider calls. `tests/fixtures/create-classroom-pdf.cjs` regenerates the fixture if needed.

For the in-app check, stop an old app emulator with Ctrl+C so the new code/rules can load (allow its export to finish if enabled), then run this in the first PowerShell window:

```powershell
Set-Location C:\Users\nasod\hands-dir\hands
$env:AI_MODE = 'mock'
npm run emulators
```

In a second window, use process-local public Firebase settings; the emulator accepts a fictional API key:

```powershell
Set-Location C:\Users\nasod\hands-dir\hands
$env:EXPO_PUBLIC_FIREBASE_EMULATORS = 'true'
$env:EXPO_PUBLIC_FIREBASE_EMULATOR_HOST = 'localhost'
$env:EXPO_PUBLIC_FIREBASE_API_KEY = 'demo-hands-local'
npx expo start --web --clear
```

1. Sign up/sign in with a fictional local account. Open **Review Child Profile → Upload a PDF** (or **Manage Documents** for an existing profile). Select `tests/fixtures/alex-classroom-plan.pdf`, acknowledge the new notice, and upload. Wait for **Status: ready**. Rename it to **Alex classroom plan** and save.
2. Open **Hands Assistant**, check **Search documents**, and ask **Which room can Alex use for classroom tests?** Expect a labeled retrieved passage containing the sentence above, followed by **Source: Alex classroom plan (PDF page 3).**
3. Ask **What is Alex’s favorite lunch?** Expect **I couldn’t find supporting evidence in this child’s documents**, without a citation. Uncheck Search documents and send **Hello** to check ordinary mock chat.
4. To manually repeat the automated sibling check, open the local Emulator UI at `http://localhost:4000`, find the fictional account's UID, and in Firestore add `users/{uid}/children/sibling` with `displayName: "Fictional sibling"`, `questionnaire: {}`, and `schemaVersion: 1`. On Home or Child Profile, choose **Switch profile**, then **Fictional sibling**. Check Search documents in Assistant and ask the room question: expect no evidence and no source. Switch back to the original child and confirm its conversation is restored. Reload the website and confirm the selected child persists.
5. Delete the PDF from Manage Documents, return to Assistant, and send the room question again with Search documents checked. Expect no evidence and no citation. Old chat quotations remain as described in the notice. Upload an image-only PDF to check **Needs OCR**; OCR is not performed.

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

Vector search remains future work; the local PDF path uses keyword retrieval only.
