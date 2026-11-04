import { Ionicons } from '@expo/vector-icons';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import React from 'react';

import ChatbotScreen from '../screens/ChatbotScreen';
import HomeScreen from '../screens/HomeScreen';
import { colors, spacing } from '../theme';

export type MainTabParamList = {
  Home: undefined;
  Assistant: undefined;
};

const Tab = createBottomTabNavigator<MainTabParamList>();

export default function AppTabs() {
  return (
    <Tab.Navigator
      screenOptions={({ route }) => ({
        headerShown: false,
        tabBarAccessibilityLabel: route.name === 'Home' ? 'Home tab' : 'Hands Assistant tab',
        tabBarActiveTintColor: colors.primary,
        tabBarInactiveTintColor: colors.muted,
        tabBarActiveBackgroundColor: colors.surfaceSoft,
        tabBarLabelStyle: { fontSize: 13, fontWeight: '600', marginBottom: spacing.xs },
        tabBarItemStyle: { borderRadius: 14, marginHorizontal: spacing.xs, minHeight: 52 },
        tabBarStyle: { backgroundColor: colors.surface, borderTopColor: colors.border, borderTopWidth: 1, paddingTop: spacing.xs },
        tabBarIcon: ({ color, size, focused }) => (
          <Ionicons
            name={route.name === 'Home' ? (focused ? 'home' : 'home-outline') : (focused ? 'chatbubbles' : 'chatbubbles-outline')}
            color={color}
            size={size}
          />
        ),
      })}
    >
      <Tab.Screen name="Home" component={HomeScreen} />
      <Tab.Screen name="Assistant" component={ChatbotScreen} options={{ title: 'Assistant' }} />
    </Tab.Navigator>
  );
}
