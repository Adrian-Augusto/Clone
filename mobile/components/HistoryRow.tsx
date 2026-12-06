import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeInDown } from 'react-native-reanimated';
import { fileExists } from '../services/files';
import { formatBytes, formatDate, formatDuration } from '../services/format';
import { colors, font, radius } from '../theme';
import type { HistoryItem } from '../types/app';
import { FileActions } from './FileActions';
import { PlatformBadge } from './PlatformBadge';
import { Thumbnail } from './Thumbnail';
import { AppButton } from './AppButton';

const STATUS: Record<HistoryItem['status'], { label: string; color: string }> = {
  completed: { label: 'Concluído', color: colors.success },
  processing: { label: 'Em andamento', color: colors.orange },
  failed: { label: 'Falhou', color: colors.danger },
  canceled: { label: 'Cancelado', color: colors.muted },
};

interface Props {
  item: HistoryItem;
  onDelete: () => void;
  onRedownload: () => void;
  busy?: boolean;
}

export function HistoryRow({ item, onDelete, onRedownload, busy }: Props) {
  const st = STATUS[item.status];
  const hasFile = item.status === 'completed' && fileExists(item.fileUri);
  const size = formatBytes(item.sizeBytes);
  const dur = formatDuration(item.durationSeconds);
  return (
    <Animated.View entering={FadeInDown.duration(250)} style={styles.card}>
      <View style={styles.top}>
        <Thumbnail uri={item.thumbnailUrl} style={styles.thumb} />
        <View style={styles.info}>
          <View style={styles.line}>
            <PlatformBadge platform={item.platform} />
            <Text style={[styles.status, { color: st.color }]}>{st.label}</Text>
          </View>
          <Text style={styles.title} numberOfLines={2}>{item.title}</Text>
          <Text style={styles.meta} numberOfLines={1}>
            {[formatDate(item.createdAt), size, dur].filter(Boolean).join(' · ')}
          </Text>
        </View>
        <Pressable onPress={onDelete} hitSlop={10} accessibilityLabel="Excluir do histórico" accessibilityRole="button">
          <Ionicons name="trash-outline" size={20} color={colors.faint} />
        </Pressable>
      </View>
      {item.status === 'failed' && item.errorMessage ? <Text style={styles.error}>{item.errorMessage}</Text> : null}
      {hasFile && item.fileUri ? <FileActions uri={item.fileUri} compact /> : null}
      {item.status === 'completed' && !hasFile ? (
        <AppButton compact variant="secondary" icon="cloud-download-outline" label={item.remote ? 'Baixar neste aparelho' : 'Baixar novamente'} loading={busy} onPress={onRedownload} />
      ) : null}
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: colors.surface, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, padding: 12, gap: 12 },
  top: { flexDirection: 'row', gap: 12, alignItems: 'flex-start' },
  thumb: { width: 56, height: 76, borderRadius: radius.sm },
  info: { flex: 1, gap: 6 },
  line: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  status: { fontSize: 12, fontWeight: '700' },
  title: { color: colors.text, fontSize: font.sm, fontWeight: '600', lineHeight: 19 },
  meta: { color: colors.muted, fontSize: 12 },
  error: { color: colors.danger, fontSize: 12 },
});
