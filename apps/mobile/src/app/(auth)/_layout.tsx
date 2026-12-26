import { Stack } from 'expo-router';
import { useTheme } from '@/theme';

/** Sign-up and password reset always have sign-in underneath, so Back works there. */
export const unstable_settings = { anchor: 'sign-in' };

export default function AuthLayout() {
  const t = useTheme();
  return <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: t.c.bgApp } }} />;
}
