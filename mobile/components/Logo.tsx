import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { colors, font, radius } from '../theme';

export function Logo({ size = 40 }: { size?: number }) {
  return (
    <View style={styles.row} accessibilityRole="header" accessibilityLabel="Video Downloader">
      <View style={[styles.mark, { width: size, height: size, borderRadius: size * 0.3 }]}>
        <Ionicons name="arrow-down" size={size * 0.55} color="#1A1005" />
      </View>
      <View>
        <Text style={styles.word}>
          Video<Text style={{ color: colors.orange }}>Dl</Text>
        </Text>
        <Text style={styles.tag}>TikTok & Instagram</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  mark: { backgroundColor: colors.orange, alignItems: 'center', justifyContent: 'center', borderRadius: radius.md },
  word: { color: colors.text, fontSize: font.lg, fontWeight: '800', letterSpacing: 0.3 },
  tag: { color: colors.muted, fontSize: 11, marginTop: 1 },
});
