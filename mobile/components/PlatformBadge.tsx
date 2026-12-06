import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { platformName } from '../services/platform';
import { colors, radius } from '../theme';
import type { PlatformId } from '../types/api';

export function PlatformBadge({ platform }: { platform: PlatformId }) {
  return (
    <View style={styles.badge}>
      <Ionicons name={platform === 'tiktok' ? 'musical-notes' : 'logo-instagram'} size={12} color={colors.orange} />
      <Text style={styles.text}>{platformName(platform)}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: { flexDirection: 'row', alignItems: 'center', gap: 5, alignSelf: 'flex-start', backgroundColor: colors.orangeDim, borderRadius: radius.pill, paddingHorizontal: 9, paddingVertical: 4 },
  text: { color: colors.orange, fontSize: 11, fontWeight: '700' },
});
