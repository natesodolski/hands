# Hands

Hands is a mobile and web app I built for caregivers of autistic children and children with other disabilities. It keeps a child's questionnaire, support documents, and conversation together so a caregiver can ask a practical question without re-explaining the child's needs each time.

https://youtu.be/gz-fQlKs1uw

The video follows Alex, a fictional nine-year-old. His caregiver's questionnaire explains **why** he might want a quieter place to eat. His school plan says **where** he can go: on assembly days, he may choose the library lunch table. That detail comes from page 2 of his plan, not from an assumption about his diagnosis.

## What I built

- **Child profiles and navigation.** I built the questionnaire, profile review, and assistant screens in TypeScript with Expo and React Native. A caregiver can update answers or switch children without combining their documents or conversation histories.
- **PDF search with page citations.** I used PDF.js to extract text in the background and kept each passage on its original PDF page. When a search finds supporting text, the backend returns the passage, document name, and page. If it finds no match, it says so without adding a citation.
- **An authenticated chat backend.** The client sends a child ID and a saved message ID to a Firebase callable function. The function identifies the caregiver from Firebase Authentication and loads the active child's context from Firestore. The client does not supply the conversation history or hold an OpenAI key.
- **Tests for answers the app should *not* give.** I wrote JavaScript tests for cases such as switching to a sibling who does not own the PDF, asking a question the document does not answer, and repeating a search after deleting its source.

## What the demo does

The PDF workflow runs locally using Firebase emulators and fictional records. **The model is mocked; the document retrieval is real.** In document-search mode, the app searches the active child's ready, consented PDFs and quotes a matching passage. It does not train a model on the upload, generate advice from it, or send PDF text to OpenAI. Ordinary chat in mock mode uses a canned response.

Live general chat is a separate mode: the backend can call the OpenAI Responses API with questionnaire context and recent messages. Document questions are blocked in live mode because the upload consent covers local processing only.

The current search matches keywords, not meaning, so a paraphrase can miss a relevant passage. Image-only PDFs are marked **Needs OCR** rather than treated as searchable. Hands is an informational prototype, not a diagnostic or emergency service.

## Try the local demo

Use **Node.js 22.13 or later in the 22.x line**, **Java 21**, and two PowerShell terminals opened at the repository root. No cloud deployment, billing, or OpenAI key is needed for this walkthrough. Use fictional data only.

**Terminal 1 — install dependencies and start Firebase:**

```powershell
npm ci
npm --prefix functions ci
if (!(Test-Path functions/.env.local)) { Copy-Item functions/.env.local.example functions/.env.local }
$env:AI_MODE = 'mock'
npm run emulators
```

If you already have a `functions/.env.local`, make sure its `AI_MODE` is also `mock`. Leave the terminal running. Wait until Auth, Firestore, Functions, and Storage are ready.

**Terminal 2 — start the web app:**

```powershell
$env:EXPO_PUBLIC_FIREBASE_EMULATORS = 'true'
$env:EXPO_PUBLIC_FIREBASE_EMULATOR_HOST = 'localhost'
$env:EXPO_PUBLIC_FIREBASE_API_KEY = 'demo-hands-local'
npx expo start --web --clear
```

### Reproduce a citation with the included PDF

The repository includes a **classroom testing plan**, separate from the lunch plan in the video. Use it to check both a successful search and a question with no supporting evidence:

1. Sign in with a fictional local account. Open **Review Child Profile → Upload a PDF** (or **Manage Documents** for an existing profile).
2. Select [the fictional classroom plan](tests/fixtures/alex-classroom-plan.pdf), acknowledge the local processing notice, and upload. Wait for **Ready**, then rename the document **Alex classroom plan**.
3. In **Hands Assistant**, check **Search documents** and ask: **Which room can Alex use for classroom tests?** The retrieved passage should name the quiet testing room and cite **Alex classroom plan (PDF page 3)**.
4. With document search still checked, ask: **What is Alex's favorite lunch?** The classroom plan does not answer that question. Expect a no-evidence message with no citation.

## Verification

From the repository root, with `AI_MODE=mock` in `functions/.env.local`:

```powershell
npm run typecheck
npm run lint
npm run lint:functions
npm test
npm --prefix functions test
npm run test:documents
npm run test:rules
```

The unit tests use mocks. The document integration test uploads the fixture, waits for extraction, and calls the backend using isolated Firebase emulators. The suite checks page attribution, no-match behavior, child and account isolation, and deletion. Removing a PDF excludes it from future searches; it does not erase passages already quoted in chat or copies in a previous emulator export.

## Where to look in the code

- [Chat screen](screens/ChatbotScreen.tsx) and [callable client](utils/queryGPT.ts): how a caregiver's message reaches the backend.
- [Functions source](functions/src/): authentication checks, child-specific context, response modes, and document processing.
- [Firestore rules](firestore.rules): which records a signed-in client may access.
- [Backend tests](functions/test/) and [app tests and fixtures](tests/): examples of expected behavior and failure cases.

## Next Steps: 
  
  -Evaluate the keyword search against a small set of paraphrased caregiver questions. Compare whether it finds the correct page, misses a relevant passage, or cites a passage that does not answer the question. That   baseline would make it possible to judge whether semantic search is worth adding.
  
  -Hands currently uses keyword search to return an excerpt from a child’s PDF with its page number. My next step is to implement retrieval-augmented generation (RAG): the backend would retrieve relevant passages       from the selected child’s documents and give those passages to a language model to answer the caregiver’s question in plain language. Each answer would cite the document and page so the caregiver could check it.     If the passages don’t support an answer, Hands should say so.
## Limitations:
  The Hands demo runs locally with fictional records. It can extract text from a PDF, find a relevant passage, and cite its page without calling an external AI service. Two separate billing decisions affect what I can offer beyond that demo:
  
  
  -Hosting the app’s backend. To deploy the Firebase functions and store uploaded PDFs in Cloud Storage, I would need to move the project from Spark to Firebase’s pay-as-you-go Blaze plan. Once deployed, a caregiver could upload a document from their own device and have the backend process it without my computer running the emulators.
  
  
  -Generating live responses. GPT-6 Luna is the model, not a billing plan. To use it for live chat, I need an OpenAI API project with model access and available credits or billing. This is separate from both Firebase and a ChatGPT subscription. I can test live general chat from the local backend before upgrading Firebase, using the selected child’s questionnaire and recent conversation as context.
  
  
  -Neither change automatically enables document-based generation. Today, Hands quotes the matching passage; it does not send uploaded PDF text to GPT-6 Luna. Before adding that step, I would need explicit caregiver consent for external processing, tests that check whether generated answers preserve the source’s meaning, and per-user usage limits to control costs.
