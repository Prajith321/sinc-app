import React, { useEffect } from 'react';
import { View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withDelay, withTiming } from 'react-native-reanimated';
import * as Haptics from 'expo-haptics';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '@/theme';

const EASE_OUT = Easing.bezier(0.23, 1, 0.32, 1);

/** The tick at the end of sign-up. Plays once; with Reduce Motion on it is simply there. */
export function SuccessAnimation({ size = 96 }: { size?: number }) {
  const t = useTheme();
  const reduce = useReducedMotion();
  const disc = useSharedValue(reduce ? 1 : 0);
  const tick = useSharedValue(reduce ? 1 : 0);
  useEffect(() => {
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined); // no haptics on this device
    if (reduce) return;
    disc.set(withTiming(1, { duration: 300, easing: EASE_OUT }));
    tick.set(withDelay(140, withTiming(1, { duration: 260, easing: EASE_OUT })));
  }, [disc, tick, reduce]);
  const discStyle = useAnimatedStyle(() => ({ opacity: disc.get(), transform: [{ scale: 0.9 + 0.1 * disc.get() }] }));
  const tickStyle = useAnimatedStyle(() => ({ opacity: tick.get(), transform: [{ scale: 0.8 + 0.2 * tick.get() }] }));
  return (
    <View accessible={false} style={{ width: size, height: size }}>
      <Animated.View style={[{ width: size, height: size, borderRadius: size / 2, backgroundColor: t.c.successSurface, alignItems: 'center', justifyContent: 'center' }, discStyle]}>
        <Animated.View style={tickStyle}>
          <Ionicons name="checkmark" size={size * 0.56} color={t.c.success} />
        </Animated.View>
      </Animated.View>
    </View>
  );
}
