import React from 'react';
import { Tabs } from 'expo-router';
import { TabBar } from '@/components/TabBar';
import { useConversations } from '@/hooks/useChat';
import { useTheme } from '@/theme';

export default function TabsLayout() {
  const t = useTheme();
  const { unreadCount } = useConversations();
  return (
    <Tabs tabBar={(props) => <TabBar {...props} />} screenOptions={{ headerShown: false, sceneStyle: { backgroundColor: t.c.bgApp } }}>
      <Tabs.Screen name="index" options={{ title: 'Home' }} />
      <Tabs.Screen name="domains" options={{ title: 'Domains' }} />
      <Tabs.Screen name="messages" options={{ title: 'Messages', tabBarBadge: unreadCount > 99 ? '99+' : unreadCount || undefined }} />
      <Tabs.Screen name="search" options={{ title: 'Search' }} />
      <Tabs.Screen name="profile" options={{ title: 'Profile' }} />
    </Tabs>
  );
}
