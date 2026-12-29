import React from 'react';
import { Linking, Pressable, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { AppText, ListGroup, ListRow } from '@/components/ui';
import { env } from '@/lib/env';
import { useTheme } from '@/theme';

/** The two documents, and the box to tick. It always starts empty. */
export function TermsCheckbox({ checked, onChange }: { checked: boolean; onChange: (checked: boolean) => void }) {
  const t = useTheme();
  const open = (path: string) => () => void Linking.openURL(`${env.webUrl}${path}`);
  return (
    <View style={{ gap: t.space[4] }}>
      {env.webUrl ? (
        <ListGroup>
          <ListRow icon="document-text-outline" title="Terms of Service" accessory="external" onPress={open('/terms')} />
          <ListRow icon="shield-checkmark-outline" title="Privacy Policy" accessory="external" onPress={open('/privacy')} />
        </ListGroup>
      ) : null}
      <Pressable
        onPress={() => onChange(!checked)}
        accessibilityRole="checkbox"
        accessibilityState={{ checked }}
        accessibilityLabel="I’m 18 or older and agree to the SINC Terms of Service and Privacy Policy"
        style={({ pressed }) => ({ flexDirection: 'row', gap: t.space[3], alignItems: 'center', minHeight: t.touch.comfortable, opacity: pressed ? 0.7 : 1 })}
      >
        <Ionicons name={checked ? 'checkbox' : 'square-outline'} size={26} color={checked ? t.x.accent : t.c.textSecondary} />
        <AppText style={{ flex: 1 }}>I’m 18 or older and agree to the SINC Terms of Service and Privacy Policy</AppText>
      </Pressable>
    </View>
  );
}
