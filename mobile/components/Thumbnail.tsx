import { Ionicons } from '@expo/vector-icons';
import React, { useState } from 'react';
import { Image, StyleSheet, View, type ViewStyle } from 'react-native';
import { colors, radius } from '../theme';

/** Mostra a miniatura se existir; se a plataforma bloquear ou não informar, mostra um ícone neutro. */
export function Thumbnail({ uri, style }: { uri?: string; style?: ViewStyle }) {
  const [failed, setFailed] = useState(false);
  return (
    <View style={[styles.box, style]}>
      {uri && !failed ? (
        <Image source={{ uri }} style={StyleSheet.absoluteFill} resizeMode="cover" onError={() => setFailed(true)} accessibilityIgnoresInvertColors />
      ) : (
        <Ionicons name="film-outline" size={26} color={colors.faint} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { backgroundColor: colors.surfaceAlt, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
});
