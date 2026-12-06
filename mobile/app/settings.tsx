import React, { useEffect, useState } from 'react';
import { Alert, ScrollView, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { AppButton } from '../components/AppButton';
import { useHistory } from '../hooks/useHistory';
import { useSettings } from '../hooks/useSettings';
import { ApiClient, normalizeBaseUrl } from '../services/api';
import { clearAllDownloads } from '../services/files';
import { getDeviceId } from '../services/storage';
import { colors, font, radius } from '../theme';

function Row({ title, hint, value, onChange }: { title: string; hint: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <View style={styles.row}>
      <View style={{ flex: 1 }}>
        <Text style={styles.rowTitle}>{title}</Text>
        <Text style={styles.rowHint}>{hint}</Text>
      </View>
      <Switch value={value} onValueChange={onChange} trackColor={{ true: colors.orange, false: colors.border }} thumbColor="#fff" accessibilityLabel={title} />
    </View>
  );
}

export default function SettingsScreen() {
  const { settings, update } = useSettings();
  const history = useHistory();
  const [apiUrl, setApiUrl] = useState(settings.apiUrl);
  const [testing, setTesting] = useState(false);

  useEffect(() => setApiUrl(settings.apiUrl), [settings.apiUrl]);

  const saveUrl = async () => {
    const n = apiUrl.trim() === '' ? '' : normalizeBaseUrl(apiUrl);
    if (n === null) {
      Alert.alert('Endereço inválido', 'Use um endereço completo, como https://api.seudominio.com');
      return false;
    }
    await update({ apiUrl: n });
    return true;
  };

  const test = async () => {
    if (!(await saveUrl())) return;
    setTesting(true);
    const client = new ApiClient({ getBaseUrl: () => normalizeBaseUrl(apiUrl) ?? '', getDeviceId });
    const ok = await client.health();
    setTesting(false);
    Alert.alert(ok ? 'Conectado' : 'Sem conexão', ok ? 'O servidor respondeu normalmente.' : 'Não foi possível falar com o servidor. Confira o endereço e a internet.');
  };

  return (
    <ScrollView style={{ backgroundColor: colors.bg }} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
      <Text style={styles.section}>Servidor</Text>
      <View style={styles.card}>
        <Text style={styles.rowTitle}>Endereço da API</Text>
        <TextInput
          value={apiUrl}
          onChangeText={setApiUrl}
          onBlur={() => void saveUrl()}
          placeholder="https://api.seudominio.com"
          placeholderTextColor={colors.faint}
          style={styles.input}
          autoCapitalize="none"
          autoCorrect={false}
          keyboardType="url"
          selectionColor={colors.orange}
          accessibilityLabel="Endereço da API"
        />
        <AppButton label="Testar conexão" icon="pulse" variant="secondary" loading={testing} onPress={() => void test()} />
      </View>

      <Text style={styles.section}>Preferências</Text>
      <View style={styles.card}>
        <Row title="Colar link automaticamente" hint="Ao abrir o app, cola o link copiado se for do TikTok ou Instagram." value={settings.autoPaste} onChange={(v) => void update({ autoPaste: v })} />
        <View style={styles.sep} />
        <Row title="Salvar na galeria" hint="Após cada download, salva também na galeria do aparelho." value={settings.autoSaveToGallery} onChange={(v) => void update({ autoSaveToGallery: v })} />
        <View style={styles.sep} />
        <Row title="Sincronizar histórico" hint="Mostra neste aparelho os downloads feitos recentemente pelo servidor. O servidor apaga os arquivos após um tempo." value={settings.syncHistory} onChange={(v) => { void update({ syncHistory: v }).then(() => history.refresh()); }} />
      </View>

      <Text style={styles.section}>Armazenamento</Text>
      <View style={styles.card}>
        <Text style={styles.rowHint}>{history.items.length} item(ns) no histórico. Os vídeos ficam apenas no seu aparelho.</Text>
        <AppButton
          label="Apagar vídeos e histórico"
          icon="trash-outline"
          variant="danger"
          onPress={() =>
            Alert.alert('Apagar tudo?', 'Remove o histórico e os vídeos salvos no app. Cópias na galeria permanecem.', [
              { text: 'Cancelar', style: 'cancel' },
              { text: 'Apagar', style: 'destructive', onPress: () => { history.clear(); clearAllDownloads(); } },
            ])
          }
        />
      </View>

      <Text style={styles.footer}>Baixe somente conteúdo que você tem permissão para usar. Respeite os direitos autorais e os termos das plataformas.</Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: 20, gap: 12, paddingBottom: 48 },
  section: { color: colors.muted, fontSize: 12, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.8, marginTop: 10 },
  card: { backgroundColor: colors.surface, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, padding: 16, gap: 14 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  rowTitle: { color: colors.text, fontSize: font.md, fontWeight: '600' },
  rowHint: { color: colors.muted, fontSize: 12, marginTop: 3, lineHeight: 17 },
  sep: { height: 1, backgroundColor: colors.border },
  input: { backgroundColor: colors.surfaceAlt, borderRadius: radius.md, color: colors.text, paddingHorizontal: 14, height: 48, fontSize: font.md, borderWidth: 1, borderColor: colors.border },
  footer: { color: colors.faint, fontSize: 12, lineHeight: 18, marginTop: 14, textAlign: 'center' },
});
