import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { formatBytes } from '../services/format';
import { colors, font, radius } from '../theme';
import type { QualityOption } from '../types/api';

interface Props {
  options: QualityOption[];
  value: string;
  onChange: (id: string) => void;
  disabled?: boolean;
}

export function QualityPicker({ options, value, onChange, disabled }: Props) {
  return (
    <View style={styles.wrap} accessibilityRole="radiogroup">
      <Text style={styles.label}>Qualidade</Text>
      <View style={styles.row}>
        {options.map((o) => {
          const active = o.id === value;
          const size = formatBytes(o.sizeBytes);
          return (
            <Pressable
              key={o.id}
              disabled={disabled}
              onPress={() => onChange(o.id)}
              style={[styles.chip, active && styles.chipActive]}
              accessibilityRole="radio"
              accessibilityState={{ selected: active, disabled: !!disabled }}
              accessibilityLabel={`${o.label}${size ? `, ${size}` : ''}`}
            >
              <Text style={[styles.chipText, active && styles.chipTextActive]}>{o.label}</Text>
              {size ? <Text style={[styles.chipSub, active && { color: colors.orange }]}>{o.sizeIsApproximate ? '≈ ' : ''}{size}</Text> : null}
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 10 },
  label: { color: colors.muted, fontSize: font.sm, fontWeight: '600' },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  chip: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, paddingHorizontal: 14, paddingVertical: 10, minWidth: 96 },
  chipActive: { borderColor: colors.orange, backgroundColor: colors.orangeDim },
  chipText: { color: colors.text, fontSize: font.sm, fontWeight: '700' },
  chipTextActive: { color: colors.orange },
  chipSub: { color: colors.faint, fontSize: 11, marginTop: 2 },
});
