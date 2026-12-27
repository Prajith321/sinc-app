import React, { useEffect, useState } from 'react';
import { Keyboard, Platform, Pressable, Text, View } from 'react-native';
import type { Tabs } from 'expo-router';
import Animated, { Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import * as Haptics from 'expo-haptics';
import { Feather } from '@expo/vector-icons';
import { fonts, useTheme } from '@/theme';

type TabBarProps = Parameters<NonNullable<React.ComponentProps<typeof Tabs>['tabBar']>>[0];

const BAR_HEIGHT = 56;
/** Same easing and durations as the website's floating bar. */
const EASE = Easing.bezier(0.16, 1, 0.3, 1);
const SLIDE = { duration: 220, easing: EASE };
const SWITCH = { duration: 180, easing: EASE };

/** The same line icons as the website's bar. */
const TAB_ICONS: Record<string, (color: string) => React.ReactNode> = {
  index: (color) => <Feather name="home" size={19} color={color} />,
  domains: (color) => (
    <View style={{ width: 17, height: 17, margin: 1, borderRadius: 9, borderWidth: 1.7, borderColor: color, alignItems: 'center', justifyContent: 'center' }}>
      <View style={{ width: 7.6, height: 7.6, borderRadius: 4, backgroundColor: color }} />
    </View>
  ),
  messages: (color) => <Feather name="message-circle" size={19} color={color} />,
  search: (color) => <Feather name="search" size={19} color={color} />,
  profile: (color) => <Feather name="user" size={19} color={color} />,
};

/** Gap between the bar and the bottom of the screen: clear of the home indicator or Android's buttons. */
function useBarOffset() {
  const { bottom } = useSafeAreaInsets();
  return Math.max(14, bottom + 6);
}

/** Space a tab screen leaves after its content, so the last item can scroll clear of the floating bar. */
export function useTabBarSpace() {
  return useBarOffset() + BAR_HEIGHT + 16;
}

/** Android resizes the window for the keyboard, which would leave the bar floating on top of it. */
function useKeyboardOpen() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const show = Keyboard.addListener('keyboardDidShow', () => setOpen(true));
    const hide = Keyboard.addListener('keyboardDidHide', () => setOpen(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  return open;
}

function TabItem({ label, focused, icon, onPress, onLongPress, badge }: { label: string; focused: boolean; icon: (color: string) => React.ReactNode; onPress: () => void; onLongPress: () => void; badge?: number | string }) {
  const t = useTheme();
  const reduce = useReducedMotion();
  const v = useSharedValue(focused ? 1 : 0);
  useEffect(() => {
    const to = focused ? 1 : 0;
    v.value = reduce ? to : withTiming(to, SWITCH);
  }, [focused, reduce, v]);
  const tile = useAnimatedStyle(() => ({ opacity: v.value }));
  const indicator = useAnimatedStyle(() => ({ opacity: v.value, transform: [{ scaleX: v.value }] }));
  const color = focused ? t.x.floatBar.active : t.x.floatBar.item;
  return (
    <Pressable
      accessibilityRole="tab"
      accessibilityState={{ selected: focused }}
      accessibilityLabel={badge ? `${label}, ${badge} new` : label}
      onPress={onPress}
      onLongPress={onLongPress}
      style={({ pressed }) => ({ flex: 1, height: 48, paddingBottom: 5, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.7 : 1 })}
    >
      <Animated.View style={[{ position: 'absolute', inset: 0, borderRadius: 20, backgroundColor: t.x.floatBar.tile, boxShadow: '0px 1px 4px rgba(0, 0, 0, 0.12)' }, tile]} />
      <View style={{ height: 19, justifyContent: 'center' }}>
        {icon(color)}
        {badge ? (
          <View style={{ position: 'absolute', top: -5, left: 11, minWidth: 16, height: 16, paddingHorizontal: 4, borderRadius: 8, backgroundColor: t.c.danger, alignItems: 'center', justifyContent: 'center' }}>
            <Text maxFontSizeMultiplier={1} style={{ color: '#fff', fontFamily: fonts.bold, fontSize: 9 }}>{badge}</Text>
          </View>
        ) : null}
      </View>
      <Text numberOfLines={1} maxFontSizeMultiplier={1.15} style={{ fontFamily: fonts.semibold, fontSize: 10.5, lineHeight: 14, marginTop: 2, color }}>
        {label}
      </Text>
      <Animated.View style={[{ position: 'absolute', bottom: 3, width: 14, height: 3, borderRadius: 3, backgroundColor: t.x.floatBar.indicator }, indicator]} />
    </Pressable>
  );
}

/** Bottom navigation: a floating pill over the content, matching the website's bar. It slides up and fades in. */
export function TabBar({ state, descriptors, emitter, navigateToTab }: TabBarProps) {
  const t = useTheme();
  const offset = useBarOffset();
  const reduce = useReducedMotion();
  const hidden = useKeyboardOpen();
  const shown = useSharedValue(0);
  useEffect(() => {
    const to = hidden ? 0 : 1;
    shown.value = reduce ? to : withTiming(to, SLIDE);
  }, [hidden, reduce, shown]);
  const slide = useAnimatedStyle(() => ({ opacity: shown.value, transform: [{ translateY: 20 * (1 - shown.value) }] }));
  return (
    <Animated.View
      style={[{ position: 'absolute', left: 0, right: 0, bottom: offset, paddingHorizontal: 12, alignItems: 'center', pointerEvents: hidden ? 'none' : 'box-none' }, slide]}
      accessibilityElementsHidden={hidden}
      importantForAccessibility={hidden ? 'no-hide-descendants' : 'auto'}
    >
      <View
        accessibilityRole="tablist"
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          width: '100%',
          maxWidth: 440,
          height: BAR_HEIGHT,
          paddingHorizontal: 6,
          borderRadius: 32,
          borderWidth: 1.5,
          borderColor: t.x.floatBar.border,
          backgroundColor: t.x.floatBar.fill,
          boxShadow: t.x.floatBar.shadow,
        }}
      >
        {state.routes.map((route, index) => {
          const { options } = descriptors[route.key];
          const focused = state.index === index;
          const label = typeof options.title === 'string' ? options.title : route.name;
          return (
            <TabItem
              key={route.name}
              label={label}
              focused={focused}
              badge={options.tabBarBadge}
              icon={TAB_ICONS[route.name] ?? ((color) => <Feather name="circle" size={19} color={color} />)}
              onPress={() => {
                const event = emitter.emit({ type: 'tabPress', target: route.key, canPreventDefault: true });
                if (!focused && !event.defaultPrevented) {
                  Haptics.selectionAsync().catch(() => {});
                  navigateToTab(route.key);
                }
              }}
              onLongPress={() => emitter.emit({ type: 'tabLongPress', target: route.key })}
            />
          );
        })}
      </View>
    </Animated.View>
  );
}
