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
- Signed-in users without a saved questionnaire start in onboarding.
- Signed-in users with a saved questionnaire enter the Home and Hands Assistant tabs.
- Signing out returns to the authentication stack automatically.

`index.ts` is the Expo entry point, `navigation/RootNavigator.tsx` owns authentication and onboarding, and `navigation/BottomTabs.tsx` owns the main tab bar.

## Security note

`EXPO_PUBLIC_` variables are bundled into the mobile application and are not secret. The environment variable is suitable only for local prototyping. Before releasing Hands, route AI requests through a server-side function that stores the OpenAI key securely and authenticates Firebase users.
