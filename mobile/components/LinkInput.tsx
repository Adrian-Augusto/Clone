import { Ionicons } from '@expo/vector-icons';
import * as Clipboard from 'expo-clipboard';
import React from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { detectPlatform, extractUrl, platformName } from '../services/platform';
import { colors, font, radius } from '../theme';

interface Props {
  value: string;
  onChange: (v: string) => void;
  onSubmit: () => void;
  editable?: boolean;
}

export function LinkInput({ value, onChange, onSubmit, editable = true }: Props) {
  const detected = value ? detectPlatform(value) : null;

  const paste = async () => {
    const text = await Clipboard.getStringAsync();
    const url = extractUrl(text) ?? text.trim();
    if (url) onChange(url);
  };

  return (
    <View>
      <View style={[styles.box, !!value && !detected && styles.boxInvalid]}>
        <Ionicons name="link-outline" size={20} color={colors.muted} />
        <TextInput
          value={value}
          onChangeText={onChange}
          onSubmitEditing={onSubmit}
          editable={editable}
          placeholder="Cole o link do TikTok ou Instagram"
          placeholderTextColor={colors.faint}
          style={styles.input}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          returnKeyType="go"
          selectionColor={colors.orange}
          accessibilityLabel="Link do vídeo"
        />
        {value ? (
          <Pressable onPress={() => onChange('')} hitSlop={10} accessibilityLabel="Limpar link" disabled={!editable}>
            <Ionicons name="close-circle" size={20} color={colors.muted} />
          </Pressable>
        ) : null}
        <Pressable onPress={paste} style={styles.paste} accessibilityRole="button" accessibilityLabel="Colar link da área de transferência" disabled={!editable}>
          <Ionicons name="clipboard-outline" size={16} color={colors.orange} />
          <Text style={styles.pasteText}>Colar</Text>
        </Pressable>
      </View>
      {value ? (
        <Text style={[styles.hint, !detected && { color: colors.danger }]}>
          {detected ? `Link do ${platformName(detected)} reconhecido` : 'Este link não parece ser do TikTok nem do Instagram'}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: radius.lg, paddingLeft: 14, paddingRight: 8, height: 58 },
  boxInvalid: { borderColor: colors.danger },
  input: { flex: 1, color: colors.text, fontSize: font.md, height: '100%' },
  paste: { flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: colors.orangeDim, borderRadius: radius.md, paddingHorizontal: 11, height: 38 },
  pasteText: { color: colors.orange, fontWeight: '700', fontSize: font.sm },
  hint: { color: colors.muted, fontSize: 12, marginTop: 8, marginLeft: 6 },
});
