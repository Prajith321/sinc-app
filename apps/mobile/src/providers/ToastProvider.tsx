import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, View } from 'react-native';
import Animated, { FadeInUp, FadeOutUp, useReducedMotion } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { AppText } from '@/components/ui';
import { useTheme } from '@/theme';

type ToastTone = 'success' | 'error';
type ShowToast = (message: string, tone?: ToastTone) => void;

const VISIBLE_MS = 2800;
const Ctx = createContext<ShowToast>(() => {});

/** Short confirmation at the top of the screen, e.g. "Profile saved". Announced to screen readers. */
export function ToastProvider({ children }: { children: React.ReactNode }) {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const reduce = useReducedMotion();
  const [toast, setToast] = useState<{ id: number; message: string; tone: ToastTone } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const show = useCallback<ShowToast>((message, tone = 'success') => {
    if (timer.current) clearTimeout(timer.current);
    setToast({ id: Date.now(), message, tone });
    AccessibilityInfo.announceForAccessibility(message);
    timer.current = setTimeout(() => setToast(null), VISIBLE_MS);
  }, []);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  const value = useMemo(() => show, [show]);

  return (
    <Ctx.Provider value={value}>
      {children}
      {toast ? (
        <View pointerEvents="none" style={{ position: 'absolute', top: insets.top + t.space[2], left: t.space[4], right: t.space[4], alignItems: 'center' }}>
          <Animated.View
            key={toast.id}
            entering={reduce ? undefined : FadeInUp.duration(200)}
            exiting={reduce ? undefined : FadeOutUp.duration(150)}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: t.space[2],
              maxWidth: 440,
              paddingHorizontal: t.space[4],
              paddingVertical: t.space[3],
              borderRadius: t.radius.lg,
              borderWidth: 1,
              borderColor: t.c.border,
              backgroundColor: t.c.bgCard,
              ...(t.shadow('lg') as object),
            }}
          >
            <Ionicons name={toast.tone === 'success' ? 'checkmark-circle' : 'alert-circle'} size={20} color={toast.tone === 'success' ? t.c.success : t.c.danger} />
            <AppText variant="bodyStrong" style={{ flexShrink: 1 }}>
              {toast.message}
            </AppText>
          </Animated.View>
        </View>
      ) : null}
    </Ctx.Provider>
  );
}

export const useToast = () => useContext(Ctx);
