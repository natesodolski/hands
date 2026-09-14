import { Ionicons } from '@expo/vector-icons';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import React from 'react';

import ChatbotScreen from '../screens/ChatbotScreen';
import HomeScreen from '../screens/HomeScreen';

export type MainTabParamList = {
  Home: undefined;
  Assistant: undefined;
};

const Tab = createBottomTabNavigator<MainTabParamList>();

export default function AppTabs() {
  return (
    <Tab.Navigator
      screenOptions={({ route }) => ({
        headerTitleAlign: 'center',
        headerTintColor: '#0f4c75',
        tabBarActiveTintColor: '#0f4c75',
        tabBarInactiveTintColor: '#6b7c87',
        tabBarLabelStyle: { fontSize: 12, fontWeight: '600' },
        tabBarStyle: { height: 64, paddingBottom: 8, paddingTop: 6 },
        tabBarIcon: ({ color, size }) => (
          <Ionicons
            name={route.name === 'Home' ? 'home-outline' : 'chatbubbles-outline'}
            color={color}
            size={size}
          />
        ),
      })}
    >
      <Tab.Screen name="Home" component={HomeScreen} />
      <Tab.Screen
        name="Assistant"
        component={ChatbotScreen}
        options={{ title: 'Hands Assistant' }}
      />
    </Tab.Navigator>
  );
}
