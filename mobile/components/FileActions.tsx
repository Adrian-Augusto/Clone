import React, { useState } from 'react';
import { Alert, StyleSheet, View } from 'react-native';
import { openFile, saveToGallery, shareFile } from '../services/files';
import { AppButton } from './AppButton';

/** Abrir / salvar na galeria / compartilhar um arquivo já baixado. */
export function FileActions({ uri, compact }: { uri: string; compact?: boolean }) {
  const [saving, setSaving] = useState(false);

  const guard = async (fn: () => Promise<boolean>, failMsg: string) => {
    try {
      if (!(await fn())) Alert.alert('Não foi possível', failMsg);
    } catch {
      Alert.alert('Não foi possível', failMsg);
    }
  };

  return (
    <View style={[styles.row, compact && { gap: 8 }]}>
      <AppButton compact={compact} label="Abrir" icon="play" variant="primary" onPress={() => void guard(() => openFile(uri), 'Não conseguimos abrir este vídeo neste aparelho.')} style={styles.btn} />
      <AppButton
        compact={compact}
        label="Galeria"
        icon="images-outline"
        variant="secondary"
        loading={saving}
        onPress={() => {
          setSaving(true);
          void guard(async () => {
            const ok = await saveToGallery(uri);
            if (ok) Alert.alert('Pronto', 'Vídeo salvo na galeria.');
            return ok;
          }, 'Permita o acesso à galeria para salvar o vídeo.').finally(() => setSaving(false));
        }}
        style={styles.btn}
      />
      <AppButton compact={compact} label="Enviar" icon="share-outline" variant="secondary" onPress={() => void guard(() => shareFile(uri), 'O compartilhamento não está disponível neste aparelho.')} style={styles.btn} />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: 10 },
  btn: { flex: 1 },
});
