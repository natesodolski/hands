# Hands

Hands is an Expo/React Native autism-support app for parents and caregivers. It uses Firebase Authentication and Firestore for accounts, child profiles, and conversation history.

## Run the app

1. Install dependencies:

   ```bash
   npm install
   ```

2. For local chatbot testing, copy `.env.example` to `.env` and add a development API key.

3. Start Expo:

   ```bash
   npx expo start
   ```

## Navigation

The project uses React Navigation throughout:

- Signed-out users see the Login and Signup stack.
- All signed-in users enter the Home and Hands Assistant tabs.
- Home shows whether a child profile is saved and opens Child Profile for review. That screen opens the existing questionnaire to create or update the profile.
- Signing out returns to the authentication stack automatically.

On native devices, Firebase Auth is configured with AsyncStorage to preserve the signed-in session across app restarts. On web, Firebase uses browser persistence. A profile read failure shows a retry action on Home; it does not treat a network failure as a missing questionnaire or block tab access.

`index.ts` is the Expo entry point, `navigation/RootNavigator.tsx` owns authentication and the app stack, and `navigation/BottomTabs.tsx` owns the main tab bar. React Navigation handles all routes.

## Interface

`theme/index.ts` holds shared colors, spacing, and type styles. Reusable buttons, labeled inputs, cards, and Yes/No controls live in `components/`. Child Profile shows all saved questionnaire answers and refreshes after a save. The existing five-step questionnaire loads saved answers before editing and saves only when the user selects **Save Profile Changes** (or **Save profile** when creating). It writes to `users/{uid}.questionnaire` and adds an `updatedAt` server timestamp. There is no autosave.

## Security note

`EXPO_PUBLIC_` variables are bundled into the mobile application and are not secret. The environment variable is suitable only for local prototyping. Before releasing Hands, route AI requests through a server-side function that stores the OpenAI key securely and authenticates Firebase users.

## Hands Assistant

- Defaults to `gpt-4o-mini` for low-cost prototyping. Set `EXPO_PUBLIC_OPENAI_MODEL` in `.env` to change it, then restart Expo. Supported configurations are `gpt-4o-mini`, `gpt-4o`, and `gpt-5.6-terra`. There is no automatic fallback to a more expensive model.
- Sends the child profile and up to 20 recent conversation messages (16,000 history characters). The current message is limited to 4,000 characters; each profile field is limited to 1,500 characters in AI context. These are application cost bounds, not model context-window limits.
- The chat screen loads the latest 60 saved messages. Older messages remain in Firestore but are not loaded or sent to the model. There is no long-term conversation summary yet.
- Uses all populated questionnaire fields, including sensory, communication, sleep, medication, stims, emotional regulation, medical information, and hygiene. Missing values remain unknown. Profile values are supplied as quoted data, separately from assistant instructions.
- Saves messages under stable IDs, blocks simultaneous sends in this screen, and retains a failed turn for retry while the screen stays mounted. If saving a generated answer fails, retry saves the same answer without generating it again. Closing the screen loses any unsaved answer and in-memory retry state. Separate devices are not coordinated.
- Reloading the profile or history keeps an unsaved turn and its retry action for the same account. New messages stay disabled until a failed user message has been saved. A late Firestore acknowledgement resolves the pending turn without another save.
- Greetings, loading indicators, and application errors are not saved as assistant replies. Known legacy greetings/errors are excluded when reading history; stored records are not deleted.
- AI requests time out after 45 seconds; a whole send/save attempt times out after 60 seconds. No automatic paid retries run. Requests are cancelled and Firestore subscriptions removed when leaving the mounted chat screen. An already queued Firestore write may still complete after cancellation.
- Requests set `store: false`. This disables stored Chat Completions; it is not a guarantee of zero provider retention. Child profile and recent messages are sent to OpenAI when the parent sends a message.

The prompt asks for practical, respectful caregiver support, clarification when needed, and no invented diagnoses or medication changes. These instructions are not a substitute for evaluating actual model responses before release.

Official API references: [GPT-4o mini](https://developers.openai.com/api/docs/models/gpt-4o-mini), [conversation context](https://developers.openai.com/api/docs/guides/conversation-state).

## Checks

Run `npm run typecheck`, `npm run lint`, and `npm test`. The tests use mocked AI requests and persistence; they do not contact OpenAI or Firebase or incur API charges. The test suite includes rendered chat recovery checks, questionnaire data checks, and account routing races.

For a manual check with a development key, sign in, send a fictional detail (for example, "My child finds hand dryers upsetting"), and then ask "What could help in that situation?" Verify that the reply uses the earlier detail. Reopen the Assistant tab and confirm the conversation remains without a new saved greeting. Test a failed request and retry, verifying that messages appear only once. Use fictional profiles for development.
