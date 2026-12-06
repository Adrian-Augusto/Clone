import { Ionicons } from '@expo/vector-icons';
import { useRouter } from 'expo-router';
import React, { useState } from 'react';
import { Alert, FlatList, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { AppButton } from '../components/AppButton';
import { HistoryRow } from '../components/HistoryRow';
import { useHistory } from '../hooks/useHistory';
import { useSettings } from '../hooks/useSettings';
import { ApiError } from '../services/api';
import { downloadToDevice } from '../services/files';
import { colors, font } from '../theme';
import type { HistoryItem } from '../types/app';

export default function HistoryScreen() {
  const router = useRouter();
  const { api } = useSettings();
  const history = useHistory();
  const [refreshing, setRefreshing] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  const redownload = async (item: HistoryItem) => {
    setBusyId(item.id);
    try {
      // 1) tenta recuperar o arquivo ainda guardado no servidor
      const job = await api.getJob(item.id);
      if (job.status === 'completed' && job.file) {
        const local = await downloadToDevice({ url: job.file.downloadUrl, jobId: job.id, fileName: job.file.name });
        history.patch(item.id, { fileUri: local.uri, fileName: local.fileName, sizeBytes: local.sizeBytes, remote: false });
        return;
      }
      throw new ApiError('FILE_EXPIRED', 410, 'O arquivo expirou no servidor.');
    } catch (err) {
      // 2) arquivo expirou: reanalisa o link original
      if (item.sourceUrl) {
        router.navigate({ pathname: '/', params: { url: item.sourceUrl } });
      } else {
        Alert.alert('Não foi possível', err instanceof ApiError ? err.userMessage : 'Não foi possível baixar este vídeo novamente.');
      }
    } finally {
      setBusyId(null);
    }
  };

  const confirmDelete = (item: HistoryItem) =>
    Alert.alert('Excluir do histórico?', 'O vídeo salvo no app também será removido. Cópias na galeria não são afetadas.', [
      { text: 'Cancelar', style: 'cancel' },
      { text: 'Excluir', style: 'destructive', onPress: () => history.remove(item.id) },
    ]);

  const confirmClear = () =>
    Alert.alert('Limpar histórico?', 'Todos os vídeos salvos no app serão removidos.', [
      { text: 'Cancelar', style: 'cancel' },
      { text: 'Limpar tudo', style: 'destructive', onPress: history.clear },
    ]);

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <FlatList
        data={history.items}
        keyExtractor={(i) => i.id}
        contentContainerStyle={styles.list}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            tintColor={colors.orange}
            onRefresh={() => {
              setRefreshing(true);
              void history.refresh().finally(() => setRefreshing(false));
            }}
          />
        }
        renderItem={({ item }) => (
          <HistoryRow item={item} busy={busyId === item.id} onDelete={() => confirmDelete(item)} onRedownload={() => void redownload(item)} />
        )}
        ListEmptyComponent={
          <View style={styles.empty}>
            <Ionicons name="time-outline" size={42} color={colors.faint} />
            <Text style={styles.emptyTitle}>Nenhum download ainda</Text>
            <Text style={styles.emptyText}>Os vídeos que você baixar aparecem aqui.</Text>
          </View>
        }
        ListFooterComponent={history.items.length > 0 ? <AppButton variant="danger" icon="trash-outline" label="Limpar histórico" onPress={confirmClear} style={{ marginTop: 8 }} /> : undefined}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  list: { padding: 20, gap: 14, flexGrow: 1 },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 8, paddingTop: 80 },
  emptyTitle: { color: colors.text, fontSize: font.lg, fontWeight: '700' },
  emptyText: { color: colors.muted, fontSize: font.sm },
});
